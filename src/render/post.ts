import { frameWgsl } from "./frame.ts";
import { ADDITIVE_BLEND, runFullscreenPass } from "./gpu_util.ts";
import type { Layouts } from "./renderer.ts";
import { FULLSCREEN_POS_VS, FULLSCREEN_UV_VS } from "./wgsl.ts";

const BLOOM_LEVELS = 4;

const bloomShader = frameWgsl + FULLSCREEN_UV_VS + `
@group(1) @binding(0) var src: texture_2d<f32>;
@group(1) @binding(1) var smp: sampler;

const THRESHOLD = 1.8;
const KNEE = 0.9;

fn bright(color: vec3f) -> vec3f {
  let c = clamp(color, vec3f(0.0), vec3f(64.0));
  let peak = max(c.r, max(c.g, c.b)) * frame.skyZenith.w;
  let knee = clamp(peak - (THRESHOLD - KNEE), 0.0, 2.0 * KNEE);
  return c * max(knee * knee / (4.0 * KNEE), peak - THRESHOLD) / max(peak, 1e-4);
}

fn tapAt(uv: vec2f, ox: f32, oy: f32) -> vec3f {
  return textureSampleLevel(src, smp, uv + vec2f(ox, oy) / vec2f(textureDimensions(src)), 0.0).rgb;
}

fn down13(uv: vec2f) -> vec3f {
  let e = tapAt(uv, 0.0, 0.0);
  var c = e * 0.125;
  c += (tapAt(uv, 0.0, -2.0) + tapAt(uv, -2.0, 0.0) + tapAt(uv, 2.0, 0.0) + tapAt(uv, 0.0, 2.0)) * 0.0625;
  c += (tapAt(uv, -2.0, -2.0) + tapAt(uv, 2.0, -2.0) + tapAt(uv, -2.0, 2.0) + tapAt(uv, 2.0, 2.0)) * 0.03125;
  c += (tapAt(uv, -1.0, -1.0) + tapAt(uv, 1.0, -1.0) + tapAt(uv, -1.0, 1.0) + tapAt(uv, 1.0, 1.0)) * 0.125;
  return c;
}

@fragment fn fsFirst(in: FullscreenOut) -> @location(0) vec4f {
  let offs = array<vec2f, 13>(
    vec2f(0.0, 0.0),
    vec2f(0.0, -2.0), vec2f(-2.0, 0.0), vec2f(2.0, 0.0), vec2f(0.0, 2.0),
    vec2f(-2.0, -2.0), vec2f(2.0, -2.0), vec2f(-2.0, 2.0), vec2f(2.0, 2.0),
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(1.0, 1.0),
  );
  var sum = vec3f(0.0);
  var weight = 0.0;
  for (var k = 0; k < 13; k++) {
    let c = bright(tapAt(in.uv, offs[k].x, offs[k].y));
    let w = 1.0 / (1.0 + max(c.r, max(c.g, c.b)) * frame.skyZenith.w);
    sum += c * w;
    weight += w;
  }
  return vec4f(sum / weight, 1.0);
}

@fragment fn fsDown(in: FullscreenOut) -> @location(0) vec4f {
  return vec4f(down13(in.uv), 1.0);
}

@fragment fn fsUp(in: FullscreenOut) -> @location(0) vec4f {
  var c = tapAt(in.uv, 0.0, 0.0) * 0.25;
  c += (tapAt(in.uv, 0.0, -1.0) + tapAt(in.uv, -1.0, 0.0) + tapAt(in.uv, 1.0, 0.0) + tapAt(in.uv, 0.0, 1.0)) * 0.125;
  c += (tapAt(in.uv, -1.0, -1.0) + tapAt(in.uv, 1.0, -1.0) + tapAt(in.uv, -1.0, 1.0) + tapAt(in.uv, 1.0, 1.0)) * 0.0625;
  return vec4f(c, 1.0);
}
`;

const postShader = frameWgsl + FULLSCREEN_POS_VS + `
@group(1) @binding(0) var scene: texture_2d<f32>;
@group(1) @binding(1) var bloom: texture_2d<f32>;
@group(1) @binding(2) var bloomSampler: sampler;
@group(1) @binding(3) var aoMap: texture_2d<f32>;

const GAIN = 1.6;
const SHARPEN = 0.35;

fn neutral(color: vec3f) -> vec3f {
  let start = 0.76;
  let desaturation = 0.15;
  let x = min(color.r, min(color.g, color.b));
  let offset = select(0.04, x - 6.25 * x * x, x < 0.08);
  var c = color - offset;
  let peak = max(c.r, max(c.g, c.b));
  if (peak < start) { return c; }
  let d = 1.0 - start;
  let top = 1.0 - d * d / (peak + d - start);
  c *= top / peak;
  let g = 1.0 - 1.0 / (desaturation * (peak - top) + 1.0);
  return mix(c, vec3f(top), g);
}

fn toSrgb(c: vec3f) -> vec3f {
  return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308));
}

fn toneAt(p: vec2i, size: vec2i, ao: f32, glow: vec3f) -> vec4f {
  var raw = textureLoad(scene, clamp(p, vec2i(0), size - 1), 0).rgb;
  let aoK = 0.75 * (1.0 - smoothstep(0.5, 1.4, max(raw.r, max(raw.g, raw.b))));
  raw *= mix(1.0, ao, aoK);
  let exposed = (raw + glow) * frame.skyZenith.w;
  return vec4f(neutral(exposed * GAIN), max(exposed.r, max(exposed.g, exposed.b)));
}

fn gradeDisplay(tonemapped: vec3f, peak: f32) -> vec3f {
  var c = toSrgb(clamp(tonemapped, vec3f(0.0), vec3f(1.0)));
  let g = frame.grade;
  let lit = max(frame.extra.y, smoothstep(0.12, 0.55, peak));
  let day = 1.0 - 0.55 * (1.0 - frame.extra.y);
  let saturation = mix(g.x, g.x / day, lit * 0.7);
  let luma = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  c = mix(vec3f(luma), c, saturation);
  c = (c - 0.5) * g.y + 0.5;
  c += vec3f(g.z, g.z * 0.3, -g.z) * 0.06;
  if (frame.lookParams.x > 0.0) {
    let lum = dot(c, vec3f(0.2126, 0.7152, 0.0722));
    c += mix(vec3f(-0.03, -0.005, 0.05), vec3f(0.05, 0.02, -0.04), smoothstep(0.2, 0.8, lum)) *
      frame.lookParams.x;
  }
  return c * mix(vec3f(0.72, 0.86, 1.2), vec3f(1.0), lit);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(scene));
  let isize = vec2i(size);
  let p = vec2i(pos.xy);
  let uv01 = pos.xy / size;
  let glow = select(
    vec3f(0.0),
    textureSampleLevel(bloom, bloomSampler, uv01, 0.0).rgb * (frame.weather.w / ${BLOOM_LEVELS}.0),
    frame.weather.w > 0.0,
  );
  let ao = textureSampleLevel(aoMap, bloomSampler, uv01, 0.0).r;
  let center = toneAt(p, isize, ao, glow);
  var t = center.rgb;
  if (SHARPEN > 0.0 && frame.qualityParams.x >= 0.5) {
    let c = sqrt(max(t, vec3f(0.0)));
    let n = sqrt(max(toneAt(p + vec2i(0, -1), isize, ao, glow).rgb, vec3f(0.0)));
    let s = sqrt(max(toneAt(p + vec2i(0, 1), isize, ao, glow).rgb, vec3f(0.0)));
    let e = sqrt(max(toneAt(p + vec2i(1, 0), isize, ao, glow).rgb, vec3f(0.0)));
    let w = sqrt(max(toneAt(p + vec2i(-1, 0), isize, ao, glow).rgb, vec3f(0.0)));
    let lo = min(c, min(min(n, s), min(e, w)));
    let hi = max(c, max(max(n, s), max(e, w)));
    let amp = sqrt(clamp(min(lo, 1.0 - hi) / max(hi, vec3f(1e-4)), vec3f(0.0), vec3f(1.0)));
    let k = -amp * mix(0.125, 0.2, SHARPEN);
    let sharp = clamp((c + (n + s + e + w) * k) / (1.0 + 4.0 * k), vec3f(0.0), vec3f(1.0));
    t = sharp * sharp;
  }
  var c = gradeDisplay(t, center.a);
  let rain = frame.weather2.x;
  if (rain > 0.01) {
    let slant = frame.wind.xy * frame.wind.z * 0.06;
    let rp = uv01 +
      vec2f(-slant.x * uv01.y, -frame.cameraPos.w * (0.42 + rain * 0.35) - slant.y * uv01.y);
    let layer = fract(rp.x * 46.0 + floor(rp.y * 8.0) * 0.371);
    let drop = smoothstep(0.985, 1.0, layer) * smoothstep(0.02, 0.15, fract(rp.y * 8.0)) *
      (1.0 - smoothstep(0.55, 0.95, fract(rp.y * 8.0)));
    let rp2 = uv01 * 1.7 + vec2f(0.31 - slant.x * uv01.y * 0.7, -frame.cameraPos.w * 0.31);
    let drop2 = smoothstep(0.992, 1.0, fract(rp2.x * 37.0 + floor(rp2.y * 7.0) * 0.53)) *
      (1.0 - smoothstep(0.35, 0.9, fract(rp2.y * 7.0)));
    let rainVis = mix(1.0, min(frame.skyZenith.w, 1.8), 0.45);
    c += vec3f(0.42, 0.54, 0.68) * (drop * 0.18 + drop2 * 0.11) * rain * rainVis;
  }
  let uv = uv01 - 0.5;
  c *= 1.0 - frame.grade.w * dot(uv, uv) * 1.6;
  let noise = fract(sin(dot(pos.xy, vec2f(12.9898, 78.233))) * 43758.5453);
  c += (noise - 0.5) / 255.0;
  return vec4f(clamp(c, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

export interface Bloom {
  textures: GPUTexture[];
  views: GPUTextureView[];
  scene: GPUBindGroup;
  levels: GPUBindGroup[];
}

export interface BloomPipelines {
  first: GPURenderPipeline;
  down: GPURenderPipeline;
  up: GPURenderPipeline;
}

export interface PostPipelines {
  layout: GPUBindGroupLayout;
  module: GPUShaderModule;
  pipelineLayout: GPUPipelineLayout;
  bloomLayout: GPUBindGroupLayout;
  bloom: BloomPipelines | null;
  outputs: Map<GPUTextureFormat, GPURenderPipeline>;
}

function outputDescriptor(
  module: GPUShaderModule,
  layout: GPUPipelineLayout,
  format: GPUTextureFormat,
): GPURenderPipelineDescriptor {
  return {
    label: `post-${format}`,
    layout,
    vertex: { module, entryPoint: "vs" },
    fragment: { module, entryPoint: "fs", targets: [{ format }] },
  };
}

export async function compileBloom(
  device: GPUDevice,
  layouts: Layouts,
  bloomLayout: GPUBindGroupLayout,
): Promise<BloomPipelines> {
  const bloomModule = device.createShaderModule({ code: bloomShader, label: "bloom" });
  const bloomPipelineLayout = device.createPipelineLayout({
    bindGroupLayouts: [layouts.shadowFrame, bloomLayout],
  });
  const createBloomPipeline = (entryPoint: string, blend?: GPUBlendState) =>
    device.createRenderPipelineAsync({
      label: `bloom-${entryPoint}`,
      layout: bloomPipelineLayout,
      vertex: { module: bloomModule, entryPoint: "vs" },
      fragment: {
        module: bloomModule,
        entryPoint,
        targets: [{ format: layouts.colorFormat, blend }],
      },
    });
  const [first, down, up] = await Promise.all([
    createBloomPipeline("fsFirst"),
    createBloomPipeline("fsDown"),
    createBloomPipeline("fsUp", ADDITIVE_BLEND),
  ]);
  return { first, down, up };
}

export async function compilePost(
  device: GPUDevice,
  layouts: Layouts,
  outputFormat: GPUTextureFormat,
): Promise<PostPipelines> {
  const FRAGMENT = GPUShaderStage.FRAGMENT;
  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: FRAGMENT, texture: { sampleType: "unfilterable-float" } },
      { binding: 1, visibility: FRAGMENT, texture: {} },
      { binding: 2, visibility: FRAGMENT, sampler: {} },
      { binding: 3, visibility: FRAGMENT, texture: { sampleType: "float" } },
    ],
  });
  const module = device.createShaderModule({ code: postShader, label: "post" });
  const pipelineLayout = device.createPipelineLayout({
    bindGroupLayouts: [layouts.shadowFrame, layout],
  });
  const bloomLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: FRAGMENT, texture: {} },
      { binding: 1, visibility: FRAGMENT, sampler: {} },
    ],
  });
  const output = await device.createRenderPipelineAsync(
    outputDescriptor(module, pipelineLayout, outputFormat),
  );
  return {
    layout,
    module,
    pipelineLayout,
    bloomLayout,
    bloom: null,
    outputs: new Map([[outputFormat, output]]),
  };
}

export class PostRenderer {
  private pipelines: Map<GPUTextureFormat, GPURenderPipeline>;
  private layout: GPUBindGroupLayout;
  private module: GPUShaderModule;
  private pipelineLayout: GPUPipelineLayout;
  private sampler: GPUSampler;
  private bloomLayout: GPUBindGroupLayout;
  private whiteTexture: GPUTexture | null = null;
  private whiteView: GPUTextureView | null = null;

  constructor(
    private device: GPUDevice,
    private layouts: Layouts,
    private compiled: PostPipelines,
  ) {
    this.layout = compiled.layout;
    this.module = compiled.module;
    this.pipelineLayout = compiled.pipelineLayout;
    this.bloomLayout = compiled.bloomLayout;
    this.pipelines = compiled.outputs;
    this.sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
  }

  get hasBloom(): boolean {
    return this.compiled.bloom !== null;
  }

  async compileBloom(): Promise<void> {
    if (this.compiled.bloom) return;
    this.compiled.bloom = await compileBloom(this.device, this.layouts, this.bloomLayout);
  }

  bloomFor(scene: GPUTextureView, width: number, height: number): Bloom {
    const { device } = this;
    const textures: GPUTexture[] = [];
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      textures.push(device.createTexture({
        label: `bloom-${i}`,
        size: [Math.max(1, width >> (i + 2)), Math.max(1, height >> (i + 2))],
        format: this.layouts.colorFormat,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      }));
    }
    const views = textures.map((tex) => tex.createView());
    const bindLevel = (view: GPUTextureView) =>
      device.createBindGroup({
        layout: this.bloomLayout,
        entries: [
          { binding: 0, resource: view },
          { binding: 1, resource: this.sampler },
        ],
      });
    return { textures, views, scene: bindLevel(scene), levels: views.map(bindLevel) };
  }

  drawBloom(encoder: GPUCommandEncoder, frameBindGroup: GPUBindGroup, bloom: Bloom) {
    const pipelines = this.compiled.bloom;
    if (!pipelines) return;
    runFullscreenPass(
      encoder,
      bloom.views[0],
      pipelines.first,
      frameBindGroup,
      bloom.scene,
      "clear",
      "bloom-first",
    );
    for (let i = 1; i < BLOOM_LEVELS; i++) {
      runFullscreenPass(
        encoder,
        bloom.views[i],
        pipelines.down,
        frameBindGroup,
        bloom.levels[i - 1],
        "clear",
        "bloom-down",
      );
    }
    for (let i = BLOOM_LEVELS - 1; i > 0; i--) {
      runFullscreenPass(
        encoder,
        bloom.views[i - 1],
        pipelines.up,
        frameBindGroup,
        bloom.levels[i],
        "load",
        "bloom-up",
      );
    }
  }

  bindInput(view: GPUTextureView, bloom: Bloom, ao: GPUTextureView | null): GPUBindGroup {
    if (!this.whiteView) {
      this.whiteTexture = this.device.createTexture({
        size: [1, 1],
        format: "r8unorm",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      this.device.queue.writeTexture(
        { texture: this.whiteTexture },
        new Uint8Array([255]),
        {},
        [1, 1],
      );
      this.whiteView = this.whiteTexture.createView();
    }
    return this.device.createBindGroup({
      layout: this.layout,
      entries: [
        { binding: 0, resource: view },
        { binding: 1, resource: bloom.views[0] },
        { binding: 2, resource: this.sampler },
        { binding: 3, resource: ao ?? this.whiteView },
      ],
    });
  }

  draw(
    pass: GPURenderPassEncoder,
    frameBindGroup: GPUBindGroup,
    input: GPUBindGroup,
    format: GPUTextureFormat,
  ) {
    pass.setPipeline(this.pipelineFor(format));
    pass.setBindGroup(0, frameBindGroup);
    pass.setBindGroup(1, input);
    pass.draw(3);
  }

  destroy() {
    this.whiteTexture?.destroy();
    this.whiteTexture = null;
    this.whiteView = null;
  }

  async precompile(format: GPUTextureFormat): Promise<void> {
    if (this.pipelines.has(format)) return;
    const pipeline = await this.device.createRenderPipelineAsync(
      outputDescriptor(this.module, this.pipelineLayout, format),
    );
    if (!this.pipelines.has(format)) this.pipelines.set(format, pipeline);
  }

  private pipelineFor(format: GPUTextureFormat): GPURenderPipeline {
    let pipeline = this.pipelines.get(format);
    if (!pipeline) {
      pipeline = this.device.createRenderPipeline(
        outputDescriptor(this.module, this.pipelineLayout, format),
      );
      this.pipelines.set(format, pipeline);
    }
    return pipeline;
  }
}

import { frameWgsl, lightingWgsl } from "./frame.ts";
import { ADDITIVE_BLEND, PipelineVariants, runFullscreenPass } from "./gpu_util.ts";
import type { Layouts } from "./renderer.ts";
import { FULLSCREEN_POS_VS, FULLSCREEN_UV_VS, IGN_WGSL } from "./wgsl.ts";

const HAZE_DENSITY = 0.0016;
const MIST_HEIGHT_FALLOFF = 0.16;
const MAX_MARCH_DISTANCE = 180.0;
const PHASE_ASYMMETRY = 0.7;

const marchShader = (steps: number) =>
  frameWgsl + lightingWgsl + FULLSCREEN_UV_VS + IGN_WGSL + `
@group(1) @binding(0) var halfDepthTex: texture_2d<f32>;
@group(1) @binding(1) var smp: sampler;

fn phase(cosTheta: f32, g: f32) -> f32 {
  let g2 = g * g;
  return (1.0 - g2) / (12.56637 * pow(1.0 + g2 - 2.0 * g * cosTheta, 1.5));
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(halfDepthTex));
  let uv = pos.xy * 2.0 / size;
  let L = min(textureSampleLevel(halfDepthTex, smp, uv, 0.0).r, ${MAX_MARCH_DISTANCE.toFixed(1)});

  let ndc = vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0);
  let w = frame.invViewProj * ndc;
  let eye = frame.cameraPos.xyz;
  let dir = normalize(w.xyz / w.w - eye);

  let low = 1.0 - clamp(abs(frame.sunDir.y) * 2.4, 0.0, 1.0);
  let broken = smoothstep(0.04, 0.25, frame.weather.x) *
    (1.0 - 0.75 * smoothstep(0.55, 0.9, frame.weather.x));
  let strength = low * broken;

  let sunPhase = phase(dot(dir, frame.sunDir.xyz), ${PHASE_ASYMMETRY.toFixed(2)}) * frame.sunDir.w;
  let moonPhase = phase(dot(dir, frame.moonDir.xyz), 0.4) * frame.moonDir.w * 0.5;
  let sea = frame.extra.z;
  let mist = frame.grassBase.w * 0.05;

  let rayScale = length(w.xyz / w.w - eye) / frame.depthParams.x;
  let maxT = min(L * rayScale, ${MAX_MARCH_DISTANCE.toFixed(1)});
  let dt = maxT / ${steps}.0;
  var t = dt * ign(pos.xy);
  var trans = 1.0;
  var sum = vec3f(0.0);
  for (var i = 0; i < ${steps}; i++) {
    let wp = eye + dir * t;
    let d = ${HAZE_DENSITY.toFixed(4)} + mist * exp(-max(wp.y - sea, 0.0) * ${
    MIST_HEIGHT_FALLOFF.toFixed(2)
  });
    var light = (frame.sunColor.rgb * sunPhase + vec3f(0.55, 0.65, 1.0) * moonPhase) *
      shadowPoint(wp) * cloudLight(wp);
    light += sampleLampField(wp, wp.xz);
    sum += trans * light * d * dt;
    trans *= exp(-d * dt);
    t += dt;
  }
  return vec4f(sum * (0.15 + 0.85 * strength) * 4.5, L);
}
`;

const upsampleShader = frameWgsl + FULLSCREEN_POS_VS + `
@group(1) @binding(0) var halfDepthTex: texture_2d<f32>;
@group(1) @binding(1) var shafts: texture_2d<f32>;
@group(1) @binding(2) var smp: sampler;

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let hs = vec2f(textureDimensions(halfDepthTex));
  let L = min(
    textureSampleLevel(halfDepthTex, smp, pos.xy * 0.5 / hs, 0.0).r,
    ${MAX_MARCH_DISTANCE.toFixed(1)},
  );
  let size = vec2f(textureDimensions(shafts));
  let q = pos.xy * size / (hs * 2.0) - 0.5;
  let base = floor(q);
  var sum = vec3f(0.0);
  var wsum = 0.0;
  for (var y = 0; y < 2; y++) {
    for (var x = 0; x < 2; x++) {
      let c = clamp(base + vec2f(f32(x), f32(y)), vec2f(0.0), size - 1.0);
      let s = textureLoad(shafts, vec2i(c), 0);
      let b = (1.0 - abs(q.x - c.x)) * (1.0 - abs(q.y - c.y));
      let w = b * exp(-abs(L - s.a) * 0.12);
      sum += s.rgb * w;
      wsum += w;
    }
  }
  return vec4f(sum / max(wsum, 1e-4), 0.0);
}
`;

export interface ShaftTargets {
  texture: GPUTexture;
  view: GPUTextureView;
}

export interface ShaftPipelines {
  layout: GPUBindGroupLayout;
  upLayout: GPUBindGroupLayout;
  march: PipelineVariants;
  up: GPURenderPipeline;
}

export async function compileShafts(
  device: GPUDevice,
  layouts: Layouts,
  high: boolean,
): Promise<ShaftPipelines> {
  const FRAGMENT = GPUShaderStage.FRAGMENT;
  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: FRAGMENT, texture: { sampleType: "float" } },
      { binding: 1, visibility: FRAGMENT, sampler: { type: "filtering" } },
    ],
  });
  const upLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: FRAGMENT, texture: { sampleType: "float" } },
      { binding: 1, visibility: FRAGMENT, texture: { sampleType: "float" } },
      { binding: 2, visibility: FRAGMENT, sampler: { type: "filtering" } },
    ],
  });
  const march = [8, 16].map((steps) => (): GPURenderPipelineDescriptor => {
    const module = device.createShaderModule({
      code: marchShader(steps),
      label: `shafts-${steps}`,
    });
    return {
      label: `shafts-${steps}`,
      layout: device.createPipelineLayout({
        bindGroupLayouts: [layouts.frame, layout],
      }),
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint: "fs", targets: [{ format: "rgba16float" }] },
      primitive: { topology: "triangle-list" },
    };
  });
  const upModule = device.createShaderModule({ code: upsampleShader, label: "shafts-up" });
  const up = device.createRenderPipelineAsync({
    label: "shafts-up",
    layout: device.createPipelineLayout({
      bindGroupLayouts: [layouts.shadowFrame, upLayout],
    }),
    vertex: { module: upModule, entryPoint: "vs" },
    fragment: {
      module: upModule,
      entryPoint: "fs",
      targets: [{ format: layouts.colorFormat, blend: ADDITIVE_BLEND }],
    },
    primitive: { topology: "triangle-list" },
  });
  const [marchVariants, upPipeline] = await Promise.all([
    PipelineVariants.compile(device, march, high ? 1 : 0),
    up,
  ]);
  return { layout, upLayout, march: marchVariants, up: upPipeline };
}

export class LightShafts {
  private layout: GPUBindGroupLayout;
  private upLayout: GPUBindGroupLayout;
  private march: PipelineVariants;
  private up: GPURenderPipeline;
  private sampler: GPUSampler;
  private group: GPUBindGroup | null = null;
  private upGroup: GPUBindGroup | null = null;
  private lastHalf: GPUTextureView | null = null;
  private upHalf: GPUTextureView | null = null;
  private upShafts: GPUTextureView | null = null;

  constructor(private device: GPUDevice, compiled: ShaftPipelines) {
    this.layout = compiled.layout;
    this.upLayout = compiled.upLayout;
    this.march = compiled.march;
    this.up = compiled.up;
    this.sampler = device.createSampler({ magFilter: "nearest", minFilter: "nearest" });
  }

  allocate(width: number, height: number): ShaftTargets {
    const texture = this.device.createTexture({
      size: [Math.max(1, Math.ceil(width / 4)), Math.max(1, Math.ceil(height / 4))],
      format: "rgba16float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    return { texture, view: texture.createView() };
  }

  draw(
    encoder: GPUCommandEncoder,
    targets: ShaftTargets,
    halfView: GPUTextureView,
    frameBindGroup: GPUBindGroup,
    high: boolean,
  ) {
    if (!this.group || this.lastHalf !== halfView) {
      this.lastHalf = halfView;
      this.group = this.device.createBindGroup({
        layout: this.layout,
        entries: [
          { binding: 0, resource: halfView },
          { binding: 1, resource: this.sampler },
        ],
      });
    }
    runFullscreenPass(
      encoder,
      targets.view,
      this.march.get(high ? 1 : 0),
      frameBindGroup,
      this.group,
      "clear",
      "shafts",
    );
  }

  composite(
    encoder: GPUCommandEncoder,
    resolveView: GPUTextureView,
    targets: ShaftTargets,
    halfView: GPUTextureView,
    plainFrameBindGroup: GPUBindGroup,
  ) {
    if (!this.upGroup || this.upHalf !== halfView || this.upShafts !== targets.view) {
      this.upHalf = halfView;
      this.upShafts = targets.view;
      this.upGroup = this.device.createBindGroup({
        layout: this.upLayout,
        entries: [
          { binding: 0, resource: halfView },
          { binding: 1, resource: targets.view },
          { binding: 2, resource: this.sampler },
        ],
      });
    }
    runFullscreenPass(
      encoder,
      resolveView,
      this.up,
      plainFrameBindGroup,
      this.upGroup,
      "load",
      "shafts-up",
    );
  }
}

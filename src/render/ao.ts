import { commonWgsl, frameWgsl } from "./frame.ts";
import { PipelineVariants, runFullscreenPass } from "./gpu_util.ts";
import type { Layouts } from "./renderer.ts";
import { FULLSCREEN_UV_VS, IGN_WGSL } from "./wgsl.ts";

const MARCH_RADIUS = 1.5;
const TAN_HALF_FOV = 0.354;

const marchShader = (slices: number, steps: number) =>
  frameWgsl + commonWgsl + FULLSCREEN_UV_VS + IGN_WGSL + `
@group(1) @binding(0) var halfDepthTex: texture_2d<f32>;

const RADIUS = ${MARCH_RADIUS.toFixed(1)};

@fragment fn fs(in: FullscreenOut) -> @location(0) vec4f {
  let px = floor(in.pos.xy);
  let size = vec2i(textureDimensions(halfDepthTex));
  let L = textureLoad(halfDepthTex, vec2i(px), 0).r;
  if (L > 3000.0) { return vec4f(1.0); }
  let cam = frame.cameraPos.xyz;
  let invNear = 1.0 / frame.depthParams.x;
  let r0 = (worldAt(px * 2.0, 0.0) - cam) * invNear;
  let drx = (worldAt((px + vec2f(1.0, 0.0)) * 2.0, 0.0) - cam) * invNear - r0;
  let dry = (worldAt((px + vec2f(0.0, 1.0)) * 2.0, 0.0) - cam) * invNear - r0;
  let p0 = cam + r0 * L;
  let qx = clamp(vec2i(px) + vec2i(1, 0), vec2i(0), size - 1);
  let qy = clamp(vec2i(px) + vec2i(0, 1), vec2i(0), size - 1);
  let px1 = cam + (r0 + drx * f32(qx.x - i32(px.x))) * textureLoad(halfDepthTex, qx, 0).r;
  let py1 = cam + (r0 + dry * f32(qy.y - i32(px.y))) * textureLoad(halfDepthTex, qy, 0).r;
  var n = normalize(cross(px1 - p0, py1 - p0));
  if (dot(n, cam - p0) < 0.0) { n = -n; }

  let radiusPx = clamp(RADIUS * f32(size.y) * 0.5 / max(L, 1.0) / ${TAN_HALF_FOV}, 1.5, 18.0);
  var occ = 0.0;
  for (var s = 0; s < ${slices}; s++) {
    let ang = (f32(s) + ign(px)) * 3.14159265 / ${slices.toFixed(1)};
    let dir = vec2f(cos(ang), sin(ang));
    var horizon = -1.0;
    for (var k = 1; k <= ${steps}; k++) {
      let q = vec2i(px + dir * (f32(k) * radiusPx / ${steps.toFixed(1)}));
      if (any(q < vec2i(0)) || any(q >= size)) { continue; }
      let dq = vec2f(q) - px;
      let qL = textureLoad(halfDepthTex, q, 0).r;
      let v = cam + (r0 + drx * dq.x + dry * dq.y) * qL - p0;
      let dist = length(v);
      if (dist > RADIUS || dist < 1e-3) { continue; }
      horizon = max(horizon, dot(v, n) / dist);
    }
    occ += select(1.0, sqrt(max(0.0, 1.0 - horizon * horizon)), horizon > -1.0);
  }
  var ao = occ / ${slices.toFixed(1)};
  ao = mix(ao, 1.0, smoothstep(90.0, 120.0, L));
  return vec4f(ao);
}
`;

const blurShader = frameWgsl + commonWgsl + FULLSCREEN_UV_VS + `
@group(1) @binding(0) var halfDepthTex: texture_2d<f32>;
@group(1) @binding(1) var src: texture_2d<f32>;

@fragment fn fs(in: FullscreenOut) -> @location(0) vec4f {
  let px = vec2i(in.pos.xy);
  let size = vec2i(textureDimensions(halfDepthTex));
  let L0 = textureLoad(halfDepthTex, px, 0).r;
  var sum = 0.0;
  var weight = 0.0;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let q = px + vec2i(dx, dy);
      if (any(q < vec2i(0)) || any(q >= size)) { continue; }
      let w = exp(-abs(textureLoad(halfDepthTex, q, 0).r - L0) * 0.6);
      sum += textureLoad(src, q, 0).r * w;
      weight += w;
    }
  }
  return vec4f(sum / max(weight, 1e-4));
}
`;

export interface AoTargets {
  textures: GPUTexture[];
  raw: GPUTextureView;
  out: GPUTextureView;
  march: GPUBindGroup;
  blur: GPUBindGroup;
}

export interface AoPipelines {
  marchLayout: GPUBindGroupLayout;
  blurLayout: GPUBindGroupLayout;
  march: PipelineVariants;
  blur: GPURenderPipeline;
}

export async function compileAo(
  device: GPUDevice,
  layouts: Layouts,
  high: boolean,
): Promise<AoPipelines> {
  const FRAGMENT = GPUShaderStage.FRAGMENT;
  const unfilterable: GPUTextureBindingLayout = { sampleType: "unfilterable-float" };
  const marchLayout = device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: FRAGMENT, texture: unfilterable }],
  });
  const blurLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: FRAGMENT, texture: unfilterable },
      { binding: 1, visibility: FRAGMENT, texture: unfilterable },
    ],
  });
  const layoutFor = (group: GPUBindGroupLayout) =>
    device.createPipelineLayout({ bindGroupLayouts: [layouts.shadowFrame, group] });

  const marchPipelineLayout = layoutFor(marchLayout);
  const march = [[2, 4], [3, 6]].map(([slices, steps]) => (): GPURenderPipelineDescriptor => {
    const module = device.createShaderModule({
      code: marchShader(slices, steps),
      label: `ao-${slices}x${steps}`,
    });
    return {
      label: `ao-${slices}x${steps}`,
      layout: marchPipelineLayout,
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint: "fs", targets: [{ format: "r8unorm" }] },
    };
  });
  const blurModule = device.createShaderModule({ code: blurShader, label: "ao-blur" });
  const blur = device.createRenderPipelineAsync({
    label: "ao-blur",
    layout: layoutFor(blurLayout),
    vertex: { module: blurModule, entryPoint: "vs" },
    fragment: { module: blurModule, entryPoint: "fs", targets: [{ format: "r8unorm" }] },
  });
  const [marchVariants, blurPipeline] = await Promise.all([
    PipelineVariants.compile(device, march, high ? 1 : 0),
    blur,
  ]);
  return { marchLayout, blurLayout, march: marchVariants, blur: blurPipeline };
}

export class AmbientOcclusion {
  private marchLayout: GPUBindGroupLayout;
  private blurLayout: GPUBindGroupLayout;
  private march: PipelineVariants;
  private blur: GPURenderPipeline;

  constructor(private device: GPUDevice, compiled: AoPipelines) {
    this.marchLayout = compiled.marchLayout;
    this.blurLayout = compiled.blurLayout;
    this.march = compiled.march;
    this.blur = compiled.blur;
  }

  allocate(depthView: GPUTextureView, width: number, height: number): AoTargets {
    const size = [Math.max(1, Math.ceil(width / 2)), Math.max(1, Math.ceil(height / 2))];
    const createTarget = () =>
      this.device.createTexture({
        size,
        format: "r8unorm",
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
    const rawTex = createTarget();
    const outTex = createTarget();
    const raw = rawTex.createView();
    const out = outTex.createView();
    return {
      textures: [rawTex, outTex],
      raw,
      out,
      march: this.device.createBindGroup({
        layout: this.marchLayout,
        entries: [{ binding: 0, resource: depthView }],
      }),
      blur: this.device.createBindGroup({
        layout: this.blurLayout,
        entries: [
          { binding: 0, resource: depthView },
          { binding: 1, resource: raw },
        ],
      }),
    };
  }

  draw(
    encoder: GPUCommandEncoder,
    targets: AoTargets,
    frameBindGroup: GPUBindGroup,
    high: boolean,
  ) {
    runFullscreenPass(
      encoder,
      targets.raw,
      this.march.get(high ? 1 : 0),
      frameBindGroup,
      targets.march,
      "clear",
      "ao-march",
    );
    runFullscreenPass(
      encoder,
      targets.out,
      this.blur,
      frameBindGroup,
      targets.blur,
      "clear",
      "ao-blur",
    );
  }
}

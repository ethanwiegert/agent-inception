import { commonWgsl, frameWgsl } from "./frame.ts";
import { runFullscreenPass } from "./gpu_util.ts";
import type { Layouts } from "./renderer.ts";
import { FULLSCREEN_POS_VS } from "./wgsl.ts";

const depthDownShader = (msaa: boolean) =>
  frameWgsl + commonWgsl + FULLSCREEN_POS_VS + `
@group(1) @binding(0) var sceneDepth: ${
    msaa ? "texture_depth_multisampled_2d" : "texture_depth_2d"
  };

@fragment fn fs(@builtin(position) p: vec4f) -> @location(0) f32 {
  let dim = vec2i(textureDimensions(sceneDepth)) - 1;
  let base = min(vec2i(p.xy) * 2, dim);
  var d = textureLoad(sceneDepth, base, 0);
  d = max(d, textureLoad(sceneDepth, min(base + vec2i(1, 0), dim), 0));
  d = max(d, textureLoad(sceneDepth, min(base + vec2i(0, 1), dim), 0));
  d = max(d, textureLoad(sceneDepth, min(base + vec2i(1, 1), dim), 0));
  return linearDepth(d);
}
`;

export interface DepthDownPipelines {
  layout: GPUBindGroupLayout;
  pipeline: GPURenderPipeline;
}

export async function compileDepthDown(
  device: GPUDevice,
  layouts: Layouts,
): Promise<DepthDownPipelines> {
  const msaa = layouts.samples > 1;
  const layout = device.createBindGroupLayout({
    entries: [{
      binding: 0,
      visibility: GPUShaderStage.FRAGMENT,
      texture: { sampleType: "depth", multisampled: msaa, viewDimension: "2d" },
    }],
  });
  const module = device.createShaderModule({ code: depthDownShader(msaa), label: "depthdown" });
  const pipeline = await device.createRenderPipelineAsync({
    label: "depthdown",
    layout: device.createPipelineLayout({
      bindGroupLayouts: [layouts.shadowFrame, layout],
    }),
    vertex: { module, entryPoint: "vs" },
    fragment: { module, entryPoint: "fs", targets: [{ format: "r16float" }] },
    primitive: { topology: "triangle-list" },
  });
  return { layout, pipeline };
}

export class DepthDown {
  private layout: GPUBindGroupLayout;
  private pipeline: GPURenderPipeline;
  private bound = new WeakMap<GPUTextureView, GPUBindGroup>();

  constructor(private device: GPUDevice, compiled: DepthDownPipelines) {
    this.layout = compiled.layout;
    this.pipeline = compiled.pipeline;
  }

  private bind(depthView: GPUTextureView): GPUBindGroup {
    let group = this.bound.get(depthView);
    if (!group) {
      group = this.device.createBindGroup({
        layout: this.layout,
        entries: [{ binding: 0, resource: depthView }],
      });
      this.bound.set(depthView, group);
    }
    return group;
  }

  draw(
    encoder: GPUCommandEncoder,
    view: GPUTextureView,
    depthView: GPUTextureView,
    frameBind: GPUBindGroup,
  ) {
    runFullscreenPass(
      encoder,
      view,
      this.pipeline,
      frameBind,
      this.bind(depthView),
      "clear",
      "depthdown",
    );
  }
}

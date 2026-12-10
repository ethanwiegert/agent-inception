import type { AmbientOcclusion, AoTargets } from "./ao.ts";
import type { DepthDown } from "./depthdown.ts";
import type { Bloom, PostRenderer } from "./post.ts";
import type { Capture, Layouts, Quality, RenderTarget } from "./renderer.ts";
import type { LightShafts, ShaftTargets } from "./shafts.ts";

export interface DepthEffects {
  depthDown: DepthDown;
  ao: AmbientOcclusion;
  shafts: LightShafts;
}

export class SceneTargets {
  readonly color: GPUTexture;
  readonly resolve: GPUTexture;
  readonly depth: GPUTexture;
  readonly colorView: GPUTextureView;
  readonly resolveView: GPUTextureView;
  readonly depthView: GPUTextureView;
  readonly bloom: Bloom;
  readonly post: GPUBindGroup;
  readonly opaque: GPUTexture | null;
  readonly opaqueView: GPUTextureView | null;
  readonly halfDepth: GPUTexture | null;
  readonly halfView: GPUTextureView | null;
  readonly scene: GPUBindGroup | null;
  readonly ao: AoTargets | null;
  readonly shafts: ShaftTargets | null;

  constructor(
    device: GPUDevice,
    layouts: Layouts,
    post: PostRenderer,
    sceneSampler: GPUSampler,
    depthEffects: DepthEffects | null,
    readonly width: number,
    readonly height: number,
    readonly quality: Quality,
  ) {
    const { samples, colorFormat, depthFormat } = layouts;
    const msaa = samples > 1;
    const make = (format: GPUTextureFormat, sampleCount: number, usage: number) =>
      device.createTexture({ size: [width, height], format, sampleCount, usage });

    this.resolve = make(
      colorFormat,
      1,
      GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING |
        (msaa ? 0 : GPUTextureUsage.COPY_SRC),
    );
    this.color = msaa
      ? make(colorFormat, samples, GPUTextureUsage.RENDER_ATTACHMENT)
      : this.resolve;
    this.depth = make(
      depthFormat,
      samples,
      GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    );
    this.resolveView = this.resolve.createView();
    this.colorView = msaa ? this.color.createView() : this.resolveView;
    this.depthView = this.depth.createView();
    this.bloom = post.bloomFor(this.resolveView, width, height);

    if (!depthEffects) {
      this.opaque = null;
      this.opaqueView = null;
      this.halfDepth = null;
      this.halfView = null;
      this.scene = null;
      this.ao = null;
      this.shafts = null;
      this.post = post.bindInput(this.resolveView, this.bloom, null);
      return;
    }

    this.opaque = make(
      colorFormat,
      1,
      GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING |
        (msaa ? 0 : GPUTextureUsage.COPY_DST),
    );
    this.opaqueView = this.opaque.createView();
    this.halfDepth = device.createTexture({
      size: [Math.max(1, Math.ceil(width / 2)), Math.max(1, Math.ceil(height / 2))],
      format: "r16float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.halfView = this.halfDepth.createView();
    this.scene = device.createBindGroup({
      layout: layouts.scene,
      entries: [
        { binding: 0, resource: this.opaqueView },
        { binding: 1, resource: sceneSampler },
        { binding: 2, resource: this.depthView },
        { binding: 3, resource: this.halfView },
      ],
    });
    this.ao = depthEffects.ao.allocate(this.halfView, width, height);
    this.shafts = depthEffects.shafts.allocate(width, height);
    this.post = post.bindInput(this.resolveView, this.bloom, this.ao.out);
  }

  destroy() {
    if (this.color !== this.resolve) this.color.destroy();
    this.resolve.destroy();
    this.depth.destroy();
    this.opaque?.destroy();
    this.halfDepth?.destroy();
    for (const tex of this.ao?.textures ?? []) tex.destroy();
    this.shafts?.texture.destroy();
    for (const tex of this.bloom.textures) tex.destroy();
  }
}

export class CaptureReadback {
  private texture: GPUTexture | null = null;
  private buffer: GPUBuffer | null = null;
  private bytesPerRow = 0;

  async capture(
    device: GPUDevice,
    width: number,
    height: number,
    draw: (target: RenderTarget) => void,
  ): Promise<Capture> {
    const bytesPerRow = Math.ceil((width * 4) / 256) * 256;
    if (!this.texture || this.texture.width !== width || this.texture.height !== height) {
      this.destroy();
      this.bytesPerRow = bytesPerRow;
      this.texture = device.createTexture({
        size: [width, height],
        format: "rgba8unorm",
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      });
      this.buffer = device.createBuffer({
        size: bytesPerRow * height,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      });
    }
    draw({ view: this.texture.createView(), width, height, format: "rgba8unorm" });
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer(
      { texture: this.texture },
      { buffer: this.buffer!, bytesPerRow: this.bytesPerRow },
      [width, height],
    );
    device.queue.submit([encoder.finish()]);
    await this.buffer!.mapAsync(GPUMapMode.READ);
    const src = new Uint8Array(this.buffer!.getMappedRange());
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      data.set(src.subarray(y * this.bytesPerRow, y * this.bytesPerRow + width * 4), y * width * 4);
    }
    this.buffer!.unmap();
    return { width, height, data };
  }

  destroy() {
    this.texture?.destroy();
    this.buffer?.destroy();
    this.texture = null;
    this.buffer = null;
  }
}

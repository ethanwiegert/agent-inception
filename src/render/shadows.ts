import { frustumPlanes, lookAt, mat4, multiply, ortho, type Vec3 } from "../math.ts";
import { F } from "./frame.ts";
import type { Quality } from "./renderer.ts";

const SHADOW_SIZE_FULL = 2048;

export class ShadowCascades {
  readonly size: number;
  readonly texture: GPUTexture;
  readonly nearView: GPUTextureView;
  readonly farView: GPUTextureView;
  readonly arrayView: GPUTextureView;
  readonly nearPlanes = new Float32Array(24);
  readonly farPlanes = new Float32Array(24);
  readonly farFrameBindGroup: GPUBindGroup;
  private farFrameBuffer: GPUBuffer;
  private farFrameData = new Float32Array(F.size);
  private farDrawnMatrix = new Float32Array(16);
  private farEverDrawn = false;
  private farFrameCounter = 0;
  private lightView = mat4();
  private lightProj = mat4();

  constructor(
    private device: GPUDevice,
    shadowFrameLayout: GPUBindGroupLayout,
    lightweight: boolean,
  ) {
    this.size = lightweight ? SHADOW_SIZE_FULL / 2 : SHADOW_SIZE_FULL;
    this.texture = device.createTexture({
      size: [this.size, this.size, 2],
      format: "depth32float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.nearView = this.texture.createView({
      dimension: "2d",
      baseArrayLayer: 0,
      arrayLayerCount: 1,
    });
    this.farView = this.texture.createView({
      dimension: "2d",
      baseArrayLayer: 1,
      arrayLayerCount: 1,
    });
    this.arrayView = this.texture.createView({ dimension: "2d-array" });
    this.farFrameBuffer = device.createBuffer({
      size: this.farFrameData.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.farFrameBindGroup = device.createBindGroup({
      layout: shadowFrameLayout,
      entries: [{ binding: 0, resource: { buffer: this.farFrameBuffer } }],
    });
  }

  get bytes(): number {
    return this.size * this.size * 2 * 4;
  }

  updateMatrices(frameData: Float32Array, target: Vec3, distance: number, quality: Quality) {
    const dir: Vec3 = [frameData[F.sunDir], frameData[F.sunDir + 1], frameData[F.sunDir + 2]];
    const up: Vec3 = Math.abs(dir[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
    const texels = this.size / 2;

    const nearHalf = Math.max(24, distance * 1.1);
    const nearEye: Vec3 = [
      target[0] + dir[0] * 120,
      target[1] + dir[1] * 120,
      target[2] + dir[2] * 120,
    ];
    lookAt(this.lightView, nearEye, target, up);
    ortho(this.lightProj, nearHalf, nearHalf, 1, 260);
    const nearMatrix = frameData.subarray(F.lightViewProj, F.lightViewProj + 16);
    multiply(nearMatrix, this.lightProj, this.lightView);
    snapMatrixToTexel(nearMatrix, texels);
    frustumPlanes(this.nearPlanes, nearMatrix);
    if (quality === "low") return;

    const farEye: Vec3 = [
      target[0] + dir[0] * 520,
      target[1] + dir[1] * 520,
      target[2] + dir[2] * 520,
    ];
    lookAt(this.lightView, farEye, target, up);
    ortho(this.lightProj, 260, 260, 1, 1100);
    const farMatrix = frameData.subarray(F.lightViewProj1, F.lightViewProj1 + 16);
    multiply(farMatrix, this.lightProj, this.lightView);
    snapMatrixToTexel(farMatrix, quality === "medium" ? texels / 2 : texels);
    frustumPlanes(this.farPlanes, farMatrix);
  }

  uploadFarUniforms(frameData: Float32Array) {
    this.farFrameData.set(frameData);
    this.farFrameData.copyWithin(F.lightViewProj, F.lightViewProj1, F.lightViewProj1 + 16);
    this.device.queue.writeBuffer(this.farFrameBuffer, 0, this.farFrameData);
  }

  shouldDrawFar(
    frameData: Float32Array,
    quality: Quality,
    capture: boolean,
    skipShadow: boolean,
  ): boolean {
    if (quality === "low") return false;
    const farMatrix = frameData.subarray(F.lightViewProj1, F.lightViewProj1 + 16);
    let moved = false;
    for (let i = 0; i < 16; i++) {
      if (Math.abs(farMatrix[i] - this.farDrawnMatrix[i]) > 1e-5) {
        moved = true;
        break;
      }
    }
    this.farFrameCounter++;
    const cadence = quality === "medium" ? 4 : 2;
    return capture || !this.farEverDrawn || (moved && this.farFrameCounter % cadence === 0) ||
      skipShadow;
  }

  markFarDrawn(frameData: Float32Array) {
    this.farDrawnMatrix.set(frameData.subarray(F.lightViewProj1, F.lightViewProj1 + 16));
    this.farEverDrawn = true;
  }

  destroy() {
    this.texture.destroy();
    this.farFrameBuffer.destroy();
  }
}

function snapMatrixToTexel(matrix: Float32Array, halfTexels: number) {
  const ox = matrix[12] * halfTexels;
  const oy = matrix[13] * halfTexels;
  matrix[12] += (Math.round(ox) - ox) / halfTexels;
  matrix[13] += (Math.round(oy) - oy) / halfTexels;
}

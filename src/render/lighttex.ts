import { LIGHT_CHUNK, type LightField } from "../sim/light.ts";
import type { World } from "../sim/world.ts";

export class LightTexture {
  readonly view: GPUTextureView;
  readonly sampler: GPUSampler;
  readonly window: number;
  originX = 0;
  originZ = 0;
  private texture: GPUTexture;
  private field: LightField | null = null;
  private zeros = new Uint8Array(LIGHT_CHUNK ** 3 * 4);
  private hasLitData = false;

  constructor(private device: GPUDevice, world: World, lightweight = false) {
    const cap = lightweight ? 192 : 256;
    const span = Math.max(LIGHT_CHUNK, Math.min(world.sizeX, world.sizeZ));
    this.window = Math.min(cap, Math.floor(span / LIGHT_CHUNK) * LIGHT_CHUNK);
    this.texture = device.createTexture({
      size: [this.window, world.sizeY, this.window],
      dimension: "3d",
      format: "rgba8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.view = this.texture.createView();
    this.sampler = device.createSampler({
      magFilter: "linear",
      minFilter: "linear",
      addressModeU: "clamp-to-edge",
      addressModeV: "clamp-to-edge",
      addressModeW: "clamp-to-edge",
    });
  }

  get bytes(): number {
    return this.window * this.window * this.texture.height * 4;
  }

  update(field: LightField | null, targetX = 0, targetZ = 0) {
    if (!field) return;
    if (field !== this.field) {
      this.field = field;
      this.snapOrigin(targetX, targetZ, true);
      this.uploadWindow(field);
      field.changed.clear();
      return;
    }
    if (this.snapOrigin(targetX, targetZ, false)) this.uploadWindow(field);
    if (!field.changed.size) return;
    for (const chunk of field.changed) {
      const [x, y, z] = field.chunkOrigin(chunk);
      if (!this.inWindow(x, z)) continue;
      this.writeChunk(field, chunk, x, y, z);
    }
    this.hasLitData = field.chunks.size > 0;
    field.changed.clear();
  }

  private snapOrigin(targetX: number, targetZ: number, force: boolean): boolean {
    const W = this.window;
    const world = this.field?.world;
    if (!world) return false;
    const maxOrigin = Math.max(0, Math.min(world.sizeX, world.sizeZ) - W);
    const deadBand = W / 2 - LIGHT_CHUNK;
    if (
      !force &&
      Math.abs(targetX - (this.originX + W / 2)) <= deadBand &&
      Math.abs(targetZ - (this.originZ + W / 2)) <= deadBand
    ) {
      return false;
    }
    const snap = (value: number) =>
      Math.max(0, Math.min(maxOrigin, Math.round((value - W / 2) / LIGHT_CHUNK) * LIGHT_CHUNK));
    const nx = snap(targetX);
    const nz = snap(targetZ);
    if (nx === this.originX && nz === this.originZ) return false;
    this.originX = nx;
    this.originZ = nz;
    return true;
  }

  private uploadWindow(field: LightField) {
    if (field.chunks.size === 0 && !this.hasLitData) return;
    const chunkSize = LIGHT_CHUNK;
    const slots = this.window / chunkSize;
    for (let cz = 0; cz < slots; cz++) {
      for (let cy = 0; cy < field.cy; cy++) {
        for (let cx = 0; cx < slots; cx++) {
          const wx = this.originX + cx * chunkSize;
          const wz = this.originZ + cz * chunkSize;
          const idx = field.chunkOf(wx, cy * chunkSize, wz);
          const data = field.chunks.get(idx);
          this.device.queue.writeTexture(
            {
              texture: this.texture,
              origin: { x: cx * chunkSize, y: cy * chunkSize, z: cz * chunkSize },
            },
            data ?? this.zeros,
            { bytesPerRow: chunkSize * 4, rowsPerImage: chunkSize },
            [chunkSize, chunkSize, chunkSize],
          );
        }
      }
    }
    this.hasLitData = field.chunks.size > 0;
  }

  private inWindow(x: number, z: number): boolean {
    return x >= this.originX && z >= this.originZ &&
      x < this.originX + this.window && z < this.originZ + this.window;
  }

  private writeChunk(field: LightField, chunk: number, wx: number, wy: number, wz: number) {
    this.device.queue.writeTexture(
      { texture: this.texture, origin: { x: wx - this.originX, y: wy, z: wz - this.originZ } },
      field.chunks.get(chunk) ?? this.zeros,
      { bytesPerRow: LIGHT_CHUNK * 4, rowsPerImage: LIGHT_CHUNK },
      [LIGHT_CHUNK, LIGHT_CHUNK, LIGHT_CHUNK],
    );
  }

  destroy() {
    this.texture.destroy();
  }
}

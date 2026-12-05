import { LIGHT_CHUNK, type LightField } from "../sim/light.ts";
import type { World } from "../sim/world.ts";

/**
 * The light field (sim/light.ts) on the GPU: a fixed-size 3D texture covering a sliding
 * window of the world, so VRAM stays bounded no matter the world size (256² window:
 * 16 MB on desktop, 9 MB at 192² on mobile). The window is always aligned to
 * LIGHT_CHUNK boundaries and recenters on the camera target with a one-chunk dead band,
 * so small camera moves never trigger re-uploads. Only the chunks the field recomputed
 * are uploaded each frame; a recenter re-uploads the window (rare, by construction).
 *
 * The shader reads `frame.lightOrigin` (origin x, origin z, 1/size, 1/size) to map world
 * cells into the window; outside the window the lamp term returns 0 (no lamps out there).
 */
export class LightTexture {
  readonly view: GPUTextureView;
  readonly sampler: GPUSampler;
  readonly window: number;
  /** Window origin in world cells (multiple of LIGHT_CHUNK). */
  originX = 0;
  originZ = 0;
  private texture: GPUTexture;
  private field: LightField | null = null;
  private zeros = new Uint8Array(LIGHT_CHUNK ** 3 * 4);

  constructor(
    private device: GPUDevice,
    world: World,
    lightweight = false,
  ) {
    const cap = lightweight ? 192 : 256;
    // Never larger than the world, always a whole number of light chunks.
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

  /** VRAM the light texture occupies, in megabytes. */
  get bytes(): number {
    return this.window * this.window * this.texture.height * 4;
  }

  /** Upload what changed; recenter the window first if the target drifted past the dead band. */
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
    for (const c of field.changed) {
      const [x, y, z] = field.chunkOrigin(c);
      if (!this.inWindow(x, z)) continue;
      this.writeChunk(field, c, x, y, z);
    }
    field.changed.clear();
  }

  /** Snap the window origin to chunks around the target; true if it moved. */
  private snapOrigin(targetX: number, targetZ: number, force: boolean): boolean {
    const W = this.window;
    const world = this.field?.world;
    if (!world) return false;
    const max = Math.max(0, Math.min(world.sizeX, world.sizeZ) - W);
    const band = W / 2 - LIGHT_CHUNK;
    if (
      !force && Math.abs(targetX - (this.originX + W / 2)) <= band &&
      Math.abs(targetZ - (this.originZ + W / 2)) <= band
    ) return false;
    const snap = (v: number) =>
      Math.max(0, Math.min(max, Math.round((v - W / 2) / LIGHT_CHUNK) * LIGHT_CHUNK));
    const nx = snap(targetX), nz = snap(targetZ);
    if (nx === this.originX && nz === this.originZ) return false;
    this.originX = nx;
    this.originZ = nz;
    return true;
  }

  /** Rewrite every chunk slot in the window (unchanged chunks included). */
  private uploadWindow(field: LightField) {
    const C = LIGHT_CHUNK;
    const slots = this.window / C;
    for (let cz = 0; cz < slots; cz++) {
      for (let cy = 0; cy < field.cy; cy++) {
        for (let cx = 0; cx < slots; cx++) {
          const wx = this.originX + cx * C, wz = this.originZ + cz * C;
          const idx = field.chunkOf(wx, cy * C, wz);
          const data = field.chunks.get(idx);
          this.device.queue.writeTexture(
            { texture: this.texture, origin: { x: cx * C, y: cy * C, z: cz * C } },
            data ?? this.zeros,
            { bytesPerRow: C * 4, rowsPerImage: C },
            [C, C, C],
          );
        }
      }
    }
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

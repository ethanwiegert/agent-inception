import { Block, CHUNK, World } from "../sim/world.ts";

export interface DirtyRect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

const EMPTY_RECTS: readonly DirtyRect[] = [];
const NEIGHBORS = [-1, 0, 1, 0, 0, -1, 0, 1, -1, -1, 1, -1, -1, 1, 1, 1];

function isGrassyNeighbor(world: World, x: number, z: number, level: number): boolean {
  const height = world.heightAt(x, z);
  return height >= 0 && Math.abs(height - level) <= 1 && world.get(x, height, z) === Block.Grass &&
    world.waterDepth(x, z) === 0;
}

export function fillSurfaceTexels(
  world: World,
  texels: Uint16Array,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
) {
  for (let z = z0; z < z1; z++) {
    for (let x = x0; x < x1; x++) {
      const col = z * world.sizeX + x;
      const height = world.top[col];
      const offset = col * 4;
      texels[offset] = Math.max(height, 0);
      texels[offset + 1] = height >= 0 ? world.get(x, height, z) : 0;
      let edges = 0;
      for (let k = 0; k < 8; k++) {
        if (isGrassyNeighbor(world, x + NEIGHBORS[k * 2], z + NEIGHBORS[k * 2 + 1], height)) {
          edges |= 1 << k;
        }
      }
      texels[offset + 2] = world.slopeMask(x, z) | (edges << 4);
      texels[offset + 3] = world.waterTop[col] + 1;
    }
  }
}

export class SurfaceTexture {
  readonly texture: GPUTexture;
  readonly view: GPUTextureView;
  readonly texels: Uint16Array<ArrayBuffer>;
  version = 0;
  private versions: Uint32Array;
  private dirty: DirtyRect[] = [];
  private initialized = false;

  constructor(private device: GPUDevice, private world: World) {
    this.texture = device.createTexture({
      size: [world.sizeX, world.sizeZ],
      format: "rgba16uint",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.view = this.texture.createView();
    this.texels = new Uint16Array(world.sizeX * world.sizeZ * 4);
    this.versions = new Uint32Array(world.chunkVersion.length);
  }

  takeDirtyRects(): readonly DirtyRect[] {
    if (!this.dirty.length) return EMPTY_RECTS;
    const out = this.dirty;
    this.dirty = [];
    return out;
  }

  update() {
    const { world } = this;
    if (!this.initialized) {
      this.initialized = true;
      this.versions.set(world.chunkVersion);
      this.version++;
      fillSurfaceTexels(world, this.texels, 0, 0, world.sizeX, world.sizeZ);
      this.dirty.push({ x0: 0, z0: 0, x1: world.sizeX, z1: world.sizeZ });
      this.device.queue.writeTexture(
        { texture: this.texture, origin: [0, 0] },
        this.texels,
        { bytesPerRow: world.sizeX * 8 },
        [world.sizeX, world.sizeZ],
      );
      return;
    }
    for (let i = 0; i < this.versions.length; i++) {
      if (this.versions[i] === world.chunkVersion[i]) continue;
      this.versions[i] = world.chunkVersion[i];
      this.version++;
      const cx = (i % world.chunksX) * CHUNK;
      const cz = Math.floor(i / world.chunksX) * CHUNK;
      const x0 = Math.max(0, cx - 1);
      const z0 = Math.max(0, cz - 1);
      const x1 = Math.min(world.sizeX, cx + CHUNK + 1);
      const z1 = Math.min(world.sizeZ, cz + CHUNK + 1);
      fillSurfaceTexels(world, this.texels, x0, z0, x1, z1);
      this.dirty.push({ x0, z0, x1, z1 });
      this.device.queue.writeTexture(
        { texture: this.texture, origin: [x0, z0] },
        this.texels,
        { offset: (z0 * world.sizeX + x0) * 8, bytesPerRow: world.sizeX * 8 },
        [x1 - x0, z1 - z0],
      );
    }
  }

  destroy() {
    this.texture.destroy();
  }
}

export const grassWeightWgsl = `
fn grassBit(edges: u32, bit: u32) -> f32 {
  return f32((edges >> bit) & 1u);
}

fn grassWeight(s: vec4u, fx: f32, fz: f32) -> f32 {
  let own = f32(s.g == 1u && s.a <= s.r + 1u);
  let edges = s.b >> 4u;
  let east = fx >= 0.5;
  let south = fz >= 0.5;
  let gx = grassBit(edges, select(0u, 1u, east));
  let gz = grassBit(edges, select(2u, 3u, south));
  let gd = grassBit(edges, select(select(4u, 5u, east), select(6u, 7u, east), south));
  let tx = abs(fx - 0.5);
  let tz = abs(fz - 0.5);
  return mix(mix(own, gx, tx), mix(gz, gd, tx), tz);
}

fn isGrassy(s: vec4u, xz: vec2f) -> bool {
  let w = grassWeight(s, fract(xz.x), fract(xz.y));
  let wobble = (valueNoise(xz * 1.9) - 0.5) * 0.5 + (valueNoise(xz * 7.0) - 0.5) * 0.2;
  return w + wobble > 0.5;
}
`;

export const slopeDropWgsl = `
fn slopeDrop(mask: u32, fx: f32, fz: f32) -> f32 {
  let d00 = f32(mask & 1u);
  let d10 = f32((mask >> 1u) & 1u);
  let d01 = f32((mask >> 2u) & 1u);
  let d11 = f32((mask >> 3u) & 1u);
  if (d00 == d11) {
    if (fx >= fz) { return d00 + (d10 - d00) * fx + (d11 - d10) * fz; }
    return d00 + (d01 - d00) * fz + (d11 - d01) * fx;
  }
  if (fx + fz <= 1.0) { return d00 + (d10 - d00) * fx + (d01 - d00) * fz; }
  return d11 + (d10 - d11) * (1.0 - fz) + (d01 - d11) * (1.0 - fx);
}
`;

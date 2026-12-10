import { Block, type BlockId, slopes, solid } from "./blocks.ts";

export { Block, type BlockId, slopes, solid };

export const CHUNK = 32;
export const SEA_LEVEL = 18;

export const CARDINAL_OFFSETS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

export const NEIGHBOR6_OFFSETS: readonly (readonly [number, number, number])[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

export function slopeDrop(mask: number, fx: number, fz: number): number {
  const d00 = mask & 1;
  const d10 = (mask >> 1) & 1;
  const d01 = (mask >> 2) & 1;
  const d11 = (mask >> 3) & 1;
  if (d00 === d11) {
    return fx >= fz
      ? d00 + (d10 - d00) * fx + (d11 - d10) * fz
      : d00 + (d01 - d00) * fz + (d11 - d01) * fx;
  }
  return fx + fz <= 1
    ? d00 + (d10 - d00) * fx + (d01 - d00) * fz
    : d11 + (d10 - d11) * (1 - fz) + (d01 - d11) * (1 - fx);
}

export interface WorldData {
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  blocks: Uint8Array<ArrayBuffer>;
  top: Int16Array<ArrayBuffer>;
  waterTop: Int16Array<ArrayBuffer>;
}

export class World {
  readonly blocks: Uint8Array;
  readonly top: Int16Array;
  readonly waterTop: Int16Array;
  readonly propSolid: Uint8Array;
  readonly objectAt: Int32Array;
  readonly objSolid: Uint8Array;
  readonly objLift: Float32Array;
  readonly fire: Uint8Array;
  readonly chunksX: number;
  readonly chunksZ: number;
  readonly chunkVersion: Uint32Array;
  private masks: Int8Array;

  constructor(
    readonly sizeX: number,
    readonly sizeY: number,
    readonly sizeZ: number,
    data?: WorldData,
  ) {
    const columns = sizeX * sizeZ;
    this.blocks = data?.blocks ?? new Uint8Array(sizeX * sizeY * sizeZ);
    this.top = data?.top ?? new Int16Array(columns).fill(-1);
    this.waterTop = data?.waterTop ?? new Int16Array(columns).fill(-1);
    this.propSolid = new Uint8Array(columns);
    this.objectAt = new Int32Array(columns);
    this.objSolid = new Uint8Array(columns);
    this.objLift = new Float32Array(columns);
    this.fire = new Uint8Array(columns);
    this.chunksX = Math.ceil(sizeX / CHUNK);
    this.chunksZ = Math.ceil(sizeZ / CHUNK);
    this.chunkVersion = new Uint32Array(this.chunksX * this.chunksZ);
    this.masks = new Int8Array(columns).fill(-1);
  }

  static fromData(data: WorldData): World {
    const world = new World(data.sizeX, data.sizeY, data.sizeZ, data);
    world.chunkVersion.fill(1);
    return world;
  }

  data(): WorldData {
    return {
      sizeX: this.sizeX,
      sizeY: this.sizeY,
      sizeZ: this.sizeZ,
      blocks: this.blocks.slice(),
      top: this.top.slice(),
      waterTop: this.waterTop.slice(),
    };
  }

  index(x: number, y: number, z: number): number {
    return (y * this.sizeZ + z) * this.sizeX + x;
  }

  colKey(x: number, z: number): number {
    return z * this.sizeX + x;
  }

  inColumn(x: number, z: number): boolean {
    return x >= 0 && z >= 0 && x < this.sizeX && z < this.sizeZ;
  }

  inBounds(x: number, y: number, z: number): boolean {
    return x >= 0 && y >= 0 && z >= 0 && x < this.sizeX && y < this.sizeY && z < this.sizeZ;
  }

  get(x: number, y: number, z: number): BlockId {
    return this.inBounds(x, y, z) ? this.blocks[this.index(x, y, z)] : Block.Air;
  }

  setRaw(x: number, y: number, z: number, block: BlockId): void {
    if (!this.inBounds(x, y, z)) return;
    this.blocks[this.index(x, y, z)] = block;
  }

  invalidateMasksNear(x: number, z: number): void {
    const x0 = Math.max(0, x - 2);
    const x1 = Math.min(this.sizeX - 1, x + 2);
    const z0 = Math.max(0, z - 2);
    const z1 = Math.min(this.sizeZ - 1, z + 2);
    for (let nz = z0; nz <= z1; nz++) {
      const row = nz * this.sizeX;
      for (let nx = x0; nx <= x1; nx++) this.masks[row + nx] = -1;
    }
  }

  withTemporaryBlock<T>(x: number, y: number, z: number, block: BlockId, fn: () => T): T {
    if (!this.inBounds(x, y, z)) return fn();
    const idx = this.index(x, y, z);
    const previous = this.blocks[idx];
    this.blocks[idx] = block;
    this.updateTop(x, z);
    this.invalidateMasksNear(x, z);
    try {
      return fn();
    } finally {
      this.blocks[idx] = previous;
      this.updateTop(x, z);
      this.invalidateMasksNear(x, z);
    }
  }

  set(x: number, y: number, z: number, block: BlockId): void {
    if (!this.inBounds(x, y, z)) return;
    this.blocks[this.index(x, y, z)] = block;
    this.updateTop(x, z);
    this.invalidateMasksNear(x, z);
    const cx0 = Math.max(0, Math.floor((x - 1) / CHUNK));
    const cx1 = Math.min(this.chunksX - 1, Math.floor((x + 1) / CHUNK));
    const cz0 = Math.max(0, Math.floor((z - 1) / CHUNK));
    const cz1 = Math.min(this.chunksZ - 1, Math.floor((z + 1) / CHUNK));
    for (let cz = cz0; cz <= cz1; cz++) {
      const row = cz * this.chunksX;
      for (let cx = cx0; cx <= cx1; cx++) this.chunkVersion[row + cx]++;
    }
  }

  slopeMask(x: number, z: number): number {
    if (!this.inColumn(x, z)) return this.computeMask(x, z);
    const key = z * this.sizeX + x;
    let mask = this.masks[key];
    if (mask < 0) mask = this.masks[key] = this.computeMask(x, z);
    return mask;
  }

  private computeMask(x: number, z: number): number {
    const h = this.heightAt(x, z);
    if (h < 1 || !slopes(this.get(x, h, z))) return 0;
    let mask = 0;
    for (let corner = 0; corner < 4; corner++) {
      const sx = corner & 1 ? 1 : -1;
      const sz = corner & 2 ? 1 : -1;
      let lower = false;
      let blocked = false;
      for (let k = 0; k < 3; k++) {
        const nx = x + (k === 1 ? 0 : sx);
        const nz = z + (k === 0 ? 0 : sz);
        const nh = this.heightAt(nx, nz);
        if (nh > h || (nh === h && !slopes(this.get(nx, nh, nz)))) blocked = true;
        else if (nh === h - 1) lower = true;
      }
      if (lower && !blocked) mask |= 1 << corner;
    }
    return mask;
  }

  surfaceY(x: number, z: number, feet?: number): number {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    const h = this.heightAt(ix, iz);
    if (h < 0) return 0;
    const below = feet === undefined ? h : this.floorBelow(ix, iz, Math.floor(feet + 0.5));
    const floor = below < 0 ? h : below;
    if (floor !== h) return floor + 1;
    const lift = this.objLift[iz * this.sizeX + ix];
    if (lift) return h + 1 + lift;
    const mask = this.slopeMask(ix, iz);
    return h + 1 - (mask ? slopeDrop(mask, x - ix, z - iz) : 0);
  }

  floorBelow(x: number, z: number, maxY: number): number {
    if (!this.inColumn(x, z)) return -1;
    const col = z * this.sizeX + x;
    const plane = this.sizeX * this.sizeZ;
    const startY = Math.min(maxY, this.top[col]);
    const blocks = this.blocks;
    const sizeY = this.sizeY;
    for (let y = startY; y >= 0; y--) {
      const idx = y * plane + col;
      if (!solid(blocks[idx])) continue;
      if (y + 1 < sizeY && solid(blocks[idx + plane])) continue;
      if (y + 2 < sizeY && solid(blocks[idx + plane * 2])) continue;
      return y;
    }
    return -1;
  }

  blocked(x: number, z: number): boolean {
    const key = z * this.sizeX + x;
    return this.propSolid[key] === 1 || this.objSolid[key] === 1 || this.fire[key] === 1;
  }

  waterDepth(x: number, z: number, floor = this.heightAt(x, z)): number {
    if (!this.inColumn(x, z)) return 0;
    const water = this.waterTop[z * this.sizeX + x];
    return water > floor ? water - floor : 0;
  }

  heightAt(x: number, z: number): number {
    x = Math.floor(x);
    z = Math.floor(z);
    if (!this.inColumn(x, z)) return -1;
    return this.top[z * this.sizeX + x];
  }

  updateTop(x: number, z: number): void {
    const col = z * this.sizeX + x;
    const plane = this.sizeX * this.sizeZ;
    const blocks = this.blocks;
    let y = this.sizeY - 1;
    let idx = y * plane + col;
    while (y >= 0 && blocks[idx] === Block.Air) {
      y--;
      idx -= plane;
    }
    let water = -1;
    if (y >= 0 && blocks[idx] === Block.Water) {
      water = y;
      while (y >= 0 && !solid(blocks[idx])) {
        y--;
        idx -= plane;
      }
    }
    this.top[col] = y;
    this.waterTop[col] = water;
  }
}

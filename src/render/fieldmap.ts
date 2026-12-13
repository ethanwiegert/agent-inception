import type { Props } from "../sim/props.ts";
import { hash2 } from "../sim/rng.ts";
import type { World } from "../sim/world.ts";
import { clamp01 } from "./gpu_util.ts";
import type { SurfaceTexture } from "./surface.ts";

const SHORE_REACH = 8;
const DIST_MAX = SHORE_REACH + 1;
const REBUILD_PAD = SHORE_REACH + 4;
const CROWN_PAD = 7;
const HORIZON_STEPS = [1, 2, 4] as const;
const DIRS = [-1, 0, 1, 0, 0, -1, 0, 1, -1, -1, 1, -1, -1, 1, 1, 1];

export interface FieldRect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export interface PropsLike {
  readonly map: Map<number, { design: number; planted: number; grow: number }>;
  info(p: { design: number; planted: number; grow: number }):
    | { floats: boolean; solid: boolean; small: boolean }
    | null;
  growth(p: { planted: number; grow: number }, tick: number): number;
  takeDirtyTiles(): Set<number>;
}

function chamfer(dist: Float32Array, w: number, h: number, rect: FieldRect, forward: boolean) {
  const z0 = forward ? rect.z0 : rect.z1 - 1;
  const z1 = forward ? rect.z1 : rect.z0 - 1;
  const dz = forward ? 1 : -1;
  const x0 = forward ? rect.x0 : rect.x1 - 1;
  const x1 = forward ? rect.x1 : rect.x0 - 1;
  const dx = forward ? 1 : -1;
  for (let z = z0; z !== z1; z += dz) {
    for (let x = x0; x !== x1; x += dx) {
      const col = z * w + x;
      let best = dist[col];
      for (let k = 0; k < 8; k++) {
        const nx = x + DIRS[k * 2];
        const nz = z + DIRS[k * 2 + 1];
        if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
        best = Math.min(best, dist[nz * w + nx] + (k < 4 ? 1 : 1.4142), DIST_MAX);
      }
      dist[col] = best;
    }
  }
}

function mergeRects(rects: FieldRect[]): FieldRect[] {
  const merged: FieldRect[] = [];
  for (const rect of rects) {
    let cur = { ...rect };
    let i = 0;
    while (i < merged.length) {
      const other = merged[i];
      if (cur.x0 <= other.x1 && other.x0 <= cur.x1 && cur.z0 <= other.z1 && other.z0 <= cur.z1) {
        cur = {
          x0: Math.min(cur.x0, other.x0),
          z0: Math.min(cur.z0, other.z0),
          x1: Math.max(cur.x1, other.x1),
          z1: Math.max(cur.z1, other.z1),
        };
        merged.splice(i, 1);
      } else {
        i++;
      }
    }
    merged.push(cur);
  }
  return merged;
}

function padRect(rect: FieldRect, margin: number, w: number, h: number): FieldRect {
  return {
    x0: Math.max(0, rect.x0 - margin),
    z0: Math.max(0, rect.z0 - margin),
    x1: Math.min(w, rect.x1 + margin),
    z1: Math.min(h, rect.z1 + margin),
  };
}

export class FieldMapData {
  readonly bytes: Uint8Array<ArrayBuffer>;
  private occRaw: Float32Array;
  private occ: Float32Array;
  private dist: Float32Array;
  private blurTmp: Float32Array;
  private built = false;
  private lastGrowthTick = -1;
  private hasGrowingProps = false;

  constructor(readonly sizeX: number, readonly sizeZ: number) {
    const cells = sizeX * sizeZ;
    this.bytes = new Uint8Array(cells * 2);
    this.occRaw = new Float32Array(cells);
    this.occ = new Float32Array(cells);
    this.dist = new Float32Array(cells);
    this.blurTmp = new Float32Array(cells);
  }

  update(
    texels: Uint16Array,
    props: PropsLike | null,
    tick: number,
    edits: readonly FieldRect[],
  ): FieldRect | null {
    if (!this.built) return this.rebuildAll(texels, props, tick);
    const w = this.sizeX;
    const h = this.sizeZ;
    const rects: FieldRect[] = [];
    for (let i = 0; i < edits.length; i++) {
      const edit = edits[i];
      if (edit.x1 > edit.x0 && edit.z1 > edit.z0) rects.push({ ...edit });
    }
    if (props) {
      const dirtyTiles = props.takeDirtyTiles();
      if (dirtyTiles.size > 0) {
        for (const key of dirtyTiles) {
          rects.push(this.crownRect(key));
          const prop = props.map.get(key);
          if (prop && props.growth(prop, tick) < 1) this.hasGrowingProps = true;
        }
      }
      if (this.hasGrowingProps && tick !== this.lastGrowthTick) {
        this.lastGrowthTick = tick;
        let stillGrowing = false;
        for (const [key, prop] of props.map) {
          if (props.growth(prop, tick) < 1) {
            stillGrowing = true;
            rects.push(this.crownRect(key));
          }
        }
        this.hasGrowingProps = stillGrowing;
      }
    }
    if (!rects.length) return null;
    const merged = mergeRects(rects);
    let totalCells = 0;
    const padded = merged.map((rect) => {
      const expanded = padRect(rect, REBUILD_PAD, w, h);
      totalCells += (expanded.x1 - expanded.x0) * (expanded.z1 - expanded.z0);
      return expanded;
    });
    if (totalCells > (w * h) / 2) return this.rebuildAll(texels, props, tick);
    const union: FieldRect = { x0: w, z0: h, x1: 0, z1: 0 };
    for (const rect of padded) {
      this.rebuildRect(texels, props, tick, rect);
      union.x0 = Math.min(union.x0, rect.x0);
      union.z0 = Math.min(union.z0, rect.z0);
      union.x1 = Math.max(union.x1, rect.x1);
      union.z1 = Math.max(union.z1, rect.z1);
    }
    return union;
  }

  rebuildAll(texels: Uint16Array, props: PropsLike | null, tick: number): FieldRect {
    const whole: FieldRect = { x0: 0, z0: 0, x1: this.sizeX, z1: this.sizeZ };
    this.rebuildRect(texels, props, tick, whole);
    this.built = true;
    this.lastGrowthTick = tick;
    this.hasGrowingProps = false;
    if (props) {
      props.takeDirtyTiles();
      for (const prop of props.map.values()) {
        if (props.growth(prop, tick) < 1) {
          this.hasGrowingProps = true;
          break;
        }
      }
    }
    return whole;
  }

  private rebuildRect(
    texels: Uint16Array,
    props: PropsLike | null,
    tick: number,
    rect: FieldRect,
  ) {
    const raw = padRect(rect, 2, this.sizeX, this.sizeZ);
    this.computeRawOcclusion(texels, props, tick, raw);
    this.blurOcclusion(rect, raw);
    this.seedShoreDistance(texels, rect);
    chamfer(this.dist, this.sizeX, this.sizeZ, rect, true);
    chamfer(this.dist, this.sizeX, this.sizeZ, rect, false);
    this.encodeBytes(texels, rect);
  }

  private computeRawOcclusion(
    texels: Uint16Array,
    props: PropsLike | null,
    tick: number,
    rect: FieldRect,
  ) {
    const w = this.sizeX;
    const h = this.sizeZ;
    for (let z = rect.z0; z < rect.z1; z++) {
      for (let x = rect.x0; x < rect.x1; x++) {
        const col = z * w + x;
        const top = texels[col * 4];
        let lost = 0;
        for (let k = 0; k < 8; k++) {
          const dx = DIRS[k * 2];
          const dz = DIRS[k * 2 + 1];
          const diagScale = k < 4 ? 1 : Math.SQRT2;
          let horizon = 0;
          for (let s = 0; s < HORIZON_STEPS.length; s++) {
            const d = HORIZON_STEPS[s];
            const nx = x + dx * d;
            const nz = z + dz * d;
            if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
            horizon = Math.max(horizon, (texels[(nz * w + nx) * 4] - top) / (d * diagScale));
          }
          lost += Math.min(1, horizon * 0.42);
        }
        this.occRaw[col] = 1 - lost / 8;
      }
    }
    if (!props) return;
    for (const [key, prop] of props.map) {
      const info = props.info(prop);
      if (!info || info.floats) continue;
      const big = info.solid;
      if (!big && info.small) continue;
      const tx = key % w;
      const tz = Math.floor(key / w);
      const size = 0.85 + hash2(tx, tz, 3) * 0.3;
      const growth = 0.15 + 0.85 * props.growth(prop, tick);
      const radius = (big ? 3.0 : 1.5) * size * growth;
      const weight = big ? 0.5 : 0.3;
      const cx = tx + 0.5 + (hash2(tx, tz, 1) - 0.5) * (big ? 0.3 : 0.5);
      const cz = tz + 0.5 + (hash2(tx, tz, 2) - 0.5) * (big ? 0.3 : 0.5);
      const rr = Math.ceil(radius);
      const x0 = Math.max(rect.x0, Math.floor(cx - rr));
      const x1 = Math.min(rect.x1 - 1, Math.ceil(cx + rr));
      const z0 = Math.max(rect.z0, Math.floor(cz - rr));
      const z1 = Math.min(rect.z1 - 1, Math.ceil(cz + rr));
      const radiusSq = radius * radius;
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          const d2 = (x + 0.5 - cx) ** 2 + (z + 0.5 - cz) ** 2;
          if (d2 >= radiusSq) continue;
          this.occRaw[z * w + x] *= 1 - weight * (1 - d2 / radiusSq);
        }
      }
    }
  }

  private blurOcclusion(out: FieldRect, src: FieldRect) {
    const w = this.sizeX;
    const h = this.sizeZ;
    const raw = this.occRaw;
    const tmp = this.blurTmp;
    const dst = this.occ;
    // Separable 5-tap binomial Gaussian [1, 4, 6, 4, 1] avoids the square footprint of a box blur.
    const weights = [1, 4, 6, 4, 1];
    for (let z = src.z0; z < src.z1; z++) {
      for (let x = src.x0; x < src.x1; x++) {
        let sum = 0;
        let wsum = 0;
        for (let k = -2; k <= 2; k++) {
          const nx = x + k;
          if (nx < 0 || nx >= w) continue;
          const wt = weights[k + 2];
          sum += raw[z * w + nx] * wt;
          wsum += wt;
        }
        tmp[z * w + x] = sum / wsum;
      }
    }
    for (let z = out.z0; z < out.z1; z++) {
      for (let x = out.x0; x < out.x1; x++) {
        let sum = 0;
        let wsum = 0;
        for (let k = -2; k <= 2; k++) {
          const nz = z + k;
          if (nz < 0 || nz >= h) continue;
          const wt = weights[k + 2];
          sum += tmp[nz * w + x] * wt;
          wsum += wt;
        }
        dst[z * w + x] = sum / wsum;
      }
    }
  }

  private seedShoreDistance(texels: Uint16Array, rect: FieldRect) {
    const w = this.sizeX;
    const h = this.sizeZ;
    for (let z = rect.z0; z < rect.z1; z++) {
      for (let x = rect.x0; x < rect.x1; x++) {
        const col = z * w + x;
        const water = texels[col * 4 + 3] > 0;
        let boundary = false;
        for (let k = 0; k < 4; k++) {
          const nx = x + DIRS[k * 2];
          const nz = z + DIRS[k * 2 + 1];
          if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
          if ((texels[(nz * w + nx) * 4 + 3] > 0) !== water) boundary = true;
        }
        this.dist[col] = boundary ? 0 : DIST_MAX;
      }
    }
  }

  private encodeBytes(texels: Uint16Array, rect: FieldRect) {
    const w = this.sizeX;
    for (let z = rect.z0; z < rect.z1; z++) {
      for (let x = rect.x0; x < rect.x1; x++) {
        const col = z * w + x;
        const dist = this.dist[col];
        const signed = texels[col * 4 + 3] > 0 ? -dist : dist;
        const shoreByte = clamp01(0.5 + signed / (SHORE_REACH * 2));
        this.bytes[col * 2] = Math.round(clamp01(this.occ[col]) * 255);
        this.bytes[col * 2 + 1] = Math.round(shoreByte * 255);
      }
    }
  }

  private crownRect(key: number): FieldRect {
    const w = this.sizeX;
    const h = this.sizeZ;
    const cx = key % w;
    const cz = Math.floor(key / w);
    return {
      x0: Math.max(0, cx - CROWN_PAD),
      z0: Math.max(0, cz - CROWN_PAD),
      x1: Math.min(w, cx + CROWN_PAD + 1),
      z1: Math.min(h, cz + CROWN_PAD + 1),
    };
  }
}

export class FieldMap {
  readonly texture: GPUTexture;
  readonly view: GPUTextureView;
  readonly sampler: GPUSampler;
  version = 0;
  private core: FieldMapData;
  private scratch: Uint8Array<ArrayBuffer> | null = null;

  constructor(private device: GPUDevice, private world: World) {
    this.texture = device.createTexture({
      size: [world.sizeX, world.sizeZ],
      format: "rg8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.view = this.texture.createView();
    this.sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
    this.core = new FieldMapData(world.sizeX, world.sizeZ);
  }

  update(surface: SurfaceTexture, props: Props | null, tick: number) {
    const rect = this.core.update(surface.texels, props, tick, surface.takeDirtyRects());
    if (!rect) return;
    this.upload(rect);
    this.version++;
  }

  private upload(rect: FieldRect) {
    const w = rect.x1 - rect.x0;
    const h = rect.z1 - rect.z0;
    const worldW = this.world.sizeX;
    const rowBytes = w * 2;
    if (rect.x0 === 0 && w === worldW && (worldW * 2) % 256 === 0) {
      this.device.queue.writeTexture(
        { texture: this.texture, origin: { x: 0, y: rect.z0 } },
        this.core.bytes.subarray(rect.z0 * worldW * 2, rect.z1 * worldW * 2),
        { bytesPerRow: worldW * 2 },
        [w, h],
      );
      return;
    }
    const paddedRow = Math.ceil(rowBytes / 256) * 256;
    const need = paddedRow * h;
    if (!this.scratch || this.scratch.length < need) this.scratch = new Uint8Array(need);
    const src = this.core.bytes;
    for (let z = 0; z < h; z++) {
      const srcOff = ((rect.z0 + z) * worldW + rect.x0) * 2;
      this.scratch.set(src.subarray(srcOff, srcOff + rowBytes), z * paddedRow);
    }
    this.device.queue.writeTexture(
      { texture: this.texture, origin: { x: rect.x0, y: rect.z0 } },
      this.scratch.subarray(0, need),
      { bytesPerRow: paddedRow },
      [w, h],
    );
  }

  destroy() {
    this.texture.destroy();
  }
}

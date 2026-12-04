import { hash2 } from "../sim/rng.ts";
import type { Props } from "../sim/props.ts";
import type { World } from "../sim/world.ts";
import type { SurfaceTexture } from "./surface.ts";

/** How far the shore-distance channel reaches either side of the waterline, in blocks. */
const SHORE_REACH = 8;
/** Stored and propagated distances are clamped to this; the g channel clamps at SHORE_REACH anyway. */
const DIST_MAX = SHORE_REACH + 1;
/** Dirty rects are padded by this before recomputation: shore reach plus a margin. */
const PAD = SHORE_REACH + 4;
/** Crown shading reaches at most ~3.5 blocks plus the 2-block blur; 7 covers removal too. */
const CROWN_PAD = 7;

export interface FieldRect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** The slice of `Props` the field map reads (structural, so tests can fake it). */
export interface PropsLike {
  readonly map: Map<number, { design: number; planted: number; grow: number }>;
  info(p: { design: number; planted: number; grow: number }):
    | { floats: boolean; solid: boolean; small: boolean }
    | null;
  growth(p: { planted: number; grow: number }, tick: number): number;
  takeDirtyTiles(): Set<number>;
}

const DIRS = [-1, 0, 1, 0, 0, -1, 0, 1, -1, -1, 1, -1, -1, 1, 1, 1];

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Two-sweep chamfer over one rect; cells outside it keep their stored (already clamped) values. */
function chamfer(dist: Float32Array, w: number, h: number, r: FieldRect, forward: boolean) {
  const z0 = forward ? r.z0 : r.z1 - 1, z1 = forward ? r.z1 : r.z0 - 1, dz = forward ? 1 : -1;
  const x0 = forward ? r.x0 : r.x1 - 1, x1 = forward ? r.x1 : r.x0 - 1, dx = forward ? 1 : -1;
  for (let z = z0; z !== z1; z += dz) {
    for (let x = x0; x !== x1; x += dx) {
      const c = z * w + x;
      let d = dist[c];
      for (let k = 0; k < 8; k++) {
        const nx = x + DIRS[k * 2], nz = z + DIRS[k * 2 + 1];
        if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
        d = Math.min(d, dist[nz * w + nx] + (k < 4 ? 1 : 1.4142), DIST_MAX);
      }
      dist[c] = d;
    }
  }
}

/** Merge overlapping or touching rects. */
function mergeRects(rects: FieldRect[]): FieldRect[] {
  const out: FieldRect[] = [];
  for (const r of rects) {
    let cur = { ...r };
    let i = 0;
    while (i < out.length) {
      const o = out[i];
      if (cur.x0 <= o.x1 && o.x0 <= cur.x1 && cur.z0 <= o.z1 && o.z0 <= cur.z1) {
        cur = {
          x0: Math.min(cur.x0, o.x0),
          z0: Math.min(cur.z0, o.z0),
          x1: Math.max(cur.x1, o.x1),
          z1: Math.max(cur.z1, o.z1),
        };
        out.splice(i, 1);
      } else i++;
    }
    out.push(cur);
  }
  return out;
}

const pad = (r: FieldRect, p: number, w: number, h: number): FieldRect => ({
  x0: Math.max(0, r.x0 - p),
  z0: Math.max(0, r.z0 - p),
  x1: Math.min(w, r.x1 + p),
  z1: Math.min(h, r.z1 + p),
});

/**
 * The sky-occlusion and shore-distance grid on the CPU, kept incrementally up to date.
 * `rebuildAll` computes everything; `update` recomputes only what changed (plus a fixed
 * margin) and returns the union of the rects it rewrote, or null if nothing changed.
 * Byte layout matches the rg8unorm texture the GPU samples: r = occlusion, g = shore distance.
 */
export class FieldMapData {
  /** Final bytes, row-major, 2 per texel. */
  readonly bytes: Uint8Array;
  private occRaw: Float32Array;
  private occ: Float32Array;
  private dist: Float32Array;
  private blurTmp: Float32Array;
  private built = false;

  constructor(readonly sizeX: number, readonly sizeZ: number) {
    const n = sizeX * sizeZ;
    this.bytes = new Uint8Array(n * 2);
    this.occRaw = new Float32Array(n);
    this.occ = new Float32Array(n);
    this.dist = new Float32Array(n);
    this.blurTmp = new Float32Array(n);
  }

  /** Incremental update; builds everything on the first call. Returns the rewritten rect, if any. */
  update(
    texels: Uint16Array,
    props: PropsLike | null,
    tick: number,
    edits: readonly FieldRect[],
  ): FieldRect | null {
    if (!this.built) return this.rebuildAll(texels, props, tick);
    const w = this.sizeX, h = this.sizeZ;
    const rects: FieldRect[] = [];
    for (const e of edits) {
      if (e.x1 > e.x0 && e.z1 > e.z0) rects.push({ ...e });
    }
    if (props) {
      for (const key of props.takeDirtyTiles()) {
        rects.push(this.crownRect(key));
      }
      // Growing crowns keep shading new ground; rescan every update (cheap: one pass over the map).
      for (const [key, p] of props.map) {
        if (props.growth(p, tick) < 1) rects.push(this.crownRect(key));
      }
    }
    const merged = mergeRects(rects);
    if (!merged.length) return null;
    let total = 0;
    const padded = merged.map((r) => {
      const p = pad(r, PAD, w, h);
      total += (p.x1 - p.x0) * (p.z1 - p.z0);
      return p;
    });
    if (total > (w * h) / 2) return this.rebuildAll(texels, props, tick);
    const union: FieldRect = { x0: w, z0: h, x1: 0, z1: 0 };
    for (const r of padded) {
      this.rebuildRect(texels, props, tick, r);
      union.x0 = Math.min(union.x0, r.x0);
      union.z0 = Math.min(union.z0, r.z0);
      union.x1 = Math.max(union.x1, r.x1);
      union.z1 = Math.max(union.z1, r.z1);
    }
    return union;
  }

  /** Full recompute; returns the whole-world rect. */
  rebuildAll(texels: Uint16Array, props: PropsLike | null, tick: number): FieldRect {
    const whole = { x0: 0, z0: 0, x1: this.sizeX, z1: this.sizeZ };
    this.rebuildRect(texels, props, tick, whole);
    this.built = true;
    return whole;
  }

  /** Recompute one (already padded) region: raw occlusion, blur, shore distance, encode. */
  private rebuildRect(
    texels: Uint16Array,
    props: PropsLike | null,
    tick: number,
    r: FieldRect,
  ) {
    const raw = pad(r, 2, this.sizeX, this.sizeZ);
    this.computeRaw(texels, props, tick, raw);
    this.blur(r, raw);
    this.seedDist(texels, r);
    chamfer(this.dist, this.sizeX, this.sizeZ, r, true);
    chamfer(this.dist, this.sizeX, this.sizeZ, r, false);
    this.encode(texels, r);
  }

  private computeRaw(texels: Uint16Array, props: PropsLike | null, tick: number, r: FieldRect) {
    const w = this.sizeX;
    for (let z = r.z0; z < r.z1; z++) {
      for (let x = r.x0; x < r.x1; x++) {
        const c = z * w + x, top = texels[c * 4];
        let lost = 0;
        for (let k = 0; k < 8; k++) {
          const dx = DIRS[k * 2], dz = DIRS[k * 2 + 1];
          let horizon = 0;
          for (const d of [1, 2, 4]) {
            const nx = x + dx * d, nz = z + dz * d;
            if (nx < 0 || nz < 0 || nx >= w || nz >= this.sizeZ) continue;
            horizon = Math.max(horizon, (texels[(nz * w + nx) * 4] - top) / d);
          }
          lost += Math.min(1, horizon * 0.42);
        }
        this.occRaw[c] = 1 - lost / 8;
      }
    }
    if (!props) return;
    for (const [key, p] of props.map) {
      const info = props.info(p);
      if (!info || info.floats) continue;
      const big = info.solid;
      if (!big && info.small) continue;
      const tx = key % w, tz = Math.floor(key / w);
      const size = 0.85 + hash2(tx, tz, 3) * 0.3;
      const growth = 0.15 + 0.85 * props.growth(p, tick);
      const radius = (big ? 1.2 + 1.8 : 0.7 + 0.8) * size * growth;
      const weight = big ? 0.5 : 0.3;
      const cx = tx + 0.5 + (hash2(tx, tz, 1) - 0.5) * (big ? 0.3 : 0.5);
      const cz = tz + 0.5 + (hash2(tx, tz, 2) - 0.5) * (big ? 0.3 : 0.5);
      const rr = Math.ceil(radius);
      const x0 = Math.max(r.x0, Math.floor(cx - rr)), x1 = Math.min(r.x1 - 1, Math.ceil(cx + rr));
      const z0 = Math.max(r.z0, Math.floor(cz - rr)), z1 = Math.min(r.z1 - 1, Math.ceil(cz + rr));
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          const d2 = (x + 0.5 - cx) ** 2 + (z + 0.5 - cz) ** 2;
          if (d2 >= radius * radius) continue;
          this.occRaw[z * w + x] *= 1 - weight * (1 - d2 / (radius * radius));
        }
      }
    }
  }

  /** Blur raw occlusion (two passes) over `out`, reading `src` (which must cover out ⊕ 2). */
  private blur(out: FieldRect, src: FieldRect) {
    const w = this.sizeX, h = this.sizeZ;
    const raw = this.occRaw, tmp = this.blurTmp, dst = this.occ;
    for (let z = src.z0; z < src.z1; z++) {
      for (let x = src.x0; x < src.x1; x++) {
        let s = 0, m = 0;
        for (let k = -2; k <= 2; k++) {
          const nx = x + k;
          if (nx < 0 || nx >= w) continue;
          s += raw[z * w + nx];
          m++;
        }
        tmp[z * w + x] = s / m;
      }
    }
    for (let z = out.z0; z < out.z1; z++) {
      for (let x = out.x0; x < out.x1; x++) {
        let s = 0, m = 0;
        for (let k = -2; k <= 2; k++) {
          const nz = z + k;
          if (nz < 0 || nz >= h) continue;
          s += tmp[nz * w + x];
          m++;
        }
        dst[z * w + x] = s / m;
      }
    }
  }

  private seedDist(texels: Uint16Array, r: FieldRect) {
    const w = this.sizeX, h = this.sizeZ;
    for (let z = r.z0; z < r.z1; z++) {
      for (let x = r.x0; x < r.x1; x++) {
        const c = z * w + x;
        const water = texels[c * 4 + 3] > 0;
        let boundary = false;
        for (let k = 0; k < 4; k++) {
          const nx = x + DIRS[k * 2], nz = z + DIRS[k * 2 + 1];
          if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
          if ((texels[(nz * w + nx) * 4 + 3] > 0) !== water) boundary = true;
        }
        this.dist[c] = boundary ? 0 : DIST_MAX;
      }
    }
  }

  private encode(texels: Uint16Array, r: FieldRect) {
    const w = this.sizeX;
    for (let z = r.z0; z < r.z1; z++) {
      for (let x = r.x0; x < r.x1; x++) {
        const c = z * w + x;
        const dist = this.dist[c];
        const signed = texels[c * 4 + 3] > 0 ? -dist : dist;
        const g = Math.min(1, Math.max(0, 0.5 + signed / (SHORE_REACH * 2)));
        this.bytes[c * 2] = Math.round(clamp01(this.occ[c]) * 255);
        this.bytes[c * 2 + 1] = Math.round(g * 255);
      }
    }
  }

  private crownRect(key: number): FieldRect {
    const w = this.sizeX, h = this.sizeZ;
    const cx = key % w, cz = Math.floor(key / w);
    return {
      x0: Math.max(0, cx - CROWN_PAD),
      z0: Math.max(0, cz - CROWN_PAD),
      x1: Math.min(w, cx + CROWN_PAD + 1),
      z1: Math.min(h, cz + CROWN_PAD + 1),
    };
  }
}

/**
 * A world-sized map of things the forward passes need to know about a column's
 * surroundings. Incremental: edits rebuild only the padded rectangles around them.
 */
export class FieldMap {
  readonly texture: GPUTexture;
  readonly view: GPUTextureView;
  readonly sampler: GPUSampler;
  /** Bumps on every rebuild. */
  version = 0;
  private core: FieldMapData;
  private scratch: Uint8Array | null = null;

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

  /** Rebuild what the surface/props did since last call; upload only the rewritten rects. */
  update(surface: SurfaceTexture, props: Props | null, tick: number) {
    const rect = this.core.update(surface.texels, props, tick, surface.takeDirtyRects());
    if (!rect) return;
    this.upload(rect);
    this.version++;
  }

  private upload(rect: FieldRect) {
    const w = rect.x1 - rect.x0, h = rect.z1 - rect.z0;
    const worldW = this.world.sizeX;
    const rowBytes = w * 2;
    if (rect.x0 === 0 && w === worldW && worldW * 2 % 256 === 0) {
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

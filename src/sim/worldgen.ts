import { Block } from "./blocks.ts";
import { fbm2 } from "./noise.ts";
import { hash2 } from "./rng.ts";
import { World } from "./world.ts";

export interface WorldGenOptions {
  seed: number;
  sizeX?: number;
  sizeZ?: number;
  sizeY?: number;
  /** 1 is the original v1 256² generator; 2 is the v1.1 biome generator. */
  genVersion?: number;
}

/** Water level for the sea, rivers and lakes. */
export const SEA_LEVEL = 18;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
/** Flat shelves of `step` height with short steep risers between them. */
const terrace = (h: number, step: number) => {
  const k = Math.floor(h / step);
  return (k + smoothstep(0.75, 1, h / step - k)) * step;
};

/**
 * An island meadow: rolling hills with some terraced cliffs, river valleys
 * winding down to the sea, sandy beaches and clay/gravel riverbeds.
 */
export function generateWorld(options: WorldGenOptions) {
  const genVersion = options.genVersion ?? (options.sizeX === 256 && options.sizeZ === 256 ? 1 : 2);
  if (genVersion === 1) return generateWorldV1({ ...options, genVersion });
  return generateWorldV2({ ...options, genVersion });
}

/** The original v1 generator, kept bit-exact for migrated save version 4 worlds. */
export function generateWorldV1({ seed, sizeX = 256, sizeZ = 256, sizeY = 64 }: WorldGenOptions) {
  const world = new World(sizeX, sizeY, sizeZ);
  const raw = new Float32Array(sizeX * sizeZ);
  const heights = new Int16Array(sizeX * sizeZ);
  const river = new Float32Array(sizeX * sizeZ);

  for (let z = 0; z < sizeZ; z++) {
    for (let x = 0; x < sizeX; x++) {
      const rolling = fbm2(x * 0.011, z * 0.011, seed, 3) * 6;
      const swell = fbm2(x * 0.004, z * 0.004, seed + 77, 2) * 5;
      const base = 22 + rolling + swell;
      // In some regions, squash the slope into flat plateaus joined by 2-4 block cliffs.
      const cliffs = smoothstep(0.2, 0.45, fbm2(x * 0.006, z * 0.006, seed + 331, 2));
      let h = lerp(base, terrace(base * 1.3, 4), cliffs);

      // Rivers follow the zero crossings of warped noise; the land sinks into valleys around them.
      const wx = fbm2(x * 0.01, z * 0.01, seed + 900, 2) * 18;
      const wz = fbm2(x * 0.01, z * 0.01, seed + 901, 2) * 18;
      const r = Math.abs(fbm2((x + wx) * 0.006, (z + wz) * 0.006, seed + 500, 2));
      river[z * sizeX + x] = r;
      h = lerp(SEA_LEVEL - 2.4, h, smoothstep(0.012, 0.1, r));

      // The island sinks into the sea toward the edges, along a wobbly coastline.
      const dx = (x / (sizeX - 1)) * 2 - 1, dz = (z / (sizeZ - 1)) * 2 - 1;
      const edge = Math.pow(dx ** 4 + dz ** 4, 0.25) +
        fbm2(x * 0.02, z * 0.02, seed + 77, 2) * 0.08;
      h = lerp(SEA_LEVEL - 7, h, smoothstep(0.98, 0.78, edge));

      raw[z * sizeX + x] = h;
    }
  }

  // Shores shelve gently: near sea level, blend toward a blurred height field so beaches
  // and riverbanks slope instead of stepping in jagged 2-3 block drops.
  const radius = 3;
  for (let z = 0; z < sizeZ; z++) {
    for (let x = 0; x < sizeX; x++) {
      const h = raw[z * sizeX + x];
      const shore = 1 - smoothstep(1.5, 5, Math.abs(h - SEA_LEVEL));
      let v = h;
      if (shore > 0) {
        let sum = 0, n = 0;
        for (let dz = -radius; dz <= radius; dz++) {
          for (let dx = -radius; dx <= radius; dx++) {
            const nx = Math.min(sizeX - 1, Math.max(0, x + dx));
            const nz = Math.min(sizeZ - 1, Math.max(0, z + dz));
            sum += raw[nz * sizeX + nx];
            n++;
          }
        }
        v = lerp(h, sum / n, shore);
      }
      heights[z * sizeX + x] = Math.max(4, Math.min(sizeY - 8, Math.round(v)));
    }
  }

  const near = (x: number, z: number, test: (h: number) => boolean, radius: number) => {
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const nx = x + dx, nz = z + dz;
        if (nx >= 0 && nz >= 0 && nx < sizeX && nz < sizeZ && test(heights[nz * sizeX + nx])) {
          return true;
        }
      }
    }
    return false;
  };

  for (let z = 0; z < sizeZ; z++) {
    for (let x = 0; x < sizeX; x++) {
      const h = heights[z * sizeX + x];
      const wet = h < SEA_LEVEL;
      const beach = !wet && h <= SEA_LEVEL + 1 && near(x, z, (n) => n < SEA_LEVEL, 2);
      const bed = fbm2(x * 0.08, z * 0.08, seed + 41, 2);
      const surface = wet
        ? river[z * sizeX + x] < 0.02 && bed > 0.35
          ? Block.Clay
          : bed < -0.45
          ? Block.Gravel
          : Block.Sand
        : beach
        ? Block.Sand
        : Block.Grass;
      for (let y = 0; y <= h; y++) {
        const block = y === h
          ? surface
          : y >= h - 3
          ? (surface === Block.Sand ? Block.Sand : Block.Dirt)
          : Block.Stone;
        world.blocks[world.index(x, y, z)] = block;
      }
      for (let y = h + 1; y <= SEA_LEVEL; y++) world.blocks[world.index(x, y, z)] = Block.Water;
      world.top[z * sizeX + x] = h;
      world.waterTop[z * sizeX + x] = wet ? SEA_LEVEL : -1;
    }
  }
  world.chunkVersion.fill(1);
  return world;
}

/** The five painterly biome identities v1.1 uses across worldgen, props, wildlife and look. */
export type Biome = "meadow" | "birch" | "highland" | "cove" | "marsh";

/**
 * Deterministic biome identity at a column. It deliberately uses only low-frequency climate
 * noise and island geography, not the final voxel height, so every system agrees cheaply.
 */
export function biomeAt(x: number, z: number, seed: number, sizeX: number, sizeZ: number): Biome {
  const nx = (x / Math.max(1, sizeX - 1)) * 2 - 1;
  const nz = (z / Math.max(1, sizeZ - 1)) * 2 - 1;
  const coast = Math.pow(nx ** 4 + nz ** 4, 0.25);
  const elevation = fbm2(x * 0.004, z * 0.004, seed + 1200, 2);
  const moisture = fbm2(x * 0.0035, z * 0.0035, seed + 1300, 2);
  const rugged = fbm2(x * 0.005, z * 0.005, seed + 1400, 2);
  const river = Math.min(
    Math.abs(fbm2(x * 0.0055, z * 0.0055, seed + 500, 2)),
    Math.abs(fbm2(x * 0.0065, z * 0.0065, seed + 620, 2) + 0.08) * 1.35,
  );
  if (coast > 0.82 && moisture > -0.25) return "cove";
  if (elevation + rugged * 0.55 > 0.34) return "highland";
  if (moisture > 0.12 && elevation < 0.16 && river < 0.15) return "marsh";
  if (moisture > -0.02 && rugged < 0.18) return "birch";
  return "meadow";
}

/** A coarse seeded noise lattice, bilinearly sampled per column: v2 detail without 512² noise cost. */
function coarseField(
  seed: number,
  freq: number,
  octaves: number,
  step: number,
  sizeX: number,
  sizeZ: number,
) {
  const nx = Math.ceil(sizeX / step) + 1, nz = Math.ceil(sizeZ / step) + 1;
  const v = new Float32Array(nx * nz);
  for (let z = 0; z < nz; z++) {
    for (let x = 0; x < nx; x++) {
      v[z * nx + x] = fbm2(x * step * freq, z * step * freq, seed, octaves);
    }
  }
  return (x: number, z: number) => {
    const gx = Math.min(sizeX - 1, Math.max(0, x)) / step;
    const gz = Math.min(sizeZ - 1, Math.max(0, z)) / step;
    const ix = Math.min(nx - 2, Math.floor(gx)), iz = Math.min(nz - 2, Math.floor(gz));
    const fx = gx - ix, fz = gz - iz, o = iz * nx + ix;
    const a = v[o] + (v[o + 1] - v[o]) * fx;
    const b = v[o + nx] + (v[o + nx + 1] - v[o + nx]) * fx;
    return a + (b - a) * fz;
  };
}

/** Put a block even when it replaces terrain; landmarks are part of generation, not edits. */
function setGenerated(world: World, x: number, y: number, z: number, block: number) {
  if (!world.inBounds(x, y, z)) return;
  world.blocks[world.index(x, y, z)] = block;
  if (y > world.top[z * world.sizeX + x]) world.top[z * world.sizeX + x] = y;
}

function columnSlope(heights: Int16Array, sizeX: number, sizeZ: number, x: number, z: number) {
  const h = heights[z * sizeX + x];
  let out = 0;
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const nx = x + dx, nz = z + dz;
    if (nx >= 0 && nz >= 0 && nx < sizeX && nz < sizeZ) {
      out = Math.max(out, Math.abs(heights[nz * sizeX + nx] - h));
    }
  }
  return out;
}

/** Three tiny natural landmarks: a stone arch, a hilltop cairn, and a weathered fishing pier. */
function placeLandmarks(world: World, heights: Int16Array, seed: number) {
  const { sizeX, sizeZ } = world;
  const cx = sizeX / 2, cz = sizeZ / 2;
  const candidates: [number, number][] = [];
  for (let z = 24; z < sizeZ - 24; z += 8) {
    for (let x = 24; x < sizeX - 24; x += 8) {
      if (Math.hypot(x - cx, z - cz) < 55) continue;
      const h = heights[z * sizeX + x];
      if (h > SEA_LEVEL + 2 && columnSlope(heights, sizeX, sizeZ, x, z) <= 1) {
        candidates.push([x, z]);
      }
    }
  }
  if (!candidates.length) return;
  const pick = (n: number) =>
    candidates[Math.floor(hash2(n, seed, 1771) * candidates.length) % candidates.length];

  // Mossy/weathered stone arch on a high inland shelf.
  const [ax, az] = pick(1);
  const ah = heights[az * sizeX + ax] + 1;
  for (const dx of [-1, 1]) {
    for (let y = 0; y < 4; y++) {
      setGenerated(world, ax + dx, ah + y, az, y === 3 ? Block.Cobble : Block.Stone);
    }
  }
  for (let dx = -1; dx <= 1; dx++) setGenerated(world, ax + dx, ah + 4, az, Block.Cobble);
  setGenerated(world, ax, ah + 3, az, Block.Air);

  // A small cairn overlooking the island.
  const [kx, kz] = pick(2);
  const kh = heights[kz * sizeX + kx] + 1;
  setGenerated(world, kx, kh, kz, Block.Cobble);
  setGenerated(world, kx + 1, kh, kz, Block.Stone);
  setGenerated(world, kx, kh, kz + 1, Block.Stone);
  setGenerated(world, kx, kh + 1, kz, Block.Cobble);
  setGenerated(world, kx, kh + 2, kz, Block.Stone);

  // A five-block plank pier at the first suitable shoreline near a deterministic cove candidate.
  const [px0, pz0] = pick(3);
  let best: [number, number, number, number] | null = null;
  for (let r = 0; r < 48 && !best; r += 4) {
    for (let z = Math.max(4, pz0 - r); z < Math.min(sizeZ - 4, pz0 + r) && !best; z += 2) {
      for (let x = Math.max(4, px0 - r); x < Math.min(sizeX - 4, px0 + r) && !best; x += 2) {
        const h = heights[z * sizeX + x];
        if (h !== SEA_LEVEL && h !== SEA_LEVEL - 1) continue;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          if (heights[(z + dz) * sizeX + x + dx] < SEA_LEVEL - 1) best = [x, z, dx, dz];
        }
      }
    }
  }
  if (best) {
    const [px, pz, dx, dz] = best;
    const py = SEA_LEVEL + 1;
    for (let i = 0; i < 6; i++) {
      const x = px + dx * i, z = pz + dz * i;
      setGenerated(world, x, py, z, Block.Planks);
    }
  }
}

/**
 * The v1.1 512² biome generator. Low-frequency climate fields are coarse and interpolated so
 * world generation scales close to linearly in columns instead of paying full fbm cost per octave.
 */
export function generateWorldV2({ seed, sizeX = 512, sizeZ = 512, sizeY = 64 }: WorldGenOptions) {
  const world = new World(sizeX, sizeY, sizeZ);
  const HSTEP = 8;
  const gnx = Math.ceil((sizeX - 1) / HSTEP) + 1;
  const gnz = Math.ceil((sizeZ - 1) / HSTEP) + 1;
  const rawG = new Float32Array(gnx * gnz);
  const riverG = new Float32Array(gnx * gnz);
  const bedsG = new Float32Array(gnx * gnz);
  const marshesG = new Uint8Array(gnx * gnz);
  const heights = new Int16Array(sizeX * sizeZ);
  const elevation = coarseField(seed + 1200, 0.004, 3, 8, sizeX, sizeZ);
  const swell = coarseField(seed + 77, 0.003, 2, 12, sizeX, sizeZ);
  const rugged = coarseField(seed + 1400, 0.006, 2, 8, sizeX, sizeZ);
  const moisture = coarseField(seed + 1300, 0.004, 2, 10, sizeX, sizeZ);
  const riverA = coarseField(seed + 500, 0.0055, 2, 6, sizeX, sizeZ);
  const riverB = coarseField(seed + 620, 0.0065, 2, 6, sizeX, sizeZ);
  const detail = coarseField(seed + 71, 0.035, 1, 5, sizeX, sizeZ);
  const cx = sizeX / 2, cz = sizeZ / 2;

  // Two calm ponds, deterministic and inland, supplement the river system.
  const ponds = [
    [sizeX * (0.34 + hash2(1, seed, 31) * 0.12), sizeZ * (0.38 + hash2(2, seed, 31) * 0.12)],
    [sizeX * (0.56 + hash2(3, seed, 31) * 0.14), sizeZ * (0.54 + hash2(4, seed, 31) * 0.12)],
  ];

  for (let gz = 0; gz < gnz; gz++) {
    const z = Math.min(sizeZ - 1, gz * HSTEP);
    for (let gx = 0; gx < gnx; gx++) {
      const x = Math.min(sizeX - 1, gx * HSTEP);
      const key = gz * gnx + gx;
      const e = elevation(x, z), m = moisture(x, z), ru = rugged(x, z);
      const d = detail(x, z);
      bedsG[key] = d;
      marshesG[key] = m > 0.24 ? 1 : 0;
      const rolling = e * 6.5 + swell(x, z) * 4.5 + d * 0.8;
      const base = 22 + rolling;
      const ridge = smoothstep(0.34, 0.62, e + ru * 0.55);
      const high = smoothstep(0.08, 0.42, e + ru * 0.55);
      let h = lerp(base, terrace(base * 1.24 + ridge * 10, 4), high * smoothstep(-0.05, 0.3, ru));

      // A broad primary river plus a quieter tributary. Their noise valleys join naturally.
      const ra = Math.abs(riverA(x, z));
      const rb = Math.abs(riverB(x, z) + 0.08);
      const r = Math.min(ra, rb * 1.35);
      riverG[key] = r;
      // Rivers broaden into marshy deltas in humid low ground before narrowing upstream.
      const marshClimate = smoothstep(0.12, 0.42, m) *
        (1 - smoothstep(SEA_LEVEL + 5, SEA_LEVEL + 12, h));
      h = lerp(SEA_LEVEL - 2.4, h, smoothstep(0.012, 0.095 + marshClimate * 0.075, r));

      // Wet lowlands around river mouths and humid low ground: marsh, clay banks and lily ponds.
      const nx = (x / (sizeX - 1)) * 2 - 1, nz = (z / (sizeZ - 1)) * 2 - 1;
      const edge0 = Math.pow(nx ** 4 + nz ** 4, 0.25) + d * 0.06;
      const marsh = marshClimate;
      h = lerp(h, SEA_LEVEL + 0.7 + d * 0.4, marsh * 0.35);

      for (let pi = 0; pi < ponds.length; pi++) {
        const [px, pz] = ponds[pi];
        const d = Math.hypot(x - px, z - pz);
        h = lerp(SEA_LEVEL - 1.2, h, smoothstep(4, 10 + pi * 2, d));
      }

      // The central sanctuary remains flat, sunny and agent-friendly.
      const dc = Math.hypot(x - cx, z - cz);
      h = lerp(h, 22.4 + e * 1.2, (1 - smoothstep(24, 58, dc)) * 0.72);

      // Wobbly island coast; humid coves bite farther inward.
      const cove = smoothstep(-0.05, 0.35, m) * smoothstep(0.62, 0.9, edge0);
      const edge = edge0 + cove * 0.08;
      h = lerp(SEA_LEVEL - 7, h, smoothstep(0.98, 0.78, edge));
      rawG[key] = h;
    }
  }

  // Expand the coarse landform lattice. Terrain frequencies are tens of tiles wide, so this keeps
  // coasts and river valleys continuous while making generation cost roughly independent of area.
  const raw = new Float32Array(sizeX * sizeZ);
  const river = new Float32Array(sizeX * sizeZ);
  const beds = new Float32Array(sizeX * sizeZ);
  const marshes = new Uint8Array(sizeX * sizeZ);
  // A calm central brook bends past the sanctuary and reaches both coasts. It is carved after
  // lattice expansion so even a 3-5 block channel stays continuous at HSTEP 8.
  const brookZ = new Float32Array(sizeX);
  const brookPhase = hash2(9, seed, 97) * Math.PI * 2;
  for (let x = 0; x < sizeX; x++) {
    brookZ[x] = cz - 6 + Math.sin((x - cx) * 0.027 + brookPhase) * 13 +
      Math.sin((x - cx) * 0.009 + brookPhase * 0.7) * 7;
  }

  const gridX = new Int32Array(sizeX);
  const fracX = new Float32Array(sizeX);
  for (let x = 0; x < sizeX; x++) {
    const gx = x / HSTEP;
    gridX[x] = Math.min(gnx - 2, Math.floor(gx));
    fracX[x] = gx - gridX[x];
  }
  for (let z = 0; z < sizeZ; z++) {
    const gz = z / HSTEP;
    const iz = Math.min(gnz - 2, Math.floor(gz));
    const fz = gz - iz;
    for (let x = 0; x < sizeX; x++) {
      const ix = gridX[x];
      const fx = fracX[x];
      const o = iz * gnx + ix;
      const key = z * sizeX + x;
      let a = rawG[o] + (rawG[o + 1] - rawG[o]) * fx;
      let b = rawG[o + gnx] + (rawG[o + gnx + 1] - rawG[o + gnx]) * fx;
      raw[key] = a + (b - a) * fz;
      const brook = Math.abs(z - brookZ[x]);
      if (brook < 6) raw[key] = lerp(raw[key], SEA_LEVEL - 1.7, 1 - smoothstep(1.8, 5.6, brook));
      a = riverG[o] + (riverG[o + 1] - riverG[o]) * fx;
      b = riverG[o + gnx] + (riverG[o + gnx + 1] - riverG[o + gnx]) * fx;
      river[key] = a + (b - a) * fz;
      a = bedsG[o] + (bedsG[o + 1] - bedsG[o]) * fx;
      b = bedsG[o + gnx] + (bedsG[o + gnx + 1] - bedsG[o + gnx]) * fx;
      beds[key] = a + (b - a) * fz;
      marshes[key] = marshesG[o];
    }
  }

  // Gentle shoreline shelving. A summed-area table gives the same 7×7 local average in O(1)
  // per column instead of rescanning the neighbourhood around every riverbank and beach.
  const radius = 3;
  const hstride = sizeX + 1;
  const hsum = new Float64Array((sizeX + 1) * (sizeZ + 1));
  for (let z = 0; z < sizeZ; z++) {
    let run = 0;
    for (let x = 0; x < sizeX; x++) {
      run += raw[z * sizeX + x];
      hsum[(z + 1) * hstride + x + 1] = hsum[z * hstride + x + 1] + run;
    }
  }
  for (let z = 0; z < sizeZ; z++) {
    for (let x = 0; x < sizeX; x++) {
      const h = raw[z * sizeX + x];
      const shore = 1 - smoothstep(1.5, 5, Math.abs(h - SEA_LEVEL));
      let v = h;
      if (shore > 0) {
        const x0 = Math.max(0, x - radius), z0 = Math.max(0, z - radius);
        const x1 = Math.min(sizeX, x + radius + 1), z1 = Math.min(sizeZ, z + radius + 1);
        const sum = hsum[z1 * hstride + x1] - hsum[z0 * hstride + x1] -
          hsum[z1 * hstride + x0] + hsum[z0 * hstride + x0];
        v = lerp(h, sum / ((x1 - x0) * (z1 - z0)), shore);
      }
      heights[z * sizeX + x] = Math.max(4, Math.min(sizeY - 8, Math.round(v)));
    }
  }

  const waterNear1 = new Uint8Array(sizeX * sizeZ);
  const waterNear2 = new Uint8Array(sizeX * sizeZ);
  // Summed-area table of underwater columns, then each shoreline query is O(1).
  const stride = sizeX + 1;
  const integral = new Int32Array((sizeX + 1) * (sizeZ + 1));
  for (let z = 0; z < sizeZ; z++) {
    let run = 0;
    for (let x = 0; x < sizeX; x++) {
      run += heights[z * sizeX + x] < SEA_LEVEL ? 1 : 0;
      integral[(z + 1) * stride + x + 1] = integral[z * stride + x + 1] + run;
    }
  }
  const waterIn = (x0: number, z0: number, x1: number, z1: number) => {
    x0 = Math.max(0, x0), z0 = Math.max(0, z0);
    x1 = Math.min(sizeX, x1), z1 = Math.min(sizeZ, z1);
    return integral[z1 * stride + x1] - integral[z0 * stride + x1] - integral[z1 * stride + x0] +
      integral[z0 * stride + x0];
  };
  for (let z = 0; z < sizeZ; z++) {
    for (let x = 0; x < sizeX; x++) {
      const key = z * sizeX + x;
      if (waterIn(x - 2, z - 2, x + 3, z + 3) > 0) waterNear2[key] = 1;
      if (waterIn(x - 1, z - 1, x + 2, z + 2) > 0) waterNear1[key] = 1;
    }
  }

  // Stone is the bulk of the island. Write it as contiguous x-runs per depth row: column-first
  // strided writes cost several times the actual bytes at 512².
  for (let z = 0; z < sizeZ; z++) {
    const row = heights.subarray(z * sizeX, (z + 1) * sizeX);
    let maxH = 0;
    for (let x = 0; x < sizeX; x++) maxH = Math.max(maxH, row[x]);
    for (let y = 0; y <= maxH - 4; y++) {
      const base = (y * sizeZ + z) * sizeX;
      let x = 0;
      while (x < sizeX) {
        while (x < sizeX && row[x] - 4 < y) x++;
        const start = x;
        while (x < sizeX && row[x] - 4 >= y) x++;
        if (x > start) world.blocks.fill(Block.Stone, base + start, base + x);
      }
    }
  }

  for (let z = 0; z < sizeZ; z++) {
    for (let x = 0; x < sizeX; x++) {
      const key = z * sizeX + x, h = heights[key];
      const wet = h < SEA_LEVEL;
      const beach = !wet && h <= SEA_LEVEL + 1 && waterNear2[key] !== 0;
      const bed = beds[key];
      const marsh = marshes[key] !== 0;
      const surface = wet
        ? marsh || river[key] < 0.018
          ? bed > -0.2 ? Block.Clay : Block.Gravel
          : bed < -0.45
          ? Block.Gravel
          : Block.Sand
        : beach
        ? Block.Sand
        : marsh && waterNear1[key] !== 0
        ? Block.Dirt
        : Block.Grass;
      for (let y = Math.max(0, h - 3); y <= h; y++) {
        const block = y === h ? surface : (surface === Block.Sand ? Block.Sand : Block.Dirt);
        world.blocks[world.index(x, y, z)] = block;
      }
      for (let y = h + 1; y <= SEA_LEVEL; y++) world.blocks[world.index(x, y, z)] = Block.Water;
      world.top[key] = h;
      world.waterTop[key] = wet ? SEA_LEVEL : -1;
    }
  }
  placeLandmarks(world, heights, seed);
  world.chunkVersion.fill(1);
  return world;
}

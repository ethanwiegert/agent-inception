import { Block } from "./blocks.ts";
import { coarseNoiseSampler, fbm2, smoothstep } from "./noise.ts";
import { hash2 } from "./rng.ts";
import { CARDINAL_OFFSETS, SEA_LEVEL, World } from "./world.ts";

export { SEA_LEVEL };

export interface WorldGenOptions {
  seed: number;
  sizeX?: number;
  sizeZ?: number;
  sizeY?: number;
  genVersion?: number;
}

export type Biome = "meadow" | "birch" | "highland" | "cove" | "marsh";

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

const terrace = (height: number, step: number) => {
  const shelf = Math.floor(height / step);
  return (shelf + smoothstep(0.75, 1, height / step - shelf)) * step;
};

export function generateWorld(options: WorldGenOptions) {
  const genVersion = options.genVersion ?? (options.sizeX === 256 && options.sizeZ === 256 ? 1 : 2);
  if (genVersion === 1) return generateWorldV1({ ...options, genVersion });
  return generateWorldV2({ ...options, genVersion });
}

export function generateWorldV1({ seed, sizeX = 256, sizeZ = 256, sizeY = 64 }: WorldGenOptions) {
  const world = new World(sizeX, sizeY, sizeZ);
  const columns = sizeX * sizeZ;
  const raw = new Float32Array(columns);
  const heights = new Int16Array(columns);
  const river = new Float32Array(columns);

  for (let z = 0; z < sizeZ; z++) {
    const dz = (z / (sizeZ - 1)) * 2 - 1;
    const dz4 = dz ** 4;
    const row = z * sizeX;
    for (let x = 0; x < sizeX; x++) {
      const rolling = fbm2(x * 0.011, z * 0.011, seed, 3) * 6;
      const swell = fbm2(x * 0.004, z * 0.004, seed + 77, 2) * 5;
      const base = 22 + rolling + swell;
      const cliffs = smoothstep(0.2, 0.45, fbm2(x * 0.006, z * 0.006, seed + 331, 2));
      let h = lerp(base, terrace(base * 1.3, 4), cliffs);

      const wx = fbm2(x * 0.01, z * 0.01, seed + 900, 2) * 18;
      const wz = fbm2(x * 0.01, z * 0.01, seed + 901, 2) * 18;
      const r = Math.abs(fbm2((x + wx) * 0.006, (z + wz) * 0.006, seed + 500, 2));
      river[row + x] = r;
      h = lerp(SEA_LEVEL - 2.4, h, smoothstep(0.012, 0.1, r));

      const dx = (x / (sizeX - 1)) * 2 - 1;
      const edge = Math.pow(dx ** 4 + dz4, 0.25) + fbm2(x * 0.02, z * 0.02, seed + 77, 2) * 0.08;
      raw[row + x] = lerp(SEA_LEVEL - 7, h, smoothstep(0.98, 0.78, edge));
    }
  }

  const shoreRadius = 3;
  for (let z = 0; z < sizeZ; z++) {
    const row = z * sizeX;
    for (let x = 0; x < sizeX; x++) {
      const h = raw[row + x];
      const shore = 1 - smoothstep(1.5, 5, Math.abs(h - SEA_LEVEL));
      let smoothed = h;
      if (shore > 0) {
        let sum = 0;
        let count = 0;
        for (let dz = -shoreRadius; dz <= shoreRadius; dz++) {
          const nz = Math.min(sizeZ - 1, Math.max(0, z + dz));
          const nRow = nz * sizeX;
          for (let dx = -shoreRadius; dx <= shoreRadius; dx++) {
            const nx = Math.min(sizeX - 1, Math.max(0, x + dx));
            sum += raw[nRow + nx];
            count++;
          }
        }
        smoothed = lerp(h, sum / count, shore);
      }
      heights[row + x] = Math.max(4, Math.min(sizeY - 8, Math.round(smoothed)));
    }
  }

  const nearSea = (x: number, z: number, radius: number) => {
    for (let dz = -radius; dz <= radius; dz++) {
      const nz = z + dz;
      if (nz < 0 || nz >= sizeZ) continue;
      const nRow = nz * sizeX;
      for (let dx = -radius; dx <= radius; dx++) {
        const nx = x + dx;
        if (nx >= 0 && nx < sizeX && heights[nRow + nx] < SEA_LEVEL) return true;
      }
    }
    return false;
  };

  const blocks = world.blocks;
  const plane = sizeX * sizeZ;
  for (let z = 0; z < sizeZ; z++) {
    const row = z * sizeX;
    for (let x = 0; x < sizeX; x++) {
      const col = row + x;
      const h = heights[col];
      const wet = h < SEA_LEVEL;
      const beach = !wet && h <= SEA_LEVEL + 1 && nearSea(x, z, 2);
      const bed = fbm2(x * 0.08, z * 0.08, seed + 41, 2);
      const surface = wet
        ? river[col] < 0.02 && bed > 0.35 ? Block.Clay : bed < -0.45 ? Block.Gravel : Block.Sand
        : beach
        ? Block.Sand
        : Block.Grass;
      const subSurface = surface === Block.Sand ? Block.Sand : Block.Dirt;
      const stoneTop = h - 4;
      for (let y = 0; y <= stoneTop; y++) blocks[y * plane + col] = Block.Stone;
      for (let y = Math.max(0, h - 3); y < h; y++) blocks[y * plane + col] = subSurface;
      blocks[h * plane + col] = surface;
      for (let y = h + 1; y <= SEA_LEVEL; y++) blocks[y * plane + col] = Block.Water;
      world.top[col] = h;
      world.waterTop[col] = wet ? SEA_LEVEL : -1;
    }
  }
  world.chunkVersion.fill(1);
  return world;
}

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

function setGeneratedBlock(world: World, x: number, y: number, z: number, block: number) {
  if (!world.inBounds(x, y, z)) return;
  world.blocks[world.index(x, y, z)] = block;
  const col = z * world.sizeX + x;
  if (y > world.top[col]) world.top[col] = y;
}

function columnSlope(heights: Int16Array, sizeX: number, sizeZ: number, x: number, z: number) {
  const h = heights[z * sizeX + x];
  let maxDiff = 0;
  for (const [dx, dz] of CARDINAL_OFFSETS) {
    const nx = x + dx;
    const nz = z + dz;
    if (nx >= 0 && nz >= 0 && nx < sizeX && nz < sizeZ) {
      const diff = Math.abs(heights[nz * sizeX + nx] - h);
      if (diff > maxDiff) maxDiff = diff;
    }
  }
  return maxDiff;
}

function placeLandmarks(world: World, heights: Int16Array, seed: number) {
  const { sizeX, sizeZ } = world;
  const cx = sizeX / 2;
  const cz = sizeZ / 2;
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
  const pickCandidate = (index: number) =>
    candidates[Math.floor(hash2(index, seed, 1771) * candidates.length) % candidates.length];

  const [archX, archZ] = pickCandidate(1);
  const archY = heights[archZ * sizeX + archX] + 1;
  for (const dx of [-1, 1]) {
    for (let y = 0; y < 4; y++) {
      setGeneratedBlock(world, archX + dx, archY + y, archZ, y === 3 ? Block.Cobble : Block.Stone);
    }
  }
  for (let dx = -1; dx <= 1; dx++) {
    setGeneratedBlock(world, archX + dx, archY + 4, archZ, Block.Cobble);
  }
  setGeneratedBlock(world, archX, archY + 3, archZ, Block.Air);

  const [cairnX, cairnZ] = pickCandidate(2);
  const cairnY = heights[cairnZ * sizeX + cairnX] + 1;
  setGeneratedBlock(world, cairnX, cairnY, cairnZ, Block.Cobble);
  setGeneratedBlock(world, cairnX + 1, cairnY, cairnZ, Block.Stone);
  setGeneratedBlock(world, cairnX, cairnY, cairnZ + 1, Block.Stone);
  setGeneratedBlock(world, cairnX, cairnY + 1, cairnZ, Block.Cobble);
  setGeneratedBlock(world, cairnX, cairnY + 2, cairnZ, Block.Stone);

  const [pierSeedX, pierSeedZ] = pickCandidate(3);
  let bestPier: [number, number, number, number] | null = null;
  for (let radius = 0; radius < 48 && !bestPier; radius += 4) {
    for (
      let z = Math.max(4, pierSeedZ - radius);
      z < Math.min(sizeZ - 4, pierSeedZ + radius) && !bestPier;
      z += 2
    ) {
      for (
        let x = Math.max(4, pierSeedX - radius);
        x < Math.min(sizeX - 4, pierSeedX + radius) && !bestPier;
        x += 2
      ) {
        const h = heights[z * sizeX + x];
        if (h !== SEA_LEVEL && h !== SEA_LEVEL - 1) continue;
        for (const [dx, dz] of CARDINAL_OFFSETS) {
          if (heights[(z + dz) * sizeX + x + dx] < SEA_LEVEL - 1) bestPier = [x, z, dx, dz];
        }
      }
    }
  }
  if (bestPier) {
    const [px, pz, dx, dz] = bestPier;
    const py = SEA_LEVEL + 1;
    for (let i = 0; i < 6; i++) {
      setGeneratedBlock(world, px + dx * i, py, pz + dz * i, Block.Planks);
    }
  }
}

export function generateWorldV2({ seed, sizeX = 512, sizeZ = 512, sizeY = 64 }: WorldGenOptions) {
  const world = new World(sizeX, sizeY, sizeZ);
  const latticeStep = 8;
  const gnx = Math.ceil((sizeX - 1) / latticeStep) + 1;
  const gnz = Math.ceil((sizeZ - 1) / latticeStep) + 1;
  const rawG = new Float32Array(gnx * gnz);
  const riverG = new Float32Array(gnx * gnz);
  const bedsG = new Float32Array(gnx * gnz);
  const marshesG = new Uint8Array(gnx * gnz);
  const columns = sizeX * sizeZ;
  const heights = new Int16Array(columns);

  const elevation = coarseNoiseSampler(seed + 1200, 0.004, 3, 8, sizeX, sizeZ);
  const swell = coarseNoiseSampler(seed + 77, 0.003, 2, 12, sizeX, sizeZ);
  const rugged = coarseNoiseSampler(seed + 1400, 0.006, 2, 8, sizeX, sizeZ);
  const moisture = coarseNoiseSampler(seed + 1300, 0.004, 2, 10, sizeX, sizeZ);
  const riverA = coarseNoiseSampler(seed + 500, 0.0055, 2, 6, sizeX, sizeZ);
  const riverB = coarseNoiseSampler(seed + 620, 0.0065, 2, 6, sizeX, sizeZ);
  const detail = coarseNoiseSampler(seed + 71, 0.035, 1, 5, sizeX, sizeZ);
  const cx = sizeX / 2;
  const cz = sizeZ / 2;

  const pond0X = sizeX * (0.34 + hash2(1, seed, 31) * 0.12);
  const pond0Z = sizeZ * (0.38 + hash2(2, seed, 31) * 0.12);
  const pond1X = sizeX * (0.56 + hash2(3, seed, 31) * 0.14);
  const pond1Z = sizeZ * (0.54 + hash2(4, seed, 31) * 0.12);

  for (let gz = 0; gz < gnz; gz++) {
    const z = Math.min(sizeZ - 1, gz * latticeStep);
    const nz = (z / (sizeZ - 1)) * 2 - 1;
    const nz4 = nz ** 4;
    for (let gx = 0; gx < gnx; gx++) {
      const x = Math.min(sizeX - 1, gx * latticeStep);
      const key = gz * gnx + gx;
      const e = elevation(x, z);
      const m = moisture(x, z);
      const ru = rugged(x, z);
      const d = detail(x, z);
      bedsG[key] = d;
      marshesG[key] = m > 0.24 ? 1 : 0;

      const base = 22 + e * 6.5 + swell(x, z) * 4.5 + d * 0.8;
      const ridge = smoothstep(0.34, 0.62, e + ru * 0.55);
      const high = smoothstep(0.08, 0.42, e + ru * 0.55);
      let h = lerp(base, terrace(base * 1.24 + ridge * 10, 4), high * smoothstep(-0.05, 0.3, ru));

      const r = Math.min(Math.abs(riverA(x, z)), Math.abs(riverB(x, z) + 0.08) * 1.35);
      riverG[key] = r;
      const marshClimate = smoothstep(0.12, 0.42, m) *
        (1 - smoothstep(SEA_LEVEL + 5, SEA_LEVEL + 12, h));
      h = lerp(SEA_LEVEL - 2.4, h, smoothstep(0.012, 0.095 + marshClimate * 0.075, r));

      const nx = (x / (sizeX - 1)) * 2 - 1;
      const edge0 = Math.pow(nx ** 4 + nz4, 0.25) + d * 0.06;
      h = lerp(h, SEA_LEVEL + 0.7 + d * 0.4, marshClimate * 0.35);

      h = lerp(SEA_LEVEL - 1.2, h, smoothstep(4, 10, Math.hypot(x - pond0X, z - pond0Z)));
      h = lerp(SEA_LEVEL - 1.2, h, smoothstep(4, 12, Math.hypot(x - pond1X, z - pond1Z)));

      const distCenter = Math.hypot(x - cx, z - cz);
      h = lerp(h, 22.4 + e * 1.2, (1 - smoothstep(24, 58, distCenter)) * 0.72);

      const cove = smoothstep(-0.05, 0.35, m) * smoothstep(0.62, 0.9, edge0);
      rawG[key] = lerp(SEA_LEVEL - 7, h, smoothstep(0.98, 0.78, edge0 + cove * 0.08));
    }
  }

  const raw = new Float32Array(columns);
  const river = new Float32Array(columns);
  const beds = new Float32Array(columns);
  const marshes = new Uint8Array(columns);
  const brookZ = new Float32Array(sizeX);
  const brookPhase = hash2(9, seed, 97) * Math.PI * 2;
  for (let x = 0; x < sizeX; x++) {
    brookZ[x] = cz - 6 +
      Math.sin((x - cx) * 0.027 + brookPhase) * 13 +
      Math.sin((x - cx) * 0.009 + brookPhase * 0.7) * 7;
  }

  const gridX = new Int32Array(sizeX);
  const fracX = new Float32Array(sizeX);
  const invStep = 1 / latticeStep;
  const maxGx = gnx - 2;
  const maxGz = gnz - 2;
  for (let x = 0; x < sizeX; x++) {
    const gx = x * invStep;
    const ix = Math.floor(gx);
    gridX[x] = ix > maxGx ? maxGx : ix;
    fracX[x] = gx - gridX[x];
  }

  const stride = sizeX + 1;
  const hsum = new Float64Array(stride * (sizeZ + 1));
  for (let z = 0; z < sizeZ; z++) {
    const gz = z * invStep;
    let iz = Math.floor(gz);
    if (iz > maxGz) iz = maxGz;
    const fz = gz - iz;
    const gRow = iz * gnx;
    const outRow = z * sizeX;
    const prevSumRow = z * stride;
    const curSumRow = (z + 1) * stride;
    let run = 0;
    for (let x = 0; x < sizeX; x++) {
      const ix = gridX[x];
      const fx = fracX[x];
      const o = gRow + ix;
      const o1 = o + gnx;
      const key = outRow + x;

      const rawA = rawG[o] + (rawG[o + 1] - rawG[o]) * fx;
      const rawB = rawG[o1] + (rawG[o1 + 1] - rawG[o1]) * fx;
      let val = rawA + (rawB - rawA) * fz;
      const brookDist = Math.abs(z - brookZ[x]);
      if (brookDist < 6) {
        val = lerp(val, SEA_LEVEL - 1.7, 1 - smoothstep(1.8, 5.6, brookDist));
      }
      raw[key] = val;
      run += raw[key];
      hsum[curSumRow + x + 1] = hsum[prevSumRow + x + 1] + run;

      const rivA = riverG[o] + (riverG[o + 1] - riverG[o]) * fx;
      const rivB = riverG[o1] + (riverG[o1 + 1] - riverG[o1]) * fx;
      river[key] = rivA + (rivB - rivA) * fz;

      const bedA = bedsG[o] + (bedsG[o + 1] - bedsG[o]) * fx;
      const bedB = bedsG[o1] + (bedsG[o1 + 1] - bedsG[o1]) * fx;
      beds[key] = bedA + (bedB - bedA) * fz;

      marshes[key] = marshesG[o];
    }
  }

  const shoreRadius = 3;
  const maxHeight = sizeY - 8;
  const integral = new Int32Array(stride * (sizeZ + 1));
  for (let z = 0; z < sizeZ; z++) {
    const row = z * sizeX;
    const z0 = z > shoreRadius ? z - shoreRadius : 0;
    const z1 = z + shoreRadius + 1 < sizeZ ? z + shoreRadius + 1 : sizeZ;
    const z0Row = z0 * stride;
    const z1Row = z1 * stride;
    const prevIntRow = z * stride;
    const curIntRow = (z + 1) * stride;
    let wetRun = 0;
    for (let x = 0; x < sizeX; x++) {
      const h = raw[row + x];
      const delta = Math.abs(h - SEA_LEVEL);
      let smoothed = h;
      if (delta < 5) {
        const shore = 1 - smoothstep(1.5, 5, delta);
        const x0 = x > shoreRadius ? x - shoreRadius : 0;
        const x1 = x + shoreRadius + 1 < sizeX ? x + shoreRadius + 1 : sizeX;
        const sum = hsum[z1Row + x1] - hsum[z0Row + x1] - hsum[z1Row + x0] + hsum[z0Row + x0];
        smoothed = h + (sum / ((x1 - x0) * (z1 - z0)) - h) * shore;
      }
      let rounded = Math.round(smoothed);
      if (rounded < 4) rounded = 4;
      else if (rounded > maxHeight) rounded = maxHeight;
      heights[row + x] = rounded;
      if (rounded < SEA_LEVEL) wetRun++;
      integral[curIntRow + x + 1] = integral[prevIntRow + x + 1] + wetRun;
    }
  }

  const blocks = world.blocks;
  const plane = columns;
  const surface = new Uint8Array(columns);
  const rowMaxH = new Int16Array(sizeZ);
  let globalMinH = sizeY;
  let globalMaxH = 0;

  for (let z = 0; z < sizeZ; z++) {
    const row = z * sizeX;
    const z1a = z > 1 ? z - 1 : 0;
    const z1b = z + 2 < sizeZ ? z + 2 : sizeZ;
    const z2a = z > 2 ? z - 2 : 0;
    const z2b = z + 3 < sizeZ ? z + 3 : sizeZ;
    const r1a = z1a * stride;
    const r1b = z1b * stride;
    const r2a = z2a * stride;
    const r2b = z2b * stride;
    let maxH = 0;
    for (let x = 0; x < sizeX; x++) {
      const col = row + x;
      const h = heights[col];
      if (h < globalMinH) globalMinH = h;
      if (h > maxH) maxH = h;
      const wet = h < SEA_LEVEL;
      if (wet) {
        const bed = beds[col];
        surface[col] = marshes[col] !== 0 || river[col] < 0.018
          ? bed > -0.2 ? Block.Clay : Block.Gravel
          : bed < -0.45
          ? Block.Gravel
          : Block.Sand;
        world.waterTop[col] = SEA_LEVEL;
      } else {
        let beach = false;
        if (h <= SEA_LEVEL + 1) {
          const x2a = x > 2 ? x - 2 : 0;
          const x2b = x + 3 < sizeX ? x + 3 : sizeX;
          beach = integral[r2b + x2b] - integral[r2a + x2b] - integral[r2b + x2a] +
              integral[r2a + x2a] > 0;
        }
        if (beach) {
          surface[col] = Block.Sand;
        } else if (marshes[col] !== 0) {
          const x1a = x > 1 ? x - 1 : 0;
          const x1b = x + 2 < sizeX ? x + 2 : sizeX;
          const near1 = integral[r1b + x1b] - integral[r1a + x1b] - integral[r1b + x1a] +
              integral[r1a + x1a] > 0;
          surface[col] = near1 ? Block.Dirt : Block.Grass;
        } else {
          surface[col] = Block.Grass;
        }
        world.waterTop[col] = -1;
      }
      world.top[col] = h;
    }
    rowMaxH[z] = maxH;
    if (maxH > globalMaxH) globalMaxH = maxH;
  }

  const solidStoneLayers = Math.max(0, globalMinH - 3);
  if (solidStoneLayers > 0) blocks.fill(Block.Stone, 0, solidStoneLayers * plane);

  const seaCap = Math.min(SEA_LEVEL, Math.max(globalMaxH, SEA_LEVEL));
  for (let y = solidStoneLayers; y <= seaCap; y++) {
    const yBase = y * plane;
    for (let col = 0; col < columns; col++) {
      const h = heights[col];
      if (y <= h - 4) blocks[yBase + col] = Block.Stone;
      else if (y < h) blocks[yBase + col] = surface[col] === Block.Sand ? Block.Sand : Block.Dirt;
      else if (y === h) blocks[yBase + col] = surface[col];
      else blocks[yBase + col] = Block.Water;
    }
  }
  for (let y = seaCap + 1; y <= globalMaxH; y++) {
    const yBase = y * plane;
    for (let z = 0; z < sizeZ; z++) {
      if (rowMaxH[z] < y) continue;
      const row = z * sizeX;
      const yRow = yBase + row;
      for (let x = 0; x < sizeX; x++) {
        const col = row + x;
        const h = heights[col];
        if (y > h) continue;
        blocks[yRow + x] = y <= h - 4
          ? Block.Stone
          : y < h
          ? (surface[col] === Block.Sand ? Block.Sand : Block.Dirt)
          : surface[col];
      }
    }
  }

  placeLandmarks(world, heights, seed);
  world.chunkVersion.fill(1);
  return world;
}

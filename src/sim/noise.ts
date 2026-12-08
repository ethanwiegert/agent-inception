import { hash2 } from "./rng.ts";

const GRADIENT_CACHE_BITS = 14;
const GRADIENT_CACHE_SIZE = 1 << GRADIENT_CACHE_BITS;
const GRADIENT_CACHE_SHIFT = 32 - GRADIENT_CACHE_BITS;
const cacheX = new Int32Array(GRADIENT_CACHE_SIZE);
const cacheZ = new Int32Array(GRADIENT_CACHE_SIZE);
const cacheSeed = new Int32Array(GRADIENT_CACHE_SIZE);
const cacheUsed = new Uint8Array(GRADIENT_CACHE_SIZE);
const cacheGx = new Float64Array(GRADIENT_CACHE_SIZE);
const cacheGz = new Float64Array(GRADIENT_CACHE_SIZE);

function grad(ix: number, iz: number, seed: number, dx: number, dz: number): number {
  const slot = (Math.imul(ix, 0x9e3779b1) ^ Math.imul(iz, 0x85ebca77) ^
    Math.imul(seed, 0xc2b2ae35)) >>> GRADIENT_CACHE_SHIFT;
  if (
    !cacheUsed[slot] || cacheX[slot] !== ix || cacheZ[slot] !== iz || cacheSeed[slot] !== seed
  ) {
    const angle = hash2(ix, iz, seed) * Math.PI * 2;
    cacheGx[slot] = Math.cos(angle);
    cacheGz[slot] = Math.sin(angle);
    cacheX[slot] = ix;
    cacheZ[slot] = iz;
    cacheSeed[slot] = seed;
    cacheUsed[slot] = 1;
  }
  return cacheGx[slot] * dx + cacheGz[slot] * dz;
}

export function perlin2(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const n00 = grad(ix, iz, seed, fx, fz);
  const n10 = grad(ix + 1, iz, seed, fx - 1, fz);
  const n01 = grad(ix, iz + 1, seed, fx, fz - 1);
  const n11 = grad(ix + 1, iz + 1, seed, fx - 1, fz - 1);
  const a = n00 + u * (n10 - n00);
  const b = n01 + u * (n11 - n01);
  return a + v * (b - a);
}

export function fbm2(x: number, z: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 1;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += perlin2(x * freq, z * freq, seed + i * 1013) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return (sum / norm) * 1.4;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function fillFbmGrid(
  out: Float32Array,
  nx: number,
  nz: number,
  step: number,
  freq: number,
  seed: number,
  octaves: number,
) {
  const total = nx * nz;
  const sum = new Float64Array(total);
  const colIx = new Int32Array(nx);
  const colFx = new Float64Array(nx);
  const colU = new Float64Array(nx);

  let amp = 1;
  let octFreq = 1;
  let norm = 0;

  for (let o = 0; o < octaves; o++) {
    const oSeed = seed + o * 1013;
    let maxIx = 0;
    for (let x = 0; x < nx; x++) {
      const vx = x * step * freq * octFreq;
      const ix = Math.floor(vx);
      const fx = vx - ix;
      colIx[x] = ix;
      colFx[x] = fx;
      colU[x] = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
      if (ix > maxIx) maxIx = ix;
    }
    const maxIz = Math.floor((nz - 1) * step * freq * octFreq);
    const gw = maxIx + 2;
    const gh = maxIz + 2;
    const gx = new Float64Array(gw * gh);
    const gz = new Float64Array(gw * gh);
    for (let iz = 0; iz < gh; iz++) {
      const row = iz * gw;
      for (let ix = 0; ix < gw; ix++) {
        const angle = hash2(ix, iz, oSeed) * Math.PI * 2;
        gx[row + ix] = Math.cos(angle);
        gz[row + ix] = Math.sin(angle);
      }
    }
    for (let z = 0; z < nz; z++) {
      const vz = z * step * freq * octFreq;
      const iz = Math.floor(vz);
      const fz = vz - iz;
      const fz1 = fz - 1;
      const v = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
      const gRow0 = iz * gw;
      const gRow1 = gRow0 + gw;
      const outRow = z * nx;
      for (let x = 0; x < nx; x++) {
        const ix = colIx[x];
        const fx = colFx[x];
        const fx1 = fx - 1;
        const u = colU[x];
        const i0 = gRow0 + ix;
        const i1 = gRow1 + ix;
        const n00 = gx[i0] * fx + gz[i0] * fz;
        const n10 = gx[i0 + 1] * fx1 + gz[i0 + 1] * fz;
        const n01 = gx[i1] * fx + gz[i1] * fz1;
        const n11 = gx[i1 + 1] * fx1 + gz[i1 + 1] * fz1;
        const a = n00 + u * (n10 - n00);
        const b = n01 + u * (n11 - n01);
        sum[outRow + x] += (a + v * (b - a)) * amp;
      }
    }
    norm += amp;
    amp *= 0.5;
    octFreq *= 2;
  }

  for (let i = 0; i < total; i++) {
    out[i] = (sum[i] / norm) * 1.4;
  }
}

export function coarseNoiseSampler(
  seed: number,
  freq: number,
  octaves: number,
  step: number,
  sizeX: number,
  sizeZ: number,
): (x: number, z: number) => number {
  const nx = Math.ceil(sizeX / step) + 1;
  const nz = Math.ceil(sizeZ / step) + 1;
  const grid = new Float32Array(nx * nz);
  fillFbmGrid(grid, nx, nz, step, freq, seed, octaves);
  const maxX = sizeX - 1;
  const maxZ = sizeZ - 1;
  const maxIx = nx - 2;
  const maxIz = nz - 2;
  const invStep = 1 / step;
  return (x: number, z: number) => {
    const gx = (x < 0 ? 0 : x > maxX ? maxX : x) * invStep;
    const gz = (z < 0 ? 0 : z > maxZ ? maxZ : z) * invStep;
    let ix = Math.floor(gx);
    let iz = Math.floor(gz);
    if (ix > maxIx) ix = maxIx;
    if (iz > maxIz) iz = maxIz;
    const fx = gx - ix;
    const fz = gz - iz;
    const o = iz * nx + ix;
    const a = grid[o] + (grid[o + 1] - grid[o]) * fx;
    const b = grid[o + nx] + (grid[o + nx + 1] - grid[o + nx]) * fx;
    return a + (b - a) * fz;
  };
}

import { hash2 } from "./rng.ts";

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

const GRADIENT_CACHE_BITS = 12;
const GRADIENT_CACHE_SIZE = 1 << GRADIENT_CACHE_BITS;
const cacheX = new Int32Array(GRADIENT_CACHE_SIZE);
const cacheZ = new Int32Array(GRADIENT_CACHE_SIZE);
const cacheSeed = new Int32Array(GRADIENT_CACHE_SIZE);
const cacheUsed = new Uint8Array(GRADIENT_CACHE_SIZE);
const cacheGx = new Float64Array(GRADIENT_CACHE_SIZE);
const cacheGz = new Float64Array(GRADIENT_CACHE_SIZE);

function grad(ix: number, iz: number, seed: number, dx: number, dz: number): number {
  const slot = (Math.imul(ix, 0x9e3779b1) ^ Math.imul(iz, 0x85ebca77) ^
    Math.imul(seed, 0xc2b2ae35)) >>> (32 - GRADIENT_CACHE_BITS);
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
  const u = fade(fx);
  const v = fade(fz);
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
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function coarseNoiseField(
  sizeX: number,
  sizeZ: number,
  step: number,
  scale: number,
  seed: number,
  octaves: number,
): Float32Array {
  const gx = Math.ceil(sizeX / step) + 2;
  const gz = Math.ceil(sizeZ / step) + 2;
  const grid = new Float32Array(gx * gz);
  for (let j = 0; j < gz; j++) {
    const wz = j * step;
    for (let i = 0; i < gx; i++) {
      grid[j * gx + i] = fbm2(i * step * scale, wz * scale, seed, octaves);
    }
  }
  const out = new Float32Array(sizeX * sizeZ);
  const invStep = 1 / step;
  for (let z = 0; z < sizeZ; z++) {
    const j = Math.floor(z * invStep);
    const tz = z * invStep - j;
    const row0 = j * gx;
    const row1 = (j + 1) * gx;
    const outRow = z * sizeX;
    for (let x = 0; x < sizeX; x++) {
      const i = Math.floor(x * invStep);
      const tx = x * invStep - i;
      const a = grid[row0 + i] + (grid[row0 + i + 1] - grid[row0 + i]) * tx;
      const b = grid[row1 + i] + (grid[row1 + i + 1] - grid[row1 + i]) * tx;
      out[outRow + x] = a + (b - a) * tz;
    }
  }
  return out;
}

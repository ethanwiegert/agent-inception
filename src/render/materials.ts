import { Pattern } from "../sim/blocks.ts";
import { hash2, Rng } from "../sim/rng.ts";
import { clamp01, mix } from "./gpu_util.ts";

export const MaterialPattern = { ...Pattern, woven: Pattern.fleece + 1 } as const;

const TILE_SIZE = 128;
const TAU = Math.PI * 2;

let cachedMipChain: Map<number, Uint8Array<ArrayBuffer>[]> | null = null;

function periodicGrain(u: number, v: number, repeatX: number, repeatY: number): number {
  const x = u * repeatX;
  const y = v * repeatY;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sample = (dx: number, dy: number) => hash2((ix + dx) % repeatX, (iy + dy) % repeatY, 591);
  const tx = fx * fx * (3 - 2 * fx);
  const ty = fy * fy * (3 - 2 * fy);
  return mix(mix(sample(0, 0), sample(1, 0), tx), mix(sample(0, 1), sample(1, 1), tx), ty);
}

function stampBotanicalStrokes(tile: Uint8Array, grass: boolean) {
  const rng = new Rng(grass ? 771 : 38);
  const strokeCount = grass ? 210 : 340;
  const bladesPerCluster = grass ? 3 : 1;
  for (let i = 0; i < strokeCount; i++) {
    const originX = rng.range(0, TILE_SIZE);
    const originY = rng.range(0, TILE_SIZE);
    const fanAngle = rng.range(-1.3, 1.3);
    for (let blade = 0; blade < bladesPerCluster; blade++) {
      const angle = fanAngle + (blade - 1) * 0.48;
      const length = grass ? rng.range(5, 12) : rng.range(6, 16);
      const width = grass ? rng.range(0.65, 1.35) : length * rng.range(0.15, 0.28);
      const tone = rng.range(85, 180);
      const sinA = Math.sin(angle);
      const cosA = Math.cos(angle);
      const radius = Math.ceil(length + width + 1);
      for (let iy = Math.floor(originY) - radius; iy <= originY + radius; iy++) {
        for (let ix = Math.floor(originX) - radius; ix <= originX + radius; ix++) {
          const dx = ix + 0.5 - originX;
          const dy = iy + 0.5 - originY;
          const along = (dx * sinA + dy * cosA) / length;
          if (along <= 0 || along >= 1) continue;
          const across = dx * cosA - dy * sinA - along * along * width * 0.65;
          const profile = grass ? 1 - along : 4 * along * (1 - along);
          const edge = width * profile - Math.abs(across);
          if (edge <= -0.5) continue;
          const height = tone + along * 36 + (across > 0 ? 18 : -12) +
            22 * clamp01(1 - Math.abs(across));
          const index = (iy & (TILE_SIZE - 1)) * TILE_SIZE + (ix & (TILE_SIZE - 1));
          tile[index] = mix(tile[index], height, clamp01(edge + 0.5));
        }
      }
    }
  }
}

function bakePatternTile(pattern: number): Uint8Array<ArrayBuffer> {
  const tile = new Uint8Array(TILE_SIZE * TILE_SIZE);
  for (let y = 0; y < TILE_SIZE; y++) {
    for (let x = 0; x < TILE_SIZE; x++) {
      const u = x / TILE_SIZE;
      const v = y / TILE_SIZE;
      const wash = periodicGrain(u, v, 6, 6);
      const chips = periodicGrain(u, v, 29, 29);
      let height: number;
      switch (pattern) {
        case Pattern.grass:
        case Pattern.leaves:
          height = 0.27 + 0.3 * wash + 0.1 * chips;
          break;
        case Pattern.log:
        case Pattern.planks:
        case Pattern.thatch: {
          const along = pattern === Pattern.planks ? v : u;
          const warp = wash * (pattern === Pattern.thatch ? 0.2 : 1.1);
          const fibers = Math.cos(TAU * (along * 18 + warp));
          height = 0.34 + 0.29 * wash + 0.22 * fibers - 0.16 * Math.max(0, fibers) ** 6 +
            0.12 * chips;
          break;
        }
        case MaterialPattern.woven: {
          const warp = Math.cos(TAU * u * 34);
          const weft = Math.cos(TAU * v * 34);
          const over = (Math.floor(u * 34 + 0.5) + Math.floor(v * 34 + 0.5)) % 2 === 0;
          height = 0.46 + 0.1 * wash + 0.09 * (over ? warp : weft) + 0.04 * Math.max(warp, weft);
          break;
        }
        case Pattern.fleece: {
          const curl = periodicGrain(u + wash * 0.07, v + chips * 0.012, 19, 19);
          height = 0.33 + 0.31 * wash + 0.26 * Math.sin(curl * TAU);
          break;
        }
        case Pattern.stone:
        case Pattern.cobble:
        case Pattern.bricks: {
          const seam = clamp01(1 - Math.abs(wash + chips * 0.16 - 0.57) * 25);
          height = 0.32 + 0.3 * wash + 0.18 * chips - 0.22 * seam;
          break;
        }
        case Pattern.sand:
        case Pattern.dirt:
        case Pattern.farmland:
          height = 0.34 + 0.22 * wash + 0.2 * chips - 0.18 * clamp01((chips - 0.65) * 5);
          break;
        default:
          height = 0.4 + 0.12 * wash + 0.08 * chips;
      }
      tile[y * TILE_SIZE + x] = 255 * clamp01(height);
    }
  }
  if (pattern === Pattern.grass || pattern === Pattern.leaves) {
    stampBotanicalStrokes(tile, pattern === Pattern.grass);
  }
  return tile;
}

function buildMipChain(layer: number): Uint8Array<ArrayBuffer>[] {
  const mips: Uint8Array<ArrayBuffer>[] = [];
  let pixels = bakePatternTile(layer);
  for (let size = TILE_SIZE; size >= 1; size >>= 1) {
    mips.push(pixels);
    if (size === 1) break;
    const half = size >> 1;
    const next = new Uint8Array(half * half);
    for (let i = 0; i < next.length; i++) {
      const p = Math.floor(i / half) * size * 2 + (i % half) * 2;
      next[i] = (pixels[p] + pixels[p + 1] + pixels[p + size] + pixels[p + size + 1] + 2) >> 2;
    }
    pixels = next;
  }
  return mips;
}

function materialMipChains(): Map<number, Uint8Array<ArrayBuffer>[]> {
  if (!cachedMipChain) {
    cachedMipChain = new Map();
    for (const layer of Object.values(MaterialPattern)) {
      cachedMipChain.set(layer, buildMipChain(layer));
    }
  }
  return cachedMipChain;
}

/** Bakes the CPU grain tiles ahead of time, e.g. while the GPU adapter is still being acquired. */
export function bakeMaterialTiles() {
  materialMipChains();
}

export function createMaterialTexture(device: GPUDevice): GPUTexture {
  const layers = Object.values(MaterialPattern);
  const texture = device.createTexture({
    label: "material grain",
    size: [TILE_SIZE, TILE_SIZE, layers.length],
    mipLevelCount: 1 + Math.log2(TILE_SIZE),
    format: "r8unorm",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  const chains = materialMipChains();
  for (const layer of layers) {
    const mips = chains.get(layer)!;
    for (let mipLevel = 0, size = TILE_SIZE; mipLevel < mips.length; mipLevel++, size >>= 1) {
      device.queue.writeTexture(
        { texture, mipLevel, origin: [0, 0, layer] },
        mips[mipLevel],
        { bytesPerRow: size },
        [size, size],
      );
    }
  }
  return texture;
}

export const materialWgsl = `
@group(0) @binding(7) var grainTiles: texture_2d_array<f32>;
@group(0) @binding(8) var grainSampler: sampler;

fn reliefNormal(n: vec3f, world: vec3f, height: f32) -> vec3f {
  let dx = dpdx(world);
  let dy = dpdy(world);
  let tx = cross(dy, n);
  let ty = cross(n, dx);
  let det = dot(dx, tx);
  let g = (tx * dpdx(height) + ty * dpdy(height)) * sign(det) / max(abs(det), 1e-7);
  return normalize(n - g / max(1.0, length(g) * 1.6));
}
`;

import type { World } from "./world.ts";

const FLOW_SCALE = 90;
const MAX_FLOW_SPEED = 1.4;
const COAST_MARGIN = 4;
const STILL_WATER_SPEED = 0.035;

export class WaterFlow {
  readonly data: Int8Array;

  constructor(readonly world: World) {
    const sizeX = world.sizeX;
    const sizeZ = world.sizeZ;
    const count = sizeX * sizeZ;
    this.data = new Int8Array(count * 2);
    const dist = new Int32Array(count).fill(-1);
    const queue = new Int32Array(count);
    let head = 0;
    let tail = 0;

    const enqueue = (idx: number, distance: number) => {
      if (dist[idx] >= 0) return;
      dist[idx] = distance;
      queue[tail++] = idx;
    };

    for (let z = 0; z < sizeZ; z++) {
      for (let x = 0; x < sizeX; x++) {
        const idx = z * sizeX + x;
        if (world.waterTop[idx] < 0) continue;
        if (
          x < COAST_MARGIN || z < COAST_MARGIN ||
          x >= sizeX - COAST_MARGIN || z >= sizeZ - COAST_MARGIN
        ) {
          enqueue(idx, 0);
        }
      }
    }

    while (head < tail) {
      const idx = queue[head++];
      const x = idx % sizeX;
      const z = Math.floor(idx / sizeX);
      const nextDist = dist[idx] + 1;
      for (let dz = -1; dz <= 1; dz++) {
        const nz = z + dz;
        if (nz < 0 || nz >= sizeZ) continue;
        const row = nz * sizeX;
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dz) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= sizeX) continue;
          const nIdx = row + nx;
          if (world.waterTop[nIdx] >= 0) enqueue(nIdx, nextDist);
        }
      }
    }

    for (let z = 0; z < sizeZ; z++) {
      for (let x = 0; x < sizeX; x++) {
        const idx = z * sizeX + x;
        if (world.waterTop[idx] < 0) continue;
        let bestDx = 0;
        let bestDz = 0;
        let bestDist = dist[idx];
        for (let dz = -1; dz <= 1; dz++) {
          const nz = z + dz;
          if (nz < 0 || nz >= sizeZ) continue;
          const row = nz * sizeX;
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dz) continue;
            const nx = x + dx;
            if (nx < 0 || nx >= sizeX) continue;
            const nDist = dist[row + nx];
            if (nDist >= 0 && (bestDist < 0 || nDist < bestDist)) {
              bestDist = nDist;
              bestDx = dx;
              bestDz = dz;
            }
          }
        }
        let vx = 0;
        let vz = 0;
        if ((bestDx || bestDz) && bestDist >= 0 && bestDist < dist[idx]) {
          const invLen = 1 / Math.hypot(bestDx, bestDz);
          const speed = 0.55 + Math.max(0, 24 - bestDist) * 0.018;
          vx = bestDx * invLen * speed;
          vz = bestDz * invLen * speed;
        } else {
          vx = STILL_WATER_SPEED * 0.7;
          vz = STILL_WATER_SPEED * 0.7;
        }
        this.data[idx * 2] = Math.round(
          Math.max(-MAX_FLOW_SPEED, Math.min(MAX_FLOW_SPEED, vx)) * FLOW_SCALE,
        );
        this.data[idx * 2 + 1] = Math.round(
          Math.max(-MAX_FLOW_SPEED, Math.min(MAX_FLOW_SPEED, vz)) * FLOW_SCALE,
        );
      }
    }
  }

  at(x: number, z: number, out: [number, number] = [0, 0]): [number, number] {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    if (ix < 0 || iz < 0 || ix >= this.world.sizeX || iz >= this.world.sizeZ) {
      out[0] = 0;
      out[1] = 0;
      return out;
    }
    const offset = (iz * this.world.sizeX + ix) * 2;
    out[0] = this.data[offset] / FLOW_SCALE;
    out[1] = this.data[offset + 1] / FLOW_SCALE;
    return out;
  }
}

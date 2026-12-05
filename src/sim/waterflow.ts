import type { World } from "./world.ts";

/**
 * A compact deterministic 2D water-flow field, recomputed from terrain rather than saved.
 * Values are quantized blocks/second in x,z order. Rivers connected to the sea flow along the
 * wet-channel distance gradient toward their mouth; isolated ponds barely move.
 */
export class WaterFlow {
  readonly data: Int8Array;

  constructor(readonly world: World) {
    const n = world.sizeX * world.sizeZ;
    this.data = new Int8Array(n * 2);
    const dist = new Int32Array(n).fill(-1);
    const queue = new Int32Array(n);
    let qh = 0, qt = 0;
    const sx = world.sizeX, sz = world.sizeZ;
    const push = (i: number, d: number) => {
      if (dist[i] >= 0) return;
      dist[i] = d;
      queue[qt++] = i;
    };
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        const i = z * sx + x;
        if (world.waterTop[i] < 0) continue;
        if (x === 0 || z === 0 || x === sx - 1 || z === sz - 1) push(i, 0);
        // Natural coast just inside the island edge is a source too: v2 islands don't always
        // carry water columns exactly to the last voxel.
        else if (x < 4 || z < 4 || x >= sx - 4 || z >= sz - 4) push(i, 0);
      }
    }
    // Multi-source flood fill across connected water. 8-way movement keeps diagonal river
    // channels continuous without allocating priority structures.
    while (qh < qt) {
      const i = queue[qh++];
      const x = i % sx, z = Math.floor(i / sx), d = dist[i] + 1;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dz) continue;
          const nx = x + dx, nz = z + dz;
          if (nx < 0 || nz < 0 || nx >= sx || nz >= sz) continue;
          const ni = nz * sx + nx;
          if (world.waterTop[ni] >= 0) push(ni, d);
        }
      }
    }
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        const i = z * sx + x;
        if (world.waterTop[i] < 0) continue;
        let bx = 0, bz = 0, best = dist[i];
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dz) continue;
            const nx = x + dx, nz = z + dz;
            if (nx < 0 || nz < 0 || nx >= sx || nz >= sz) continue;
            const ni = nz * sx + nx;
            if (dist[ni] >= 0 && (best < 0 || dist[ni] < best)) {
              best = dist[ni];
              bx = dx;
              bz = dz;
            }
          }
        }
        let fx = 0, fz = 0, speed = 0;
        if ((bx || bz) && best >= 0 && best < dist[i]) {
          const inv = 1 / Math.hypot(bx, bz);
          // Faster near the sea, gentler upstream; ground slope adds a little urgency.
          speed = 0.55 + Math.max(0, 24 - best) * 0.018;
          fx = bx * inv * speed;
          fz = bz * inv * speed;
        } else {
          // Ponds and disconnected water: a faint deterministic stirring only.
          speed = 0.035;
          fx = speed * 0.7;
          fz = speed * 0.7;
        }
        this.data[i * 2] = Math.round(Math.max(-1.4, Math.min(1.4, fx)) * 90);
        this.data[i * 2 + 1] = Math.round(Math.max(-1.4, Math.min(1.4, fz)) * 90);
      }
    }
  }

  /** Current velocity in blocks/second at world column x,z; zero outside or on dry land. */
  at(x: number, z: number, out: [number, number] = [0, 0]): [number, number] {
    const ix = Math.floor(x), iz = Math.floor(z);
    if (ix < 0 || iz < 0 || ix >= this.world.sizeX || iz >= this.world.sizeZ) {
      out[0] = out[1] = 0;
      return out;
    }
    const i = (iz * this.world.sizeX + ix) * 2;
    out[0] = this.data[i] / 90;
    out[1] = this.data[i + 1] / 90;
    return out;
  }
}

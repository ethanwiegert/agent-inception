import { PAIR_INDEX_SHIFT } from "./physics_math.ts";
import type { Mover, RuntimeBody } from "./physics_shapes.ts";
import type { World } from "./world.ts";

export const BODY_FRICTION = 0.6;
export const GROUND_FRICTION = 1.1;

export const CONTACT_STRIDE = 65;
export const CONTACT_PX = 0;
export const CONTACT_NX = 3;
export const CONTACT_DEPTH = 6;
export const CONTACT_KV = 7;
export const CONTACT_BIAS = 10;
export const CONTACT_CAP = 11;
export const CONTACT_APPROACH = 12;
export const CONTACT_DIR = 13;
export const CONTACT_MU = 64;

export const JACOBIAN_STRIDE = 17;
export const ROW_RA = 3;
export const ROW_IA = 6;
export const ROW_RB = 9;
export const ROW_IB = 12;
export const ROW_MASS = 15;
export const ROW_IMP = 16;

const CANDIDATE_STRIDE = 7;
const BROADPHASE_CELL = 4;
const MOVER_CELL = 4;

export class ContactBuffer {
  count = 0;
  capacity = 0;
  bodyA: RuntimeBody[] = [];
  bodyB: (RuntimeBody | null)[] = [];
  mover = new Int32Array(0);
  data = new Float64Array(0);

  ensure(needed: number) {
    if (needed <= this.capacity) return;
    this.capacity = Math.max(needed, this.capacity * 2, 256);
    const grownData = new Float64Array(this.capacity * CONTACT_STRIDE);
    grownData.set(this.data);
    this.data = grownData;
    const grownMover = new Int32Array(this.capacity);
    grownMover.set(this.mover);
    this.mover = grownMover;
  }
}

function candidateDistSq(data: Float64Array, a: number, b: number): number {
  const dx = data[a] - data[b];
  const dy = data[a + 1] - data[b + 1];
  const dz = data[a + 2] - data[b + 2];
  return dx * dx + dy * dy + dz * dz;
}

export class CandidateManifold {
  count = 0;
  data = new Float64Array(CANDIDATE_STRIDE * 512);
  private buckets = new Int8Array(512);
  private selected = new Int32Array(4);

  begin() {
    this.count = 0;
  }

  add(px: number, py: number, pz: number, nx: number, ny: number, nz: number, depth: number) {
    const index = this.count;
    if (index * CANDIDATE_STRIDE >= this.data.length) {
      const grown = new Float64Array(this.data.length * 2);
      grown.set(this.data);
      this.data = grown;
    }
    const offset = index * CANDIDATE_STRIDE;
    this.data[offset] = px;
    this.data[offset + 1] = py;
    this.data[offset + 2] = pz;
    this.data[offset + 3] = nx;
    this.data[offset + 4] = ny;
    this.data[offset + 5] = nz;
    this.data[offset + 6] = depth;
    this.count = index + 1;
  }

  flipNormalsFrom(startIndex: number) {
    const data = this.data;
    for (let i = startIndex; i < this.count; i++) {
      const offset = i * CANDIDATE_STRIDE;
      data[offset + 3] = -data[offset + 3];
      data[offset + 4] = -data[offset + 4];
      data[offset + 5] = -data[offset + 5];
    }
  }

  flush(
    contacts: ContactBuffer,
    bodyA: RuntimeBody,
    bodyB: RuntimeBody | null,
    moverIndex: number,
    kvx = 0,
    kvy = 0,
    kvz = 0,
    impulseCap = Infinity,
  ) {
    const count = this.count;
    if (!count) return;
    const data = this.data;
    if (this.buckets.length < count) {
      this.buckets = new Int8Array(data.length / CANDIDATE_STRIDE);
    }
    const buckets = this.buckets;
    let activeMask = 0;
    for (let i = 0; i < count; i++) {
      const nx = data[i * CANDIDATE_STRIDE + 3];
      const ny = data[i * CANDIDATE_STRIDE + 4];
      const nz = data[i * CANDIDATE_STRIDE + 5];
      const bucket = ny > 0.7
        ? 0
        : ny < -0.7
        ? 1
        : Math.abs(nx) > Math.abs(nz)
        ? (nx > 0 ? 2 : 3)
        : nz > 0
        ? 4
        : 5;
      buckets[i] = bucket;
      activeMask |= 1 << bucket;
    }
    const maxPerDirection = bodyB ? 4 : 3;
    for (let dir = 0; dir < 6; dir++) {
      if (!(activeMask & (1 << dir))) continue;
      let bucketCount = 0;
      let deepest = -1;
      for (let i = 0; i < count; i++) {
        if (buckets[i] !== dir) continue;
        bucketCount++;
        if (
          deepest < 0 ||
          data[i * CANDIDATE_STRIDE + 6] > data[deepest * CANDIDATE_STRIDE + 6]
        ) {
          deepest = i;
        }
      }
      if (bucketCount <= maxPerDirection) {
        for (let i = 0; i < count; i++) {
          if (buckets[i] === dir) {
            this.emitContact(contacts, bodyA, bodyB, i, moverIndex, kvx, kvy, kvz, impulseCap);
          }
        }
        continue;
      }
      const selected = this.selected;
      selected[0] = deepest;
      selected[1] = -1;
      selected[2] = -1;
      selected[3] = -1;
      for (let slot = 1; slot < maxPerDirection; slot++) {
        let bestIndex = -1;
        let bestScore = -1;
        for (let i = 0; i < count; i++) {
          if (buckets[i] !== dir || i === selected[0] || i === selected[1] || i === selected[2]) {
            continue;
          }
          const offset = i * CANDIDATE_STRIDE;
          const p0 = selected[0] * CANDIDATE_STRIDE;
          let score: number;
          if (slot === 1) {
            score = candidateDistSq(data, offset, p0);
          } else if (slot === 2) {
            const p1 = selected[1] * CANDIDATE_STRIDE;
            const ax = data[p1] - data[p0];
            const ay = data[p1 + 1] - data[p0 + 1];
            const az = data[p1 + 2] - data[p0 + 2];
            const bx = data[offset] - data[p0];
            const by = data[offset + 1] - data[p0 + 1];
            const bz = data[offset + 2] - data[p0 + 2];
            const cx = ay * bz - az * by;
            const cy = az * bx - ax * bz;
            const cz = ax * by - ay * bx;
            score = cx * cx + cy * cy + cz * cz;
          } else {
            score = Math.min(
              candidateDistSq(data, offset, p0),
              candidateDistSq(data, offset, selected[1] * CANDIDATE_STRIDE),
              candidateDistSq(data, offset, selected[2] * CANDIDATE_STRIDE),
            );
          }
          if (score > bestScore) {
            bestScore = score;
            bestIndex = i;
          }
        }
        if (bestIndex < 0) break;
        selected[slot] = bestIndex;
      }
      for (let i = 0; i < maxPerDirection; i++) {
        if (selected[i] >= 0) {
          this.emitContact(
            contacts,
            bodyA,
            bodyB,
            selected[i],
            moverIndex,
            kvx,
            kvy,
            kvz,
            impulseCap,
          );
        }
      }
    }
    this.count = 0;
  }

  private emitContact(
    contacts: ContactBuffer,
    bodyA: RuntimeBody,
    bodyB: RuntimeBody | null,
    candidateIndex: number,
    moverIndex: number,
    kvx: number,
    kvy: number,
    kvz: number,
    impulseCap: number,
  ) {
    contacts.ensure(contacts.count + 1);
    const slot = contacts.count++;
    const dst = slot * CONTACT_STRIDE;
    const out = contacts.data;
    const src = this.data;
    const srcOffset = candidateIndex * CANDIDATE_STRIDE;
    contacts.bodyA[slot] = bodyA;
    contacts.bodyB[slot] = bodyB;
    contacts.mover[slot] = moverIndex;
    out[dst + CONTACT_PX] = src[srcOffset];
    out[dst + CONTACT_PX + 1] = src[srcOffset + 1];
    out[dst + CONTACT_PX + 2] = src[srcOffset + 2];
    out[dst + CONTACT_NX] = src[srcOffset + 3];
    out[dst + CONTACT_NX + 1] = src[srcOffset + 4];
    out[dst + CONTACT_NX + 2] = src[srcOffset + 5];
    out[dst + CONTACT_DEPTH] = src[srcOffset + 6];
    out[dst + CONTACT_KV] = kvx;
    out[dst + CONTACT_KV + 1] = kvy;
    out[dst + CONTACT_KV + 2] = kvz;
    out[dst + CONTACT_CAP] = impulseCap;
    out[dst + CONTACT_MU] = moverIndex >= 0
      ? BODY_FRICTION / 2
      : bodyB
      ? BODY_FRICTION
      : GROUND_FRICTION;
  }
}

export class BroadphaseGrid {
  pairs = new Float64Array(1 << 13);
  pairCount = 0;
  valid = false;
  moverRadius = 0;
  moverList = new Int32Array(0);
  private gridHead = new Int32Array(1 << 15);
  private entryBody = new Int32Array(1 << 15);
  private entryNext = new Int32Array(1 << 15);
  private entryCount = 0;
  private bodyCells = new Int32Array(0);
  private cellScratch = new Int32Array(6);
  private moverHead = new Int32Array(0);
  private moverNext = new Int32Array(0);
  private moverSeen = new Uint32Array(0);
  private moverStamp = 0;
  private moverGridX = 0;
  private moverGridZ = 0;

  private hashCell(x: number, y: number, z: number): number {
    const hash = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0;
    return hash & (this.gridHead.length - 1);
  }

  private writeRange(rt: RuntimeBody, out: Int32Array, at: number) {
    const invCell = 1 / BROADPHASE_CELL;
    const p = rt.pos;
    const e = rt.halfExtents;
    out[at] = Math.floor((p[0] - e[0]) * invCell);
    out[at + 1] = Math.floor((p[0] + e[0]) * invCell);
    out[at + 2] = Math.floor((p[1] - e[1]) * invCell);
    out[at + 3] = Math.floor((p[1] + e[1]) * invCell);
    out[at + 4] = Math.floor((p[2] - e[2]) * invCell);
    out[at + 5] = Math.floor((p[2] + e[2]) * invCell);
  }

  buildBodyPairs(all: RuntimeBody[]) {
    const head = this.gridHead;
    head.fill(-1);
    this.entryCount = 0;
    if (this.bodyCells.length < all.length * 6) this.bodyCells = new Int32Array(all.length * 6);
    const cells = this.bodyCells;
    for (let i = 0; i < all.length; i++) {
      const base = i * 6;
      this.writeRange(all[i], cells, base);
      const x0 = cells[base];
      const x1 = cells[base + 1];
      const y0 = cells[base + 2];
      const y1 = cells[base + 3];
      const z0 = cells[base + 4];
      const z1 = cells[base + 5];
      for (let z = z0; z <= z1; z++) {
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            if (this.entryCount === this.entryBody.length) this.growEntries();
            const bucket = this.hashCell(x, y, z);
            const node = this.entryCount++;
            this.entryBody[node] = i;
            this.entryNext[node] = head[bucket];
            head[bucket] = node;
          }
        }
      }
    }
    this.valid = true;
    this.pairCount = 0;
    for (let i = 0; i < all.length; i++) {
      const baseI = i * 6;
      const x0 = cells[baseI];
      const x1 = cells[baseI + 1];
      const y0 = cells[baseI + 2];
      const y1 = cells[baseI + 3];
      const z0 = cells[baseI + 4];
      const z1 = cells[baseI + 5];
      for (let z = z0; z <= z1; z++) {
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            for (
              let node = head[this.hashCell(x, y, z)];
              node !== -1;
              node = this.entryNext[node]
            ) {
              const j = this.entryBody[node];
              if (j <= i) continue;
              const baseJ = j * 6;
              if (Math.max(x0, cells[baseJ]) !== x) continue;
              if (Math.max(y0, cells[baseJ + 2]) !== y) continue;
              if (Math.max(z0, cells[baseJ + 4]) !== z) continue;
              if (this.pairCount === this.pairs.length) {
                const grown = new Float64Array(this.pairs.length * 2);
                grown.set(this.pairs);
                this.pairs = grown;
              }
              this.pairs[this.pairCount++] = i * PAIR_INDEX_SHIFT + j;
            }
          }
        }
      }
    }
  }

  invalidateIfMoved(rt: RuntimeBody) {
    if (!this.valid) return;
    const base = rt.allIndex * 6;
    if (base + 6 > this.bodyCells.length) return;
    const cells = this.bodyCells;
    const scratch = this.cellScratch;
    this.writeRange(rt, scratch, 0);
    if (
      cells[base] !== scratch[0] ||
      cells[base + 1] !== scratch[1] ||
      cells[base + 2] !== scratch[2] ||
      cells[base + 3] !== scratch[3] ||
      cells[base + 4] !== scratch[4] ||
      cells[base + 5] !== scratch[5]
    ) {
      this.valid = false;
    }
  }

  binMovers(movers: Mover[], world: World) {
    if (!movers.length) {
      this.moverRadius = 0;
      return;
    }
    const nx = Math.max(1, Math.ceil(world.sizeX / MOVER_CELL));
    const nz = Math.max(1, Math.ceil(world.sizeZ / MOVER_CELL));
    this.moverGridX = nx;
    this.moverGridZ = nz;
    if (this.moverHead.length !== nx * nz) this.moverHead = new Int32Array(nx * nz);
    if (this.moverNext.length < movers.length) {
      const cap = Math.max(64, movers.length * 2);
      this.moverNext = new Int32Array(cap);
      this.moverSeen = new Uint32Array(cap);
      this.moverList = new Int32Array(cap);
    }
    this.moverHead.fill(-1);
    let maxRadius = 0;
    for (let i = 0; i < movers.length; i++) {
      const mover = movers[i];
      if (mover.radius > maxRadius) maxRadius = mover.radius;
      const cx = Math.max(0, Math.min(nx - 1, Math.floor(mover.x / MOVER_CELL)));
      const cz = Math.max(0, Math.min(nz - 1, Math.floor(mover.z / MOVER_CELL)));
      const key = cz * nx + cx;
      this.moverNext[i] = this.moverHead[key];
      this.moverHead[key] = i;
    }
    this.moverRadius = maxRadius;
  }

  queryMoversNear(x: number, z: number, radius: number): number {
    const nx = this.moverGridX;
    const nz = this.moverGridZ;
    if (!nx || !nz) return 0;
    const reach = radius + this.moverRadius;
    const x0 = Math.max(0, Math.floor((x - reach) / MOVER_CELL));
    const x1 = Math.min(nx - 1, Math.floor((x + reach) / MOVER_CELL));
    const z0 = Math.max(0, Math.floor((z - reach) / MOVER_CELL));
    const z1 = Math.min(nz - 1, Math.floor((z + reach) / MOVER_CELL));
    const stamp = ++this.moverStamp;
    const seen = this.moverSeen;
    const list = this.moverList;
    let found = 0;
    for (let cz = z0; cz <= z1; cz++) {
      const row = cz * nx;
      for (let cx = x0; cx <= x1; cx++) {
        for (let m = this.moverHead[row + cx]; m >= 0; m = this.moverNext[m]) {
          if (seen[m] === stamp) continue;
          seen[m] = stamp;
          list[found++] = m;
        }
      }
    }
    for (let i = 1; i < found; i++) {
      const moverIndex = list[i];
      let j = i - 1;
      while (j >= 0 && list[j] > moverIndex) list[j + 1] = list[j--];
      list[j + 1] = moverIndex;
    }
    return found;
  }

  private growEntries() {
    const grownBodies = new Int32Array(this.entryBody.length * 2);
    grownBodies.set(this.entryBody);
    this.entryBody = grownBodies;
    const grownNext = new Int32Array(this.entryNext.length * 2);
    grownNext.set(this.entryNext);
    this.entryNext = grownNext;
  }
}

import type { World } from "./world.ts";

/**
 * Bodies climb one block, drop two, wade through water one block deep and swim across water up
 * to three deep (rivers, ponds; not the open sea). A swimmer's level is the water's top block, so
 * stepping in and out of water compares against the surface, not the riverbed.
 */
export const MAX_STEP_UP = 1;
export const MAX_STEP_DOWN = 2;
/** A drop bodies take only when there's no other way down (off a roof they just finished). */
export const MAX_HOP_DOWN = 4;
export const MAX_WADE = 1;
export const MAX_SWIM = 3;
/** How far a swimmer's feet hang below the water surface. */
const SWIM_DEPTH = 1.25;

/** The level a body standing on level `from` reaches by stepping into (tx, tz), or -1. */
export function step(
  world: World,
  from: number,
  tx: number,
  tz: number,
  maxDrop = MAX_STEP_DOWN,
): number {
  const to = world.floorBelow(tx, tz, from + MAX_STEP_UP);
  if (to < 0) return -1;
  if (world.blocked(tx, tz)) return -1; // trees, rocks and tall Objects are in the way
  // A low Object's top more than half a block up is a step of its own.
  if (world.objLift[tz * world.sizeX + tx] > 0.5 && to === world.top[tz * world.sizeX + tx]) {
    if (to + 1 - from > MAX_STEP_UP) return -1;
  }
  const depth = world.waterDepth(tx, tz, to);
  if (depth > MAX_SWIM) return -1;
  const level = depth > MAX_WADE ? world.waterTop[tz * world.sizeX + tx] : to;
  return from - level > maxDrop ? -1 : level;
}

/** The level of a body whose feet are at `feetY` in column (x, z): its floor, or the surface. */
export function levelAt(world: World, x: number, z: number, feetY: number): number {
  const floor = world.floorBelow(x, z, Math.floor(feetY + 0.5));
  if (floor < 0) return floor;
  return world.waterDepth(x, z, floor) > MAX_WADE ? world.waterTop[z * world.sizeX + x] : floor;
}

/** Where a body's feet rest at (x, z): on the ground, or treading water in deep water. */
export function standY(world: World, x: number, z: number, feetY: number): number {
  const ix = Math.floor(x), iz = Math.floor(z);
  const floor = world.floorBelow(ix, iz, Math.floor(feetY + 0.5));
  if (floor >= 0 && world.waterDepth(ix, iz, floor) > MAX_WADE) {
    return world.waterTop[iz * world.sizeX + ix] + 1 - 0.12 - SWIM_DEPTH;
  }
  return world.surfaceY(x, z, feetY);
}

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

/** Pedestrian movement cost: wading and swimming are slow, so paths prefer dry land. */
function defaultCost(world: World, x: number, z: number, floor: number): number {
  const depth = world.waterDepth(x, z, world.floorBelow(x, z, floor));
  return depth > MAX_WADE ? 4 : depth > 0 ? 2.5 : 1;
}

// Search scratch, reused across calls. `stamp` marks which entries belong to the current search.
let stamp = new Uint32Array(0);
let gScore = new Float32Array(0);
let cameFrom = new Int32Array(0);
let closed = new Uint32Array(0);
let floorOf = new Int16Array(0);
let generation = 0;

/**
 * A* over terrain columns with octile moves. Diagonals need both adjacent
 * cardinal steps to be walkable so bodies never clip cliff corners.
 * Returns the cells to visit as flat [x, z, x, z, ...] excluding the start,
 * or null if unreachable within `maxNodes` expansions.
 */
export function findPath(
  world: World,
  sx: number,
  sz: number,
  startFloor: number,
  goal: (x: number, z: number) => boolean,
  heuristic: (x: number, z: number) => number,
  maxNodes = 8000,
  maxDrop = MAX_STEP_DOWN,
  stepFn: typeof step = step,
  costFn: (world: World, x: number, z: number, floor: number) => number = defaultCost,
): number[] | null {
  const w = world.sizeX, n = world.sizeX * world.sizeZ;
  if (maxNodes === 8000) maxNodes *= Math.max(1, Math.round(n / (256 * 256)));
  if (stamp.length !== n) {
    stamp = new Uint32Array(n);
    gScore = new Float32Array(n);
    cameFrom = new Int32Array(n);
    closed = new Uint32Array(n);
    floorOf = new Int16Array(n);
    generation = 0;
  }
  generation++;
  const start = sz * w + sx;
  const heap = new MinHeap();
  stamp[start] = generation;
  gScore[start] = 0;
  cameFrom[start] = -1;
  floorOf[start] = startFloor;
  heap.push(start, heuristic(sx, sz));

  let expanded = 0;
  while (heap.size > 0 && expanded++ < maxNodes) {
    const cur = heap.pop();
    if (closed[cur] === generation) continue;
    closed[cur] = generation;
    const cx = cur % w, cz = (cur / w) | 0;
    if (goal(cx, cz)) {
      const path: number[] = [];
      for (let c = cur; c !== start; c = cameFrom[c]) path.push(c % w, (c / w) | 0);
      // Reverse pairs in place.
      for (let i = 0, j = path.length - 2; i < j; i += 2, j -= 2) {
        [path[i], path[i + 1], path[j], path[j + 1]] = [path[j], path[j + 1], path[i], path[i + 1]];
      }
      return path;
    }
    for (const [dx, dz] of DIRS) {
      const nx = cx + dx, nz = cz + dz;
      if (nx < 0 || nz < 0 || nx >= w || nz >= world.sizeZ) continue;
      const from = floorOf[cur];
      const to = stepFn(world, from, nx, nz, maxDrop);
      if (to < 0) continue;
      if (
        dx && dz &&
        (stepFn(world, from, nx, cz, maxDrop) < 0 || stepFn(world, from, cx, nz, maxDrop) < 0)
      ) continue;
      const next = nz * w + nx;
      if (closed[next] === generation) continue;
      const wet = costFn(world, nx, nz, to);
      const g = gScore[cur] + (dx && dz ? Math.SQRT2 : 1) * wet;
      if (stamp[next] === generation && g >= gScore[next]) continue;
      stamp[next] = generation;
      gScore[next] = g;
      cameFrom[next] = cur;
      floorOf[next] = to;
      heap.push(next, g + heuristic(nx, nz));
    }
  }
  return null;
}

export const octile = (tx: number, tz: number) => (x: number, z: number) => {
  const dx = Math.abs(x - tx), dz = Math.abs(z - tz);
  return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz);
};

class MinHeap {
  private items: number[] = [];
  private keys: number[] = [];
  get size() {
    return this.items.length;
  }
  push(item: number, key: number) {
    const { items, keys } = this;
    let i = items.length;
    items.push(item);
    keys.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= key) break;
      items[i] = items[p], keys[i] = keys[p];
      i = p;
    }
    items[i] = item, keys[i] = key;
  }
  pop(): number {
    const { items, keys } = this;
    const top = items[0];
    const item = items.pop()!, key = keys.pop()!;
    if (items.length > 0) {
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i, mk = key;
        if (l < items.length && keys[l] < mk) m = l, mk = keys[l];
        if (r < items.length && keys[r] < mk) m = r, mk = keys[r];
        if (m === i) break;
        items[i] = items[m], keys[i] = keys[m];
        i = m;
      }
      items[i] = item, keys[i] = key;
    }
    return top;
  }
}

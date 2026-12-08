import { SURFACE_DROP } from "./physics_shapes.ts";
import type { World } from "./world.ts";

export const MAX_STEP_UP = 1;
export const MAX_STEP_DOWN = 2;
export const MAX_HOP_DOWN = 4;
export const MAX_WADE = 1;
export const MAX_SWIM = 3;

const SWIM_DEPTH = 1.25;
const DEFAULT_MAX_NODES = 8000;

export function step(
  world: World,
  from: number,
  tx: number,
  tz: number,
  maxDrop = MAX_STEP_DOWN,
): number {
  const to = world.floorBelow(tx, tz, from + MAX_STEP_UP);
  if (to < 0) return -1;
  if (world.blocked(tx, tz)) return -1;
  const col = tz * world.sizeX + tx;
  if (world.objLift[col] > 0.5 && to === world.top[col]) {
    if (to + 1 - from > MAX_STEP_UP) return -1;
  }
  const depth = world.waterDepth(tx, tz, to);
  if (depth > MAX_SWIM) return -1;
  const level = depth > MAX_WADE ? world.waterTop[col] : to;
  return from - level > maxDrop ? -1 : level;
}

export function levelAt(world: World, x: number, z: number, feetY: number): number {
  const floor = world.floorBelow(x, z, Math.floor(feetY + 0.5));
  if (floor < 0) return floor;
  return world.waterDepth(x, z, floor) > MAX_WADE ? world.waterTop[z * world.sizeX + x] : floor;
}

export function standY(world: World, x: number, z: number, feetY: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const floor = world.floorBelow(ix, iz, Math.floor(feetY + 0.5));
  if (floor >= 0 && world.waterDepth(ix, iz, floor) > MAX_WADE) {
    return world.waterTop[iz * world.sizeX + ix] + 1 - SURFACE_DROP - SWIM_DEPTH;
  }
  return world.surfaceY(x, z, feetY);
}

const STEP_DIRS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

const DIAGONAL_REQUIRED_MASK = [0, 0, 0, 0, 5, 9, 6, 10];

function defaultCost(world: World, x: number, z: number, floor: number): number {
  const depth = world.waterDepth(x, z, world.floorBelow(x, z, floor));
  return depth > MAX_WADE ? 4 : depth > 0 ? 2.5 : 1;
}

class MinHeap {
  private items: number[] = [];
  private keys: number[] = [];

  get size() {
    return this.items.length;
  }

  clear() {
    this.items.length = 0;
    this.keys.length = 0;
  }

  push(item: number, key: number) {
    const items = this.items;
    const keys = this.keys;
    let index = items.length;
    items.push(item);
    keys.push(key);
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (keys[parent] <= key) break;
      items[index] = items[parent];
      keys[index] = keys[parent];
      index = parent;
    }
    items[index] = item;
    keys[index] = key;
  }

  pop(): number {
    const items = this.items;
    const keys = this.keys;
    const top = items[0];
    const lastItem = items.pop()!;
    const lastKey = keys.pop()!;
    if (items.length > 0) {
      let index = 0;
      const len = items.length;
      for (;;) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;
        let smallestKey = lastKey;
        if (left < len && keys[left] < smallestKey) {
          smallest = left;
          smallestKey = keys[left];
        }
        if (right < len && keys[right] < smallestKey) {
          smallest = right;
          smallestKey = keys[right];
        }
        if (smallest === index) break;
        items[index] = items[smallest];
        keys[index] = keys[smallest];
        index = smallest;
      }
      items[index] = lastItem;
      keys[index] = lastKey;
    }
    return top;
  }
}

let stamp = new Uint32Array(0);
let gScore = new Float32Array(0);
let cameFrom = new Int32Array(0);
let closed = new Uint32Array(0);
let floorOf = new Int16Array(0);
let generation = 0;
const scratchHeap = new MinHeap();

export function findPath(
  world: World,
  sx: number,
  sz: number,
  startFloor: number,
  goal: (x: number, z: number) => boolean,
  heuristic: (x: number, z: number) => number,
  maxNodes = DEFAULT_MAX_NODES,
  maxDrop = MAX_STEP_DOWN,
  stepFn: typeof step = step,
  costFn: (world: World, x: number, z: number, floor: number) => number = defaultCost,
): number[] | null {
  const sizeX = world.sizeX;
  const sizeZ = world.sizeZ;
  const totalCells = sizeX * sizeZ;
  const nodeBudget = maxNodes === DEFAULT_MAX_NODES
    ? maxNodes * Math.max(1, Math.round(totalCells / (256 * 256)))
    : maxNodes;
  if (stamp.length !== totalCells) {
    stamp = new Uint32Array(totalCells);
    gScore = new Float32Array(totalCells);
    cameFrom = new Int32Array(totalCells);
    closed = new Uint32Array(totalCells);
    floorOf = new Int16Array(totalCells);
    generation = 0;
  }
  generation++;
  const start = sz * sizeX + sx;
  scratchHeap.clear();
  stamp[start] = generation;
  gScore[start] = 0;
  cameFrom[start] = -1;
  floorOf[start] = startFloor;
  scratchHeap.push(start, heuristic(sx, sz));

  let expanded = 0;
  while (scratchHeap.size > 0 && expanded++ < nodeBudget) {
    const cur = scratchHeap.pop();
    if (closed[cur] === generation) continue;
    closed[cur] = generation;
    const cx = cur % sizeX;
    const cz = (cur / sizeX) | 0;
    if (goal(cx, cz)) {
      const path: number[] = [];
      for (let cell = cur; cell !== start; cell = cameFrom[cell]) {
        path.push(cell % sizeX, (cell / sizeX) | 0);
      }
      for (let i = 0, j = path.length - 2; i < j; i += 2, j -= 2) {
        const tmpX = path[i];
        const tmpZ = path[i + 1];
        path[i] = path[j];
        path[i + 1] = path[j + 1];
        path[j] = tmpX;
        path[j + 1] = tmpZ;
      }
      return path;
    }

    const from = floorOf[cur];
    let cardinalPassable = 0;
    for (let dir = 0; dir < 8; dir++) {
      if (dir >= 4) {
        const needed = DIAGONAL_REQUIRED_MASK[dir];
        if ((cardinalPassable & needed) !== needed) continue;
      }
      const [dx, dz] = STEP_DIRS[dir];
      const nx = cx + dx;
      const nz = cz + dz;
      if (nx < 0 || nz < 0 || nx >= sizeX || nz >= sizeZ) continue;
      const to = stepFn(world, from, nx, nz, maxDrop);
      if (to < 0) continue;
      if (dir < 4) cardinalPassable |= 1 << dir;
      const next = nz * sizeX + nx;
      if (closed[next] === generation) continue;
      const stepCost = costFn(world, nx, nz, to);
      const nextG = gScore[cur] + (dir >= 4 ? Math.SQRT2 : 1) * stepCost;
      if (stamp[next] === generation && nextG >= gScore[next]) continue;
      stamp[next] = generation;
      gScore[next] = nextG;
      cameFrom[next] = cur;
      floorOf[next] = to;
      scratchHeap.push(next, nextG + heuristic(nx, nz));
    }
  }
  return null;
}

export const octile = (tx: number, tz: number) => (x: number, z: number) => {
  const dx = Math.abs(x - tx);
  const dz = Math.abs(z - tz);
  return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz);
};

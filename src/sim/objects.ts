import {
  type CatalogLookup,
  type DesignContent,
  type DesignPart,
  jointKind,
  rigOf,
  shapeOf,
  type Vec3,
} from "./catalog_types.ts";
import { partAxes, type Quat, quatMatrix, yawQuat } from "./physics_math.ts";
import type { BodyState } from "./physics_shapes.ts";
import { solid, type World } from "./world.ts";

export interface WorldObject extends BodyState {
  x: number;
  y: number;
  z: number;
  turn: number;
  by: string;
  heldTurn?: Quat;
  devices?: Record<number, DeviceState>;
  channels?: Record<number, string>;
}

export interface DeviceState {
  on: boolean;
  by?: string;
}

export interface ObjectBox {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  z0: number;
  z1: number;
  piece: number;
  tx0: number;
  tx1: number;
  tz0: number;
  tz1: number;
  marked: boolean;
}

const FLAT_LIFT_THRESHOLD = 0.05;
const TILE_COVER_MARGIN = 0.2;
const WALK_UNDER_HEADROOM = 2;
const TILE_EDGE_MARGIN = 0.2;
const DEG_TO_RAD = Math.PI / 180;

const SHAPE_FILL_FACTOR: Record<string, number> = {
  box: 1,
  sphere: Math.PI / 6,
  cylinder: Math.PI / 4,
  cone: Math.PI / 12,
};

export const PART_TICKS = 10;

export function partBounds(part: DesignPart): [Vec3, Vec3] {
  const cosTilt = Math.cos(part.tilt * DEG_TO_RAD);
  const sinTilt = Math.sin(part.tilt * DEG_TO_RAD);
  const cosTurn = Math.cos(part.turn * DEG_TO_RAD);
  const sinTurn = Math.sin(part.turn * DEG_TO_RAD);
  const lo: Vec3 = [Infinity, Infinity, Infinity];
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < 8; i++) {
    const vx = (i & 1 ? 0.5 : -0.5) * part.size[0];
    const vy = (i & 2 ? 0.5 : -0.5) * part.size[1];
    const vz = (i & 4 ? 0.5 : -0.5) * part.size[2];
    const tiltedY = cosTilt * vy - sinTilt * vz;
    const tiltedZ = sinTilt * vy + cosTilt * vz;
    const x = part.at[0] + cosTurn * vx + sinTurn * tiltedZ;
    const y = part.at[1] + tiltedY;
    const z = part.at[2] - sinTurn * vx + cosTurn * tiltedZ;
    if (x < lo[0]) lo[0] = x;
    if (y < lo[1]) lo[1] = y;
    if (z < lo[2]) lo[2] = z;
    if (x > hi[0]) hi[0] = x;
    if (y > hi[1]) hi[1] = y;
    if (z > hi[2]) hi[2] = z;
  }
  return [lo, hi];
}

export function designSpan(design: DesignContent): [number, number] {
  let width = 1;
  let depth = 1;
  if (design.blocks) {
    for (const layer of design.blocks.layers) {
      depth = Math.max(depth, layer.length);
      for (const row of layer) width = Math.max(width, [...row].length);
    }
  }
  for (const part of design.parts) {
    const [, hi] = partBounds(part);
    width = Math.max(width, Math.ceil(hi[0] - 1e-6));
    depth = Math.max(depth, Math.ceil(hi[2] - 1e-6));
  }
  return [width, depth];
}

export function turnPoint(
  x: number,
  z: number,
  turn: number,
  span: [number, number],
): [number, number] {
  const [width, depth] = span;
  switch (turn & 3) {
    case 1:
      return [depth - z, x];
    case 2:
      return [width - x, depth - z];
    case 3:
      return [z, width - x];
    default:
      return [x, z];
  }
}

export function partCost(design: DesignContent): Map<string, number> {
  const cost = new Map<string, number>();
  for (const part of design.parts) {
    const fill = SHAPE_FILL_FACTOR[shapeOf(part.part)] ?? 1;
    const volume = part.size[0] * part.size[1] * part.size[2] * fill;
    cost.set(part.material, (cost.get(part.material) ?? 0) + Math.max(1, Math.ceil(volume - 1e-6)));
  }
  return cost;
}

export function designCost(design: DesignContent): Map<string, number> {
  const cost = new Map<string, number>();
  if (design.blocks) {
    for (const layer of design.blocks.layers) {
      for (const row of layer) {
        for (const ch of row) {
          const material = design.blocks.palette[ch];
          if (material) cost.set(material, (cost.get(material) ?? 0) + 1);
        }
      }
    }
  }
  for (const [material, count] of partCost(design)) {
    cost.set(material, (cost.get(material) ?? 0) + count);
  }
  return cost;
}

export function costText(cost: Map<string, number>): string {
  return [...cost].map(([material, count]) => `${count} ${material}`).join(", ");
}

interface CompiledRasterPart {
  piece: number;
  atX: number;
  atY: number;
  atZ: number;
  ux: number;
  uy: number;
  uz: number;
  vx: number;
  vy: number;
  vz: number;
  wx: number;
  wy: number;
  wz: number;
}

interface CompiledRasterDesign {
  parts: CompiledRasterPart[];
  hasMovingPieces: boolean;
}

const rasterCache = new WeakMap<DesignContent, CompiledRasterDesign>();

function compileRasterDesign(design: DesignContent): CompiledRasterDesign {
  const cached = rasterCache.get(design);
  if (cached) return cached;
  const pieceOf = rigOf(design).pieceOf;
  const parts: CompiledRasterPart[] = [];
  let hasMovingPieces = false;
  for (let i = 0; i < design.parts.length; i++) {
    const part = design.parts[i];
    if (jointKind(part.part)) continue;
    const piece = pieceOf[i];
    if (piece > 0) hasMovingPieces = true;
    const axes = partAxes(part.turn, part.tilt);
    const hx = part.size[0] * 0.5;
    const hy = part.size[1] * 0.5;
    const hz = part.size[2] * 0.5;
    parts.push({
      piece,
      atX: part.at[0],
      atY: part.at[1],
      atZ: part.at[2],
      ux: axes[0] * hx,
      uy: axes[3] * hx,
      uz: axes[6] * hx,
      vx: axes[1] * hy,
      vy: axes[4] * hy,
      vz: axes[7] * hy,
      wx: axes[2] * hz,
      wy: axes[5] * hz,
      wz: axes[8] * hz,
    });
  }
  const compiled: CompiledRasterDesign = { parts, hasMovingPieces };
  rasterCache.set(design, compiled);
  return compiled;
}

function edgeShift(mid: number, isTaken: (tile: number) => boolean): number {
  const tile = Math.floor(mid);
  const frac = mid - tile;
  const adjacent = frac < TILE_EDGE_MARGIN
    ? tile - 1
    : frac > 1 - TILE_EDGE_MARGIN
    ? tile + 1
    : tile;
  return adjacent !== tile && isTaken(adjacent) && !isTaken(tile) ? adjacent : tile;
}

function allInRange(from: number, to: number, pred: (i: number) => boolean): boolean {
  for (let i = from; i <= to; i++) {
    if (!pred(i)) return false;
  }
  return true;
}

function assignSpan(
  box: ObjectBox,
  walled?: (tx: number, tz: number) => boolean,
) {
  let tx0 = Math.floor(box.x0 + TILE_COVER_MARGIN);
  let tx1 = Math.ceil(box.x1 - TILE_COVER_MARGIN) - 1;
  let tz0 = Math.floor(box.z0 + TILE_COVER_MARGIN);
  let tz1 = Math.ceil(box.z1 - TILE_COVER_MARGIN) - 1;
  const thinX = tx1 < tx0;
  const thinZ = tz1 < tz0;
  if (thinX) tx0 = tx1 = Math.floor((box.x0 + box.x1) * 0.5);
  if (thinZ) tz0 = tz1 = Math.floor((box.z0 + box.z1) * 0.5);
  if (walled && thinX) {
    tx0 = tx1 = edgeShift(
      (box.x0 + box.x1) * 0.5,
      (t) => allInRange(tz0, tz1, (tz) => walled(t, tz)),
    );
  }
  if (walled && thinZ) {
    tz0 = tz1 = edgeShift(
      (box.z0 + box.z1) * 0.5,
      (t) => allInRange(tx0, tx1, (tx) => walled(tx, t)),
    );
  }
  box.tx0 = tx0;
  box.tx1 = tx1;
  box.tz0 = tz0;
  box.tz1 = tz1;
  box.marked = true;
}

export class Objects {
  readonly list: WorldObject[] = [];
  private readonly byId = new Map<number, WorldObject>();
  version = 0;
  private readonly boxes = new Map<number, ObjectBox[]>();
  private readonly tiles = new Map<number, number[]>();
  private readonly columns = new Map<number, number[]>();
  private readonly rootRot = new Float64Array(9);
  private readonly pieceRots: Float64Array[] = [];
  private readonly takenScratch = new Set<number>();
  private readonly keysScratch = new Set<number>();

  steady: (o: WorldObject) => boolean = () => true;

  constructor(readonly world: World, public catalog: CatalogLookup) {}

  get(id: number): WorldObject | undefined {
    return this.byId.get(id);
  }

  nameOf(o: WorldObject): string {
    return this.catalog.get(o.design)?.name ?? "Object";
  }

  at(x: number, z: number): WorldObject | undefined {
    const world = this.world;
    if (!world.inColumn(x, z)) return undefined;
    const id = world.objectAt[z * world.sizeX + x];
    return id ? this.get(id) : undefined;
  }

  allAt(x: number, z: number): WorldObject[] {
    const world = this.world;
    if (!world.inColumn(x, z)) return [];
    const ids = this.columns.get(z * world.sizeX + x);
    if (!ids?.length) return [];
    const out: WorldObject[] = [];
    for (const id of ids) {
      const obj = this.get(id);
      if (obj) out.push(obj);
    }
    out.sort((a, b) => this.highestY(b.id) - this.highestY(a.id));
    return out;
  }

  restsOn(o: WorldObject): WorldObject | undefined {
    const ownBoxes = this.boxes.get(o.id);
    if (!ownBoxes?.length) return undefined;
    let bottom = Infinity;
    for (const b of ownBoxes) {
      if (b.y0 < bottom) bottom = b.y0;
    }
    if (!Number.isFinite(bottom)) return undefined;
    const sizeX = this.world.sizeX;
    let best: WorldObject | undefined;
    let bestTop = -Infinity;
    for (const key of this.tiles.get(o.id) ?? []) {
      const tx = key % sizeX;
      const tz = Math.floor(key / sizeX);
      for (const id of this.columns.get(key) ?? []) {
        if (id === o.id) continue;
        let top = -Infinity;
        for (const box of this.boxes.get(id) ?? []) {
          if (Objects.covers(box, tx, tz) && box.y1 > top) top = box.y1;
        }
        if (top <= bottom + 0.25 && bottom - top <= 0.3 && top > bestTop) {
          best = this.get(id);
          bestTop = top;
        }
      }
    }
    return best;
  }

  topAt(x: number, z: number, except = 0): number {
    const world = this.world;
    if (!world.inColumn(x, z)) return -Infinity;
    let top = -Infinity;
    for (const id of this.columns.get(z * world.sizeX + x) ?? []) {
      if (id === except) continue;
      for (const box of this.boxes.get(id) ?? []) {
        if (Objects.covers(box, x, z) && box.y1 > top) top = box.y1;
      }
    }
    return top;
  }

  design(o: WorldObject): DesignContent | null {
    const entry = this.catalog.get(o.design);
    return entry?.kind === "design" ? entry.content as DesignContent : null;
  }

  static boxes(
    design: DesignContent,
    x: number,
    y: number,
    z: number,
    turn: number,
  ): ObjectBox[] {
    const span = designSpan(design);
    return design.parts.map((part) => {
      const [lo, hi] = partBounds(part);
      const a = turnPoint(lo[0], lo[2], turn, span);
      const b = turnPoint(hi[0], hi[2], turn, span);
      const box: ObjectBox = {
        x0: x + Math.min(a[0], b[0]),
        x1: x + Math.max(a[0], b[0]),
        y0: y + lo[1],
        y1: y + hi[1],
        z0: z + Math.min(a[1], b[1]),
        z1: z + Math.max(a[1], b[1]),
        piece: 0,
        tx0: 0,
        tx1: -1,
        tz0: 0,
        tz1: -1,
        marked: false,
      };
      assignSpan(box);
      return box;
    });
  }

  static covers(box: ObjectBox, tx: number, tz: number): boolean {
    if (!box.marked) assignSpan(box);
    return tx >= box.tx0 && tx <= box.tx1 && tz >= box.tz0 && tz <= box.tz1;
  }

  static cover(world: World, boxes: readonly ObjectBox[]): number[] {
    const keys = new Set<number>();
    const { sizeX, sizeZ } = world;
    for (const box of boxes) {
      if (!box.marked) assignSpan(box);
      const tx0 = Math.max(0, box.tx0);
      const tx1 = Math.min(sizeX - 1, box.tx1);
      const tz0 = Math.max(0, box.tz0);
      const tz1 = Math.min(sizeZ - 1, box.tz1);
      for (let tz = tz0; tz <= tz1; tz++) {
        const row = tz * sizeX;
        for (let tx = tx0; tx <= tx1; tx++) keys.add(row + tx);
      }
    }
    return [...keys];
  }

  static buildPose(design: DesignContent, x: number, y: number, z: number, turn: number) {
    const [tx, tz] = turnPoint(0, 0, turn, designSpan(design));
    return { pos: [x + tx, y, z + tz] as Vec3, rot: yawQuat((-turn * Math.PI) / 2) };
  }

  add(o: WorldObject) {
    this.list.push(o);
    this.byId.set(o.id, o);
    this.raster(o);
    this.version++;
  }

  remove(o: WorldObject) {
    const index = this.list.indexOf(o);
    if (index < 0) return;
    this.list.splice(index, 1);
    this.byId.delete(o.id);
    this.clear(o);
    this.version++;
  }

  reset(list: WorldObject[]) {
    for (const o of [...this.list]) this.clear(o);
    this.list.length = 0;
    this.byId.clear();
    for (const o of list) {
      const copy = { ...o };
      if (o.pieces) copy.pieces = structuredClone(o.pieces);
      if (o.joints) copy.joints = structuredClone(o.joints);
      if (o.devices) copy.devices = structuredClone(o.devices);
      if (o.channels) copy.channels = { ...o.channels };
      if (!copy.pos || !copy.rot) {
        const design = this.catalog.get(o.design)?.content as DesignContent | undefined;
        const pose = design?.parts
          ? Objects.buildPose(design, o.x, o.y, o.z, o.turn)
          : { pos: [o.x, o.y, o.z] as Vec3, rot: yawQuat(0) };
        Object.assign(copy, pose, { vel: [0, 0, 0], spin: [0, 0, 0], asleep: false });
      }
      this.list.push(copy);
      this.byId.set(copy.id, copy);
      this.raster(copy);
    }
    this.version++;
  }

  nextId(): number {
    let maxId = 0;
    for (const o of this.list) {
      if (o.id > maxId) maxId = o.id;
    }
    return maxId + 1;
  }

  raster(o: WorldObject) {
    const design = this.design(o);
    if (!design || o.held) {
      this.clear(o);
      return;
    }
    const compiled = compileRasterDesign(design);
    const parts = compiled.parts;
    const partCount = parts.length;
    let boxes = this.boxes.get(o.id);
    if (!boxes || boxes.length !== partCount) {
      boxes = new Array<ObjectBox>(partCount);
      for (let i = 0; i < partCount; i++) {
        boxes[i] = {
          x0: 0,
          x1: 0,
          y0: 0,
          y1: 0,
          z0: 0,
          z1: 0,
          piece: 0,
          tx0: 0,
          tx1: -1,
          tz0: 0,
          tz1: -1,
          marked: false,
        };
      }
      this.boxes.set(o.id, boxes);
    }

    const rootR = quatMatrix(o.rot, this.rootRot);
    const pieces = o.pieces;
    if (compiled.hasMovingPieces && pieces?.length) {
      while (this.pieceRots.length < pieces.length) this.pieceRots.push(new Float64Array(9));
      for (let k = 0; k < pieces.length; k++) {
        quatMatrix(pieces[k].rot, this.pieceRots[k]);
      }
    }

    const rootPos = o.pos;
    for (let i = 0; i < partCount; i++) {
      const part = parts[i];
      const pose = part.piece > 0 ? pieces?.[part.piece - 1] : undefined;
      const pos = pose ? pose.pos : rootPos;
      const R = pose ? this.pieceRots[part.piece - 1] : rootR;
      const cx = pos[0] + R[0] * part.atX + R[1] * part.atY + R[2] * part.atZ;
      const cy = pos[1] + R[3] * part.atX + R[4] * part.atY + R[5] * part.atZ;
      const cz = pos[2] + R[6] * part.atX + R[7] * part.atY + R[8] * part.atZ;
      const ex = Math.abs(R[0] * part.ux + R[1] * part.uy + R[2] * part.uz) +
        Math.abs(R[0] * part.vx + R[1] * part.vy + R[2] * part.vz) +
        Math.abs(R[0] * part.wx + R[1] * part.wy + R[2] * part.wz);
      const ey = Math.abs(R[3] * part.ux + R[4] * part.uy + R[5] * part.uz) +
        Math.abs(R[3] * part.vx + R[4] * part.vy + R[5] * part.vz) +
        Math.abs(R[3] * part.wx + R[4] * part.wy + R[5] * part.wz);
      const ez = Math.abs(R[6] * part.ux + R[7] * part.uy + R[8] * part.uz) +
        Math.abs(R[6] * part.vx + R[7] * part.vy + R[8] * part.vz) +
        Math.abs(R[6] * part.wx + R[7] * part.wy + R[8] * part.wz);
      const box = boxes[i];
      box.x0 = cx - ex;
      box.x1 = cx + ex;
      box.y0 = cy - ey;
      box.y1 = cy + ey;
      box.z0 = cz - ez;
      box.z1 = cz + ez;
      box.piece = part.piece;
    }

    const world = this.world;
    const { sizeX, sizeZ } = world;
    if (!compiled.hasMovingPieces) {
      for (let i = 0; i < partCount; i++) assignSpan(boxes[i]);
    } else {
      const taken = this.takenScratch;
      taken.clear();
      for (let i = 0; i < partCount; i++) {
        const box = boxes[i];
        if (box.piece) continue;
        assignSpan(box);
        for (let tz = box.tz0; tz <= box.tz1; tz++) {
          const row = tz * sizeX;
          for (let tx = box.tx0; tx <= box.tx1; tx++) taken.add(row + tx);
        }
      }
      for (let i = 0; i < partCount; i++) {
        const box = boxes[i];
        if (!box.piece) continue;
        const y = Math.floor(box.y0 + 0.5);
        assignSpan(
          box,
          (tx, tz) =>
            taken.has(tz * sizeX + tx) ||
            (world.inBounds(tx, y, tz) && solid(world.get(tx, y, tz))),
        );
      }
    }

    const newKeys = this.keysScratch;
    newKeys.clear();
    for (let i = 0; i < partCount; i++) {
      const box = boxes[i];
      const tx0 = Math.max(0, box.tx0);
      const tx1 = Math.min(sizeX - 1, box.tx1);
      const tz0 = Math.max(0, box.tz0);
      const tz1 = Math.min(sizeZ - 1, box.tz1);
      for (let tz = tz0; tz <= tz1; tz++) {
        const row = tz * sizeX;
        for (let tx = tx0; tx <= tx1; tx++) newKeys.add(row + tx);
      }
    }

    const oldKeys = this.tiles.get(o.id);
    if (oldKeys && oldKeys.length === newKeys.size) {
      let unchanged = true;
      for (let i = 0; i < oldKeys.length; i++) {
        if (!newKeys.has(oldKeys[i])) {
          unchanged = false;
          break;
        }
      }
      if (unchanged) {
        for (let i = 0; i < oldKeys.length; i++) this.column(oldKeys[i]);
        return;
      }
    }

    if (oldKeys) {
      for (let i = 0; i < oldKeys.length; i++) {
        const key = oldKeys[i];
        if (newKeys.has(key)) continue;
        const ids = this.columns.get(key);
        if (!ids) continue;
        const idx = ids.indexOf(o.id);
        if (idx >= 0) ids.splice(idx, 1);
        if (!ids.length) this.columns.delete(key);
        this.column(key);
      }
    }

    const storedKeys: number[] = [];
    for (const key of newKeys) {
      storedKeys.push(key);
      let ids = this.columns.get(key);
      if (!ids) {
        ids = [o.id];
        this.columns.set(key, ids);
      } else if (!ids.includes(o.id)) {
        ids.push(o.id);
      }
      this.column(key);
    }
    this.tiles.set(o.id, storedKeys);
  }

  refresh(x: number, z: number) {
    const world = this.world;
    if (!world.inColumn(x, z)) return;
    this.column(z * world.sizeX + x);
  }

  private highestY(id: number): number {
    let maxY = -Infinity;
    for (const box of this.boxes.get(id) ?? []) {
      if (box.y1 > maxY) maxY = box.y1;
    }
    return maxY;
  }

  private clear(o: WorldObject) {
    const keys = this.tiles.get(o.id);
    this.tiles.delete(o.id);
    this.boxes.delete(o.id);
    if (!keys) return;
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const ids = this.columns.get(key);
      if (!ids) continue;
      const idx = ids.indexOf(o.id);
      if (idx >= 0) ids.splice(idx, 1);
      if (!ids.length) this.columns.delete(key);
      this.column(key);
    }
  }

  private column(key: number) {
    const world = this.world;
    const ids = this.columns.get(key);
    if (!ids?.length) {
      world.objectAt[key] = 0;
      world.objSolid[key] = 0;
      world.objLift[key] = 0;
      return;
    }
    const tx = key % world.sizeX;
    const tz = Math.floor(key / world.sizeX);
    let lift = -Infinity;
    let topId = ids[0];
    let loose = false;
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      const obj = this.get(id);
      const objBoxes = this.boxes.get(id);
      if (!objBoxes) continue;
      for (let j = 0; j < objBoxes.length; j++) {
        const box = objBoxes[j];
        if (tx < box.tx0 || tx > box.tx1 || tz < box.tz0 || tz > box.tz1) continue;
        const floor = world.floorBelow(tx, tz, Math.floor(box.y0 + 0.01));
        const ground = (floor < 0 ? world.top[key] : floor) + 1;
        if (box.y0 - ground >= WALK_UNDER_HEADROOM || box.y1 <= ground) continue;
        const height = box.y1 - ground;
        if (height > lift) {
          lift = height;
          topId = id;
        }
        if (height > FLAT_LIFT_THRESHOLD && obj && (box.piece || !this.steady(obj))) {
          loose = true;
        }
      }
    }
    world.objectAt[key] = topId;
    world.objSolid[key] = lift > 1 || loose ? 1 : 0;
    world.objLift[key] = lift > FLAT_LIFT_THRESHOLD && lift <= 1 ? lift : 0;
  }
}

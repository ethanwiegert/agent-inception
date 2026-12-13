import { identity, mat4, rotateX, rotateY, scale, translate } from "../math.ts";
import {
  type CatalogLookup,
  type DesignContent,
  deviceKind,
  type Rig,
  rigOf,
  type Vec3,
} from "../sim/catalog_types.ts";
import type { Objects } from "../sim/objects.ts";
import type { Props } from "../sim/props.ts";
import { CROP_STRIDE } from "../sim/protocol.ts";
import { hash2 } from "../sim/rng.ts";
import { deviceOn } from "../sim/signals.ts";
import type { World } from "../sim/world.ts";
import type { BodyPose } from "../simclient.ts";
import { ANCHOR, materialRgb, meshDesign } from "./designs.ts";
import type { InstanceBatch, MeshLibrary } from "./meshes.ts";

const SURFACE_DROP = 0.12;
const LEVER_SWING = 0.6;
const PLATE_SINK = 0.03;
const DEG_TO_RAD = Math.PI / 180;

const rigCache = new WeakMap<DesignContent, Rig>();

function cachedRig(design: DesignContent): Rig {
  let cached = rigCache.get(design);
  if (!cached) {
    cached = rigOf(design);
    rigCache.set(design, cached);
  }
  return cached;
}

const movesAlone = (part: string) => part === "lever" || part === "plate";

interface MovablePartMeta {
  index: number;
  piece: number;
  isLever: boolean;
  turnRad: number;
  pivot: Vec3;
}

interface ObjectDesignMeta {
  hasTether: boolean;
  lampsByPiece: number[][];
  movablesByPiece: MovablePartMeta[][];
}

const objectMetaCache = new WeakMap<DesignContent, ObjectDesignMeta>();

function cachedObjectMeta(design: DesignContent): ObjectDesignMeta {
  let meta = objectMetaCache.get(design);
  if (meta) return meta;
  const pieceOf = cachedRig(design).pieceOf;
  const lampsByPiece: number[][] = [];
  const movablesByPiece: MovablePartMeta[][] = [];
  let hasTether = false;
  for (let i = 0; i < design.parts.length; i++) {
    const part = design.parts[i];
    const piece = pieceOf[i];
    if (part.part === "tether") hasTether = true;
    if (deviceKind(part.part) === "lamp") {
      (lampsByPiece[piece] ??= []).push(i);
    }
    if (movesAlone(part.part)) {
      const isLever = part.part === "lever";
      const turnRad = part.turn * DEG_TO_RAD;
      const cosTilt = Math.cos(part.tilt * DEG_TO_RAD);
      const sinTilt = Math.sin(part.tilt * DEG_TO_RAD);
      const halfH = part.size[1] / 2;
      const pivot: Vec3 = isLever
        ? [
          part.at[0] - Math.sin(turnRad) * sinTilt * halfH,
          part.at[1] - cosTilt * halfH,
          part.at[2] - Math.cos(turnRad) * sinTilt * halfH,
        ]
        : [part.at[0], part.at[1], part.at[2]];
      (movablesByPiece[piece] ??= []).push({ index: i, piece, isLever, turnRad, pivot });
    }
  }
  meta = { hasTether, lampsByPiece, movablesByPiece };
  objectMetaCache.set(design, meta);
  return meta;
}

export class FloraModels {
  private ids = new Map<number, number>();
  private still = new Map<number, number>();
  private loose = new Map<string, number>();
  private rope = -2;
  private catalog: CatalogLookup | null = null;

  constructor(private lib: MeshLibrary) {}

  ropeTemplate(): number {
    if (this.rope !== -2) return this.rope;
    this.rope = this.lib.define(
      "tether-rope",
      (b) =>
        b.cylinder(
          null,
          0.035,
          0.035,
          1,
          { color: materialRgb("#9b7a4c"), rough: 0.86 },
          { segments: 6 },
        ),
      (b) =>
        b.cylinder(
          null,
          0.035,
          0.035,
          1,
          { color: materialRgb("#9b7a4c"), rough: 0.86 },
          { segments: 4 },
        ),
    );
    return this.rope;
  }

  template(catalog: CatalogLookup, design: number): number {
    if (catalog !== this.catalog) this.resetCatalog(catalog);
    let id = this.ids.get(design);
    if (id !== undefined) return id;
    const entry = catalog.get(design);
    id = -1;
    if (entry?.kind === "design") {
      const content = entry.content as DesignContent;
      id = this.lib.define(
        `design:${design}`,
        (b) => meshDesign(b, catalog, content, { role: null }),
        (b) => meshDesign(b, catalog, content, { role: null, low: true }),
      );
    }
    this.ids.set(design, id);
    return id;
  }

  stillTemplate(catalog: CatalogLookup, design: number, piece = 0): number {
    if (catalog !== this.catalog) this.resetCatalog(catalog);
    const key = design * 16 + piece;
    let id = this.still.get(key);
    if (id !== undefined) return id;
    const entry = catalog.get(design);
    id = -1;
    if (entry?.kind === "design") {
      const content = entry.content as DesignContent;
      const pieceOf = cachedRig(content).pieceOf;
      id = this.lib.define(
        `object:${design}:${piece}`,
        (b) =>
          meshDesign(b, catalog, content, {
            only: (p, i) => pieceOf[i] === piece && !movesAlone(p.part),
            sway: false,
          }),
        (b) =>
          meshDesign(b, catalog, content, {
            only: (p, i) => pieceOf[i] === piece && !movesAlone(p.part),
            sway: false,
            low: true,
          }),
      );
    }
    this.still.set(key, id);
    return id;
  }

  partTemplate(catalog: CatalogLookup, design: number, part: number, pivot: Vec3): number {
    if (catalog !== this.catalog) this.resetCatalog(catalog);
    const key = `${design}:${part}`;
    let id = this.loose.get(key);
    if (id !== undefined) return id;
    const entry = catalog.get(design);
    id = -1;
    if (entry?.kind === "design") {
      const content = entry.content as DesignContent;
      id = this.lib.define(
        `part:${key}`,
        (b) =>
          meshDesign(b, catalog, content, {
            only: (_, i) => i === part,
            sway: false,
            origin: pivot,
          }),
      );
    }
    this.loose.set(key, id);
    return id;
  }

  private resetCatalog(catalog: CatalogLookup) {
    this.catalog = catalog;
    this.ids.clear();
    this.still.clear();
    this.loose.clear();
  }
}

const transformMat = mat4();

export class CropLooks {
  blades = new Float32Array(0);
  version = 0;
  parts: number[] = [];
  private seenCropsVersion = -1;
  private seenCatalogVersion = -1;

  update(crops: Float32Array, cropsVersion: number, catalog: CatalogLookup): boolean {
    if (cropsVersion === this.seenCropsVersion && catalog.version === this.seenCatalogVersion) {
      return false;
    }
    this.seenCropsVersion = cropsVersion;
    this.seenCatalogVersion = catalog.version;
    const count = crops.length / CROP_STRIDE;
    const bladeIndices: number[] = [];
    this.parts = [];
    for (let i = 0; i < count; i++) {
      const entry = catalog.get(crops[i * CROP_STRIDE + 7]);
      const design = entry?.kind === "design" ? entry.content as DesignContent : null;
      if (!design || design.look === "blades" || !design.parts.length) bladeIndices.push(i);
      else this.parts.push(i);
    }
    this.blades = new Float32Array(bladeIndices.length * CROP_STRIDE);
    for (let j = 0; j < bladeIndices.length; j++) {
      const i = bladeIndices[j];
      this.blades.set(crops.subarray(i * CROP_STRIDE, (i + 1) * CROP_STRIDE), j * CROP_STRIDE);
    }
    this.version++;
    return true;
  }

  growing(crops: Float32Array, age: number): boolean {
    for (let k = 0; k < this.parts.length; k++) {
      if (cropGrowth(crops, this.parts[k], age) < 1) return true;
    }
    return false;
  }
}

function cropGrowth(crops: Float32Array, index: number, age: number): number {
  const planted = crops[index * CROP_STRIDE + 3];
  const grow = crops[index * CROP_STRIDE + 6];
  return grow ? Math.min(1, Math.max(0, (age - planted) / grow)) : 1;
}

export function buildProps(
  props: Props,
  world: World,
  tick: number,
  out: InstanceBatch,
  small: InstanceBatch,
  models: FloraModels,
  crops?: { data: Float32Array; looks: CropLooks; age: number },
) {
  out.clear();
  small.clear();
  if (crops) {
    const { data, looks, age } = crops;
    for (let p = 0; p < looks.parts.length; p++) {
      const i = looks.parts[p];
      const offset = i * CROP_STRIDE;
      const tid = models.template(props.catalog, data[offset + 7]);
      if (tid < 0) continue;
      const size = 0.15 + 0.85 * cropGrowth(data, i, age);
      identity(transformMat);
      translate(transformMat, data[offset] + 0.5, data[offset + 1], data[offset + 2] + 0.5);
      rotateY(transformMat, hash2(data[offset], data[offset + 2], 4) * Math.PI * 2);
      scale(transformMat, size, size, size);
      out.add(tid, transformMat, 1, 1, 1, 1);
    }
  }
  const width = world.sizeX;
  for (const [key, prop] of props.map) {
    const info = props.info(prop);
    if (!info) continue;
    const tid = models.template(props.catalog, prop.design);
    if (tid < 0) continue;
    const tx = key % width;
    const tz = Math.floor(key / width);
    const jx = hash2(tx, tz, 1) - 0.5;
    const jz = hash2(tx, tz, 2) - 0.5;
    const big = info.solid;
    const x = tx + 0.5 + jx * (big ? 0.3 : 0.5);
    const z = tz + 0.5 + jz * (big ? 0.3 : 0.5);
    const water = world.waterTop[key];
    const y = info.floats && water >= 0
      ? water + 1 - SURFACE_DROP
      : world.surfaceY(x, z) - (big ? 0.15 : 0.02);
    const size = (0.85 + hash2(tx, tz, 3) * 0.3) * (0.15 + 0.85 * props.growth(prop, tick));
    const tall = 0.9 + hash2(tx, tz, 5) * 0.25;
    identity(transformMat);
    translate(transformMat, x, y, z);
    rotateY(transformMat, hash2(tx, tz, 4) * Math.PI * 2);
    scale(transformMat, size, size * (big ? tall : 1), size);
    (info.small ? small : out).add(tid, transformMat, 1, 1, 1, 1);
  }
}

export function buildObjects(
  objects: Objects,
  poses: Map<number, BodyPose>,
  out: InstanceBatch,
  models: FloraModels,
) {
  for (let oi = 0; oi < objects.list.length; oi++) {
    const obj = objects.list[oi];
    const design = objects.design(obj);
    if (!design) continue;
    const meta = cachedObjectMeta(design);
    const pieceCount = obj.pieces?.length ?? 0;
    const hasTether = Boolean(obj.anchor) && meta.hasTether;
    for (let k = 0; k <= pieceCount; k++) {
      const pose = poses.get(obj.id * 16 + k);
      if (!pose) continue;
      const lampIndices = meta.lampsByPiece[k];
      let lit = 0;
      if (lampIndices) {
        for (let li = 0; li < lampIndices.length; li++) {
          if (deviceOn(obj, lampIndices[li], "lamp")) lit++;
        }
      }
      addPose(
        out,
        pose,
        models.stillTemplate(objects.catalog, obj.design, k),
        lampIndices && !lit ? -1 : 1,
      );
      if (k === 0 && hasTether && obj.anchor) {
        addTetherRope(out, models.ropeTemplate(), obj.anchor, pose);
      }
      const movables = meta.movablesByPiece[k];
      if (!movables) continue;
      for (let mi = 0; mi < movables.length; mi++) {
        const m = movables[mi];
        const active = deviceOn(obj, m.index, m.isLever ? "lever" : "plate");
        const tid = models.partTemplate(objects.catalog, obj.design, m.index, m.pivot);
        if (tid < 0) continue;
        writePoseMatrix(pose);
        translate(
          transformMat,
          m.pivot[0],
          m.pivot[1] - (!m.isLever && active ? PLATE_SINK : 0),
          m.pivot[2],
        );
        if (m.isLever) {
          rotateY(transformMat, m.turnRad);
          rotateX(transformMat, active ? LEVER_SWING : -LEVER_SWING);
          rotateY(transformMat, -m.turnRad);
        }
        out.add(tid, transformMat, 1, 1, 1, 1);
      }
    }
  }
}

const ropePoints = new Float32Array(15);
const ropeMat = mat4();

function addTetherRope(out: InstanceBatch, tid: number, anchor: Vec3, pose: BodyPose) {
  if (tid < 0) return;
  const endX = pose.pos[0] + 0.5;
  const endY = pose.pos[1] + 0.42;
  const endZ = pose.pos[2] + 0.5;
  const dx = endX - anchor[0];
  const dy = endY - anchor[1];
  const dz = endZ - anchor[2];
  const length = Math.hypot(dx, dy, dz);
  if (length < 0.05) return;
  const sag = Math.min(0.55, 0.08 * length + 0.04);
  for (let i = 0; i <= 4; i++) {
    const t = i / 4;
    ropePoints[i * 3] = anchor[0] + dx * t;
    ropePoints[i * 3 + 1] = anchor[1] + dy * t - sag * 4 * t * (1 - t);
    ropePoints[i * 3 + 2] = anchor[2] + dz * t;
  }
  for (let i = 0; i < 4; i++) {
    const a = i * 3;
    const b = a + 3;
    const sx = ropePoints[b] - ropePoints[a];
    const sy = ropePoints[b + 1] - ropePoints[a + 1];
    const sz = ropePoints[b + 2] - ropePoints[a + 2];
    const len = Math.hypot(sx, sy, sz);
    if (len < 0.01) continue;
    const ux = sx / len;
    const uy = sy / len;
    const uz = sz / len;
    let xx = -uz;
    let xy = 0;
    let xz = ux;
    let xl = Math.hypot(xx, xz);
    if (xl < 0.01) {
      xx = 1;
      xy = 0;
      xz = 0;
      xl = 1;
    }
    xx /= xl;
    xy /= xl;
    xz /= xl;
    const zx = uy * xz - uz * xy;
    const zy = uz * xx - ux * xz;
    const zz = ux * xy - uy * xx;
    ropeMat[0] = xx;
    ropeMat[1] = xy;
    ropeMat[2] = xz;
    ropeMat[3] = 0;
    ropeMat[4] = ux * len;
    ropeMat[5] = uy * len;
    ropeMat[6] = uz * len;
    ropeMat[7] = 0;
    ropeMat[8] = zx;
    ropeMat[9] = zy;
    ropeMat[10] = zz;
    ropeMat[11] = 0;
    ropeMat[12] = ropePoints[a];
    ropeMat[13] = ropePoints[a + 1];
    ropeMat[14] = ropePoints[a + 2];
    ropeMat[15] = 1;
    out.add(tid, ropeMat, 1, 1, 1, 1);
  }
}

function writePoseMatrix(pose: BodyPose) {
  const [x, y, z, w] = pose.rot;
  transformMat[0] = 1 - 2 * (y * y + z * z);
  transformMat[1] = 2 * (x * y + z * w);
  transformMat[2] = 2 * (x * z - y * w);
  transformMat[3] = 0;
  transformMat[4] = 2 * (x * y - z * w);
  transformMat[5] = 1 - 2 * (x * x + z * z);
  transformMat[6] = 2 * (y * z + x * w);
  transformMat[7] = 0;
  transformMat[8] = 2 * (x * z + y * w);
  transformMat[9] = 2 * (y * z - x * w);
  transformMat[10] = 1 - 2 * (x * x + y * y);
  transformMat[11] = 0;
  transformMat[12] = pose.pos[0];
  transformMat[13] = pose.pos[1];
  transformMat[14] = pose.pos[2];
  transformMat[15] = 1;
}

function addPose(out: InstanceBatch, pose: BodyPose, tid: number, lit = 1) {
  if (tid < 0) return;
  writePoseMatrix(pose);
  translate(transformMat, ANCHOR[0], ANCHOR[1], ANCHOR[2]);
  out.add(tid, transformMat, 1, 1, 1, lit);
}

export function anyGrowing(props: Props, tick: number): boolean {
  for (const prop of props.map.values()) {
    if (props.growth(prop, tick) < 1) return true;
  }
  return false;
}

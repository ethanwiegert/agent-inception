import type { BlockRegistry } from "./blocks.ts";
import {
  type CatalogLookup,
  type DesignContent,
  deviceKind,
  type MaterialContent,
} from "./catalog_types.ts";
import { smoothstep } from "./noise.ts";
import type { WorldObject } from "./objects.ts";
import { type Quat, wornPos, yawQuat } from "./physics_math.ts";
import { poseBoxes } from "./physics_shapes.ts";
import { NEIGHBOR6_OFFSETS, solid, type World } from "./world.ts";

export const LIGHT_CHUNK = 16;
export const LAMP_REACH = 8;
export const FLAME_REACH = 7;
export const FIRE_REACH = 6;
export const FIRE_COLOR: [number, number, number] = [1, 0.42, 0.12];

const GLOW_REACH_PER_UNIT = 5;
const DISTANCE_FALLOFF_EXPONENT = 1.6;
const CHUNK_SHIFT = 4;
const CHUNK_MASK = LIGHT_CHUNK - 1;
const CHUNK_CELLS = LIGHT_CHUNK * LIGHT_CHUNK * LIGHT_CHUNK;
const POSITION_EPSILON = 0.02;

export interface LightSource {
  key: string;
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
  reach: number;
  flicker: number;
}

const STEP_DELTAS: [number, number, number][] = [];
const STEP_COSTS: number[] = [];
const STEP_VIAS: [number, number, number][][] = [];
const COST_BY_MANHATTAN = [0, 10, 14, 17];

for (let dz = -1; dz <= 1; dz++) {
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const manhattan = Math.abs(dx) + Math.abs(dy) + Math.abs(dz);
      if (!manhattan) continue;
      const vias: [number, number, number][] = [];
      for (let mask = 1; mask < 7; mask++) {
        const vx = mask & 1 ? dx : 0;
        const vy = mask & 2 ? dy : 0;
        const vz = mask & 4 ? dz : 0;
        const k = Math.abs(vx) + Math.abs(vy) + Math.abs(vz);
        if (k && k < manhattan && !vias.some((u) => u[0] === vx && u[1] === vy && u[2] === vz)) {
          vias.push([vx, vy, vz]);
        }
      }
      STEP_DELTAS.push([dx, dy, dz]);
      STEP_COSTS.push(COST_BY_MANHATTAN[manhattan]);
      STEP_VIAS.push(vias);
    }
  }
}

interface StepTable {
  offset: Int32Array;
  cost: Int32Array;
  viaStart: Int32Array;
  via: Int32Array;
}

const stepTables = new Map<number, StepTable>();

function stepTable(pitch: number): StepTable {
  let table = stepTables.get(pitch);
  if (table) return table;
  const at = ([x, y, z]: [number, number, number]) => (z * pitch + y) * pitch + x;
  const viaList: number[] = [];
  const viaStart = new Int32Array(27);
  for (let i = 0; i < STEP_VIAS.length; i++) {
    viaStart[i] = viaList.length;
    for (const v of STEP_VIAS[i]) viaList.push(at(v));
  }
  viaStart[26] = viaList.length;
  table = {
    offset: Int32Array.from(STEP_DELTAS.map(at)),
    cost: Int32Array.from(STEP_COSTS),
    viaStart,
    via: Int32Array.from(viaList),
  };
  stepTables.set(pitch, table);
  return table;
}

function encodeLightByte(intensity: number): number {
  return Math.round(Math.sqrt(Math.min(1, intensity)) * 255);
}

function hasNonZeroByte(data: Uint8Array): boolean {
  for (let i = 0; i < data.length; i++) {
    if (data[i]) return true;
  }
  return false;
}

export class LightField {
  readonly chunks = new Map<number, Uint8Array<ArrayBuffer>>();
  readonly changed = new Set<number>();
  version = 0;
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  private readonly sources = new Map<string, LightSource>();
  private dirty = new Set<number>();
  private readonly seenScratch = new Set<string>();
  private dist = new Uint16Array(0);
  private stamp = new Uint32Array(0);
  private open = new Uint8Array(0);
  private generation = 0;
  private readonly buckets: number[][] = [];

  constructor(readonly world: World) {
    this.cx = Math.ceil(world.sizeX / LIGHT_CHUNK);
    this.cy = Math.ceil(world.sizeY / LIGHT_CHUNK);
    this.cz = Math.ceil(world.sizeZ / LIGHT_CHUNK);
  }

  get lit(): boolean {
    return this.sources.size > 0;
  }

  blockChanged(x: number, y: number, z: number) {
    for (const source of this.sources.values()) {
      const reach = source.reach + 1;
      if (
        Math.abs(source.x - x - 0.5) <= reach &&
        Math.abs(source.y - y - 0.5) <= reach &&
        Math.abs(source.z - z - 0.5) <= reach
      ) {
        this.markSource(source);
      }
    }
  }

  update(sources: LightSource[]): boolean {
    const seen = this.seenScratch;
    seen.clear();
    for (let i = 0; i < sources.length; i++) {
      const source = sources[i];
      seen.add(source.key);
      const prev = this.sources.get(source.key);
      if (
        prev &&
        Math.abs(prev.x - source.x) < POSITION_EPSILON &&
        Math.abs(prev.y - source.y) < POSITION_EPSILON &&
        Math.abs(prev.z - source.z) < POSITION_EPSILON &&
        prev.r === source.r &&
        prev.g === source.g &&
        prev.b === source.b &&
        prev.reach === source.reach &&
        prev.flicker === source.flicker
      ) {
        continue;
      }
      if (prev) this.markSource(prev);
      this.markSource(source);
      this.sources.set(source.key, source);
    }
    for (const [key, source] of this.sources) {
      if (!seen.has(key)) {
        this.markSource(source);
        this.sources.delete(key);
      }
    }
    if (!this.dirty.size) return false;
    const dirty = this.dirty;
    this.dirty = new Set();
    for (const chunkId of dirty) this.chunks.get(chunkId)?.fill(0);
    for (const source of this.sources.values()) {
      if (this.touches(source, dirty)) this.flood(source, dirty);
    }
    for (const chunkId of dirty) {
      const data = this.chunks.get(chunkId);
      if (data && !hasNonZeroByte(data)) this.chunks.delete(chunkId);
      this.changed.add(chunkId);
    }
    this.version++;
    return true;
  }

  at(x: number, y: number, z: number): number {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    if (!this.world.inBounds(ix, iy, iz)) return 0;
    const data = this.chunks.get(this.chunkOf(ix, iy, iz));
    if (!data) return 0;
    const offset = this.cellOf(ix, iy, iz) * 4;
    const peak = Math.max(data[offset], data[offset + 1], data[offset + 2]) / 255;
    return peak * peak;
  }

  chunkOf(x: number, y: number, z: number): number {
    return ((z >> CHUNK_SHIFT) * this.cy + (y >> CHUNK_SHIFT)) * this.cx + (x >> CHUNK_SHIFT);
  }

  chunkOrigin(chunkId: number): [number, number, number] {
    return [
      (chunkId % this.cx) * LIGHT_CHUNK,
      (Math.floor(chunkId / this.cx) % this.cy) * LIGHT_CHUNK,
      Math.floor(chunkId / (this.cx * this.cy)) * LIGHT_CHUNK,
    ];
  }

  private cellOf(x: number, y: number, z: number): number {
    return (((z & CHUNK_MASK) << CHUNK_SHIFT) + (y & CHUNK_MASK)) * LIGHT_CHUNK + (x & CHUNK_MASK);
  }

  private markSource(source: LightSource) {
    const reach = Math.ceil(source.reach);
    const sx = Math.floor(source.x);
    const sy = Math.floor(source.y);
    const sz = Math.floor(source.z);
    const x0 = sx - reach;
    const x1 = sx + reach;
    const z0 = sz - reach;
    const z1 = sz + reach;
    const world = this.world;
    if (x1 < 0 || z1 < 0 || x0 >= world.sizeX || z0 >= world.sizeZ) return;
    const cx0 = Math.max(0, x0 >> CHUNK_SHIFT);
    const cx1 = Math.min(this.cx - 1, x1 >> CHUNK_SHIFT);
    const cy0 = Math.max(0, (sy - reach) >> CHUNK_SHIFT);
    const cy1 = Math.min(this.cy - 1, (sy + reach) >> CHUNK_SHIFT);
    const cz0 = Math.max(0, z0 >> CHUNK_SHIFT);
    const cz1 = Math.min(this.cz - 1, z1 >> CHUNK_SHIFT);
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        const base = (cz * this.cy + cy) * this.cx;
        for (let cx = cx0; cx <= cx1; cx++) this.dirty.add(base + cx);
      }
    }
  }

  private touches(source: LightSource, dirty: Set<number>): boolean {
    const reach = Math.ceil(source.reach);
    const sx = Math.floor(source.x);
    const sy = Math.floor(source.y);
    const sz = Math.floor(source.z);
    const x0 = sx - reach;
    const x1 = sx + reach;
    const y0 = sy - reach;
    const y1 = sy + reach;
    const z0 = sz - reach;
    const z1 = sz + reach;
    for (const chunkId of dirty) {
      const ox = (chunkId % this.cx) * LIGHT_CHUNK;
      const oy = (Math.floor(chunkId / this.cx) % this.cy) * LIGHT_CHUNK;
      const oz = Math.floor(chunkId / (this.cx * this.cy)) * LIGHT_CHUNK;
      if (
        x1 >= ox && x0 < ox + LIGHT_CHUNK &&
        y1 >= oy && y0 < oy + LIGHT_CHUNK &&
        z1 >= oz && z0 < oz + LIGHT_CHUNK
      ) {
        return true;
      }
    }
    return false;
  }

  private flood(source: LightSource, dirty: Set<number>) {
    const world = this.world;
    const { sizeX, sizeY, sizeZ, blocks } = world;
    const plane = sizeX * sizeZ;
    const reach = Math.ceil(source.reach);
    const pitch = 2 * reach + 3;
    const pitch2 = pitch * pitch;
    const total = pitch2 * pitch;
    if (this.dist.length < total) {
      this.dist = new Uint16Array(total);
      this.stamp = new Uint32Array(total);
      this.open = new Uint8Array(total);
      this.generation = 0;
    }
    const gen = ++this.generation;
    const dist = this.dist;
    const stamp = this.stamp;
    const open = this.open;
    open.fill(0, 0, total);

    const sx = Math.floor(source.x);
    const sy = Math.floor(source.y);
    const sz = Math.floor(source.z);
    const ox = sx - reach - 1;
    const oy = sy - reach - 1;
    const oz = sz - reach - 1;

    const lx0 = Math.max(1, -ox);
    const lx1 = Math.min(pitch - 2, sizeX - 1 - ox);
    const ly0 = Math.max(1, -oy);
    const ly1 = Math.min(pitch - 2, sizeY - 1 - oy);
    const lz0 = Math.max(1, -oz);
    const lz1 = Math.min(pitch - 2, sizeZ - 1 - oz);
    for (let lz = lz0; lz <= lz1; lz++) {
      const zRow = (oz + lz) * sizeX + ox;
      const localZ = lz * pitch2;
      for (let ly = ly0; ly <= ly1; ly++) {
        const worldBase = (oy + ly) * plane + zRow;
        const localBase = localZ + ly * pitch;
        for (let lx = lx0; lx <= lx1; lx++) {
          if (!solid(blocks[worldBase + lx])) open[localBase + lx] = 1;
        }
      }
    }

    const start = ((reach + 1) * pitch + reach + 1) * pitch + reach + 1;
    open[start] = 1;
    const maxDist = Math.floor(source.reach * 10);
    const buckets = this.buckets;
    for (let i = 0; i <= maxDist; i++) {
      let b = buckets[i];
      if (!b) buckets[i] = b = [];
      b.length = 0;
    }
    stamp[start] = gen;
    dist[start] = 0;
    buckets[0].push(start);

    const { offset, cost, viaStart, via } = stepTable(pitch);
    const invReach = 1 / (source.reach * 10);
    let lastChunk = -1;
    let chunkData: Uint8Array<ArrayBuffer> | null = null;

    for (let d = 0; d <= maxDist; d++) {
      const bucket = buckets[d];
      const bucketLen = bucket.length;
      if (!bucketLen) continue;
      const falloff = Math.pow(Math.max(0, 1 - d * invReach), DISTANCE_FALLOFF_EXPONENT);
      const rb = encodeLightByte(source.r * falloff);
      const gb = encodeLightByte(source.g * falloff);
      const bb = encodeLightByte(source.b * falloff);
      const ab = encodeLightByte(source.flicker * falloff);

      for (let q = 0; q < bucketLen; q++) {
        const cell = bucket[q];
        if (dist[cell] !== d) continue;
        const lz = Math.floor(cell / pitch2);
        const rem = cell - lz * pitch2;
        const ly = Math.floor(rem / pitch);
        const lx = rem - ly * pitch;
        const x = ox + lx;
        const y = oy + ly;
        const z = oz + lz;
        if (x < 0 || y < 0 || z < 0 || x >= sizeX || y >= sizeY || z >= sizeZ) continue;

        const chunkId = this.chunkOf(x, y, z);
        if (chunkId !== lastChunk) {
          if (dirty.has(chunkId)) {
            chunkData = this.chunks.get(chunkId) ?? null;
            if (!chunkData) {
              chunkData = new Uint8Array(CHUNK_CELLS * 4);
              this.chunks.set(chunkId, chunkData);
            }
          } else {
            chunkData = null;
          }
          lastChunk = chunkId;
        }
        if (chunkData) {
          const idx = this.cellOf(x, y, z) * 4;
          if (rb > chunkData[idx]) chunkData[idx] = rb;
          if (gb > chunkData[idx + 1]) chunkData[idx + 1] = gb;
          if (bb > chunkData[idx + 2]) chunkData[idx + 2] = bb;
          if (ab > chunkData[idx + 3]) chunkData[idx + 3] = ab;
        }

        if (!open[cell]) continue;
        for (let k = 0; k < 26; k++) {
          const nextDist = d + cost[k];
          if (nextDist > maxDist) continue;
          const next = cell + offset[k];
          if (stamp[next] === gen && dist[next] <= nextDist) continue;
          let squeezed = false;
          for (let v = viaStart[k], vEnd = viaStart[k + 1]; v < vEnd; v++) {
            if (!open[cell + via[v]]) {
              squeezed = true;
              break;
            }
          }
          if (squeezed) continue;
          stamp[next] = gen;
          dist[next] = nextDist;
          buckets[nextDist].push(next);
        }
      }
    }
  }
}

const srgbToLinear = (channel: number) => Math.pow(channel / 255, 2.2);

function hexToLinear(hex: string): [number, number, number] {
  const value = parseInt(hex.slice(1), 16);
  return [
    srgbToLinear(value >> 16),
    srgbToLinear((value >> 8) & 255),
    srgbToLinear(value & 255),
  ];
}

export interface LightInputs {
  catalog: CatalogLookup;
  objects: readonly WorldObject[];
  pose?: (o: WorldObject, piece: number) => { pos: [number, number, number]; rot: Quat } | null;
  agents?: readonly {
    id: number;
    x: number;
    y: number;
    z: number;
    yaw: number;
    body: number | null;
  }[];
  world: World;
  blocks: BlockRegistry;
  glowing: Iterable<number>;
  fires: Iterable<{ key: string; x: number; y: number; z: number }>;
}

export function deviceLit(o: WorldObject, part: number): boolean {
  return o.devices?.[part]?.on !== false;
}

export function designEmitsLight(catalog: CatalogLookup, design: DesignContent): boolean {
  return design.parts.some((part) => {
    const kind = deviceKind(part.part);
    if (kind === "lamp" || kind === "flame") return true;
    const material = catalog.byName(part.material)?.content as MaterialContent | undefined;
    return (material?.glows ?? 0) > 0;
  });
}

export function lightSources(input: LightInputs): LightSource[] {
  const out: LightSource[] = [];
  const materialOf = (name: string) =>
    input.catalog.byName(name)?.content as MaterialContent | undefined;

  const emitDesignLights = (
    prefix: string,
    design: DesignContent,
    boxes: number[][],
    isLit: (partIndex: number) => boolean,
  ) => {
    for (let i = 0; i < design.parts.length; i++) {
      const part = design.parts[i];
      const kind = deviceKind(part.part);
      const material = materialOf(part.material);
      const glows = material?.glows ?? 0;
      if (kind !== "lamp" && kind !== "flame" && !glows) continue;
      if ((kind === "lamp" || kind === "flame") && !isLit(i)) continue;
      const box = boxes[i];
      const x = (box[0] + box[1]) * 0.5;
      const y = (box[2] + box[3]) * 0.5;
      const z = (box[4] + box[5]) * 0.5;
      const key = `${prefix}:${i}`;
      if (kind === "flame") {
        const [r, g, b] = FIRE_COLOR;
        out.push({ key, x, y: box[3] - 0.1, z, r, g, b, reach: FLAME_REACH, flicker: 1 });
      } else if (kind === "lamp") {
        const [r, g, b] = hexToLinear(material?.color ?? "#ffffff");
        out.push({ key, x, y, z, r, g, b, reach: LAMP_REACH, flicker: 0 });
      } else {
        const [r, g, b] = hexToLinear(material!.color);
        out.push({
          key,
          x,
          y,
          z,
          r: r * glows,
          g: g * glows,
          b: b * glows,
          reach: 2 + GLOW_REACH_PER_UNIT * glows,
          flicker: 0,
        });
      }
    }
  };

  for (const obj of input.objects) {
    const entry = input.catalog.get(obj.design);
    if (entry?.kind !== "design") continue;
    const design = entry.content as DesignContent;
    if (!designEmitsLight(input.catalog, design)) continue;
    emitDesignLights(
      `o${obj.id}`,
      design,
      objectBoxes(input, obj, design),
      (i) => deviceLit(obj, i),
    );
  }

  for (const agent of input.agents ?? []) {
    const chosen = agent.body === null ? undefined : input.catalog.get(agent.body);
    let designEntry = chosen && input.catalog.current(chosen);
    if (
      designEntry?.kind !== "design" ||
      !(designEntry.content as DesignContent).parts.some((p) => p.role === "body")
    ) {
      const farmer = input.catalog.byName("farmer");
      designEntry = farmer && input.catalog.current(farmer);
    }
    if (designEntry?.kind !== "design") continue;
    const design = designEntry.content as DesignContent;
    if (!designEmitsLight(input.catalog, design)) continue;
    emitDesignLights(
      `a${agent.id}`,
      design,
      poseBoxes(design, wornPos(agent.x, agent.y, agent.z, agent.yaw), yawQuat(agent.yaw)),
      () => true,
    );
  }

  const world = input.world;
  const groups = new Map<
    number,
    { n: number; x: number; y: number; z: number; r: number; g: number; b: number; glows: number }
  >();
  const halfX = world.sizeX >> 1;
  const halfY = world.sizeY >> 1;
  const plane = world.sizeX * world.sizeZ;

  for (const index of input.glowing) {
    const x = index % world.sizeX;
    const z = Math.floor(index / world.sizeX) % world.sizeZ;
    const y = Math.floor(index / plane);
    const def = input.blocks.get(world.blocks[index]);
    if (!def?.glows) continue;
    let buried = true;
    for (let k = 0; k < NEIGHBOR6_OFFSETS.length; k++) {
      const [dx, dy, dz] = NEIGHBOR6_OFFSETS[k];
      if (!solid(world.get(x + dx, y + dy, z + dz))) {
        buried = false;
        break;
      }
    }
    if (buried) continue;
    const groupKey = ((z >> 1) * halfY + (y >> 1)) * halfX + (x >> 1);
    let group = groups.get(groupKey);
    if (!group) {
      group = { n: 0, x: 0, y: 0, z: 0, r: 0, g: 0, b: 0, glows: 0 };
      groups.set(groupKey, group);
    }
    const color = def.color;
    const glow = def.glows;
    group.n++;
    group.x += x;
    group.y += y;
    group.z += z;
    group.r = Math.max(group.r, srgbToLinear(color >> 16) * glow);
    group.g = Math.max(group.g, srgbToLinear((color >> 8) & 255) * glow);
    group.b = Math.max(group.b, srgbToLinear(color & 255) * glow);
    group.glows = Math.max(group.glows, glow);
  }

  for (const [groupKey, group] of groups) {
    out.push({
      key: `b${groupKey}`,
      x: Math.round(group.x / group.n) + 0.5,
      y: Math.round(group.y / group.n) + 0.5,
      z: Math.round(group.z / group.n) + 0.5,
      r: group.r,
      g: group.g,
      b: group.b,
      reach: 2 + GLOW_REACH_PER_UNIT * group.glows,
      flicker: 0,
    });
  }

  for (const fire of input.fires) {
    const [r, g, b] = FIRE_COLOR;
    out.push({
      key: `f${fire.key}`,
      x: fire.x,
      y: fire.y,
      z: fire.z,
      r,
      g,
      b,
      reach: FIRE_REACH,
      flicker: 1,
    });
  }
  return out;
}

function objectBoxes(input: LightInputs, o: WorldObject, design: DesignContent): number[][] {
  if (!input.pose) return poseBoxes(design, o.pos, o.rot, o.pieces);
  const root = input.pose(o, 0);
  if (!root) return poseBoxes(design, o.pos, o.rot, o.pieces);
  const pieces = o.pieces?.map((piece, k) => {
    const at = input.pose!(o, k + 1);
    return at ? { ...piece, pos: at.pos, rot: at.rot } : piece;
  });
  return poseBoxes(design, root.pos, root.rot, pieces);
}

export function glowingBlocks(world: World, blocks: BlockRegistry): Set<number> {
  const out = new Set<number>();
  const glowingMask = new Uint8Array(256);
  let hasGlowing = false;
  for (let id = 0; id < 256; id++) {
    if (blocks.get(id)?.glows) {
      glowingMask[id] = 1;
      hasGlowing = true;
    }
  }
  if (!hasGlowing) return out;
  const cells = world.blocks;
  for (let i = 0; i < cells.length; i++) {
    if (glowingMask[cells[i]]) out.add(i);
  }
  return out;
}

export function daylight(
  world: World,
  timeOfDay: number,
  clouds: number,
  x: number,
  y: number,
  z: number,
): number {
  const angle = (timeOfDay - 0.25) * Math.PI * 2;
  const sunX = Math.cos(angle) * 0.8;
  const sunY = Math.sin(angle);
  const sunZ = 0.45;
  const elevation = sunY / Math.hypot(sunX, sunY, sunZ);
  const sun = smoothstep(0, 0.25, elevation) * (1 - 0.45 * clouds);
  const openSky = world.heightAt(x, z) < Math.floor(y);
  return Math.max(0.03, sun) * (openSky ? 1 : 0.3);
}

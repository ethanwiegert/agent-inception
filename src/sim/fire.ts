import { AnimalMode } from "./animals.ts";
import type { DesignContent, MaterialContent } from "./catalog_types.ts";
import type { WorldObject } from "./objects.ts";
import { poseBoxes } from "./physics_shapes.ts";
import { plantInfo } from "./props.ts";
import { hash2 } from "./rng.ts";
import type { Agent, Sim } from "./sim.ts";
import { TICK_HZ } from "./time.ts";
import { Block, NEIGHBOR6_OFFSETS, solid } from "./world.ts";

export const FIRE_LIMITS = {
  burning: 64,
  perFire: 48,
  spreadTicks: TICK_HZ,
  spreadChance: 0.3,
  rain: 0.85,
  rainChance: 0.25,
} as const;

export type BurnKind = "block" | "plant" | "crop" | "object";

export interface Burning {
  kind: BurnKind;
  ref: number;
  started: number;
  until: number;
  fire: number;
}

export interface FireLine {
  id: number;
  by: string | null;
  lit: number;
  quiet: boolean;
}

export interface FireSave {
  burning: Burning[];
  lines: FireLine[];
}

export interface Target {
  kind: BurnKind;
  ref: number;
  name: string;
}

export type Box = [number, number, number, number, number, number];

function fireKey(kind: BurnKind, ref: number): string {
  return `${kind[0]}${ref}`;
}

export class Fire {
  readonly burning = new Map<string, Burning>();
  readonly lines = new Map<number, FireLine>();
  version = 0;
  private nextLine = 1;
  private readonly marked: number[] = [];

  constructor(private readonly sim: Sim) {}

  private designBurns(design: DesignContent): boolean {
    let burningVolume = 0;
    let totalVolume = 0;
    for (const part of design.parts) {
      const volume = part.size[0] * part.size[1] * part.size[2];
      const material = this.sim.catalog.byName(part.material)?.content as
        | MaterialContent
        | undefined;
      totalVolume += volume;
      if (material?.burns) burningVolume += volume;
    }
    return totalVolume > 0 && burningVolume * 2 > totalVolume;
  }

  refusal(target: Target): string | void {
    const sim = this.sim;
    const world = sim.world;
    if (this.burning.has(fireKey(target.kind, target.ref))) {
      return `the ${target.name} is already burning`;
    }
    switch (target.kind) {
      case "block": {
        const def = sim.blocks.get(world.blocks[target.ref]);
        if (!def?.burns) return `${def?.name ?? "that"} doesn't burn`;
        const [x, y, z] = this.cell(target.ref);
        let hasAir = false;
        for (let k = 0; k < NEIGHBOR6_OFFSETS.length; k++) {
          const [dx, dy, dz] = NEIGHBOR6_OFFSETS[k];
          if (
            world.inBounds(x + dx, y + dy, z + dz) &&
            world.get(x + dx, y + dy, z + dz) === Block.Air
          ) {
            hasAir = true;
            break;
          }
        }
        if (!hasAir) return `the ${def.name} is walled in: fire needs air`;
        return;
      }
      case "plant": {
        const prop = sim.props.map.get(target.ref);
        const info = prop && plantInfo(sim.catalog, prop.design);
        if (!info) return "nothing grows there";
        if (world.waterTop[target.ref] >= 0) return `the ${target.name} is wet, on the water`;
        if (!this.designBurns(info.entry.content as DesignContent)) {
          return `${target.name} doesn't burn`;
        }
        return;
      }
      case "crop": {
        const crop = sim.crops.get(target.ref);
        const entry = crop && sim.catalog.get(crop.design);
        if (!entry) return "nothing grows there";
        if (!this.designBurns(entry.content as DesignContent)) return `${target.name} doesn't burn`;
        return;
      }
      case "object": {
        const obj = sim.objects.get(target.ref);
        const design = obj && sim.objects.design(obj);
        if (!obj || !design) return "it's gone";
        if (obj.held) return `someone is carrying the ${target.name}`;
        if (!this.designBurns(design)) {
          return `the ${target.name} is mostly made of things that don't burn`;
        }
        const box = this.objectBox(obj);
        const wx = Math.floor((box[0] + box[1]) * 0.5);
        const wz = Math.floor((box[4] + box[5]) * 0.5);
        const water = world.inColumn(wx, wz) ? world.waterTop[wz * world.sizeX + wx] : -1;
        if (water >= 0 && (box[2] + box[3]) * 0.5 < water + 1) {
          return `the ${target.name} is in the water`;
        }
      }
    }
  }

  targetsAt(x: number, z: number, y?: number): Target[] {
    const sim = this.sim;
    const world = sim.world;
    const out: Target[] = [];
    if (!world.inColumn(x, z)) return out;
    const tile = z * world.sizeX + x;
    if (y === undefined) {
      for (const obj of sim.objects.allAt(x, z)) {
        out.push({ kind: "object", ref: obj.id, name: sim.objects.nameOf(obj) });
      }
      const prop = sim.props.at(x, z);
      const info = prop && plantInfo(sim.catalog, prop.design);
      if (info) out.push({ kind: "plant", ref: tile, name: info.entry.name });
      const crop = sim.crops.get(tile);
      if (crop) {
        out.push({ kind: "crop", ref: tile, name: sim.catalog.get(crop.design)?.name ?? "crop" });
      }
    }
    const by = y ?? world.heightAt(x, z);
    if (by >= 0 && solid(world.get(x, by, z))) {
      out.push({
        kind: "block",
        ref: world.index(x, by, z),
        name: sim.blocks.name(world.get(x, by, z)),
      });
    }
    return out;
  }

  light(target: Target, by: string | null, quiet: boolean): string | void {
    const why = this.refusal(target);
    if (why) return why;
    if (this.burning.size >= FIRE_LIMITS.burning) {
      return `${FIRE_LIMITS.burning} things are burning already, as many as a world allows at once`;
    }
    const line: FireLine = { id: this.nextLine++, by, lit: 0, quiet };
    this.lines.set(line.id, line);
    this.catchFire(target, line);
  }

  private catchFire(target: Target, line: FireLine) {
    const sim = this.sim;
    const now = sim.tick;
    const entry: Burning = {
      kind: target.kind,
      ref: target.ref,
      started: now,
      until: now + this.burnTicks(target),
      fire: line.id,
    };
    this.burning.set(fireKey(target.kind, target.ref), entry);
    line.lit++;
    this.version++;
    if (!line.quiet) {
      const [x, y, z] = this.place(entry);
      sim.fire("ignited", this.villager(line), x, y, z, target.name);
    }
  }

  private burnTicks(target: Target): number {
    const sim = this.sim;
    switch (target.kind) {
      case "block": {
        const name = sim.blocks.name(sim.world.blocks[target.ref]);
        const material = sim.catalog.byName(name)?.content as MaterialContent | undefined;
        return TICK_HZ * (6 + 4 * Math.min(5, material?.hardness ?? 1));
      }
      case "plant": {
        const prop = sim.props.map.get(target.ref)!;
        return TICK_HZ * (plantInfo(sim.catalog, prop.design)?.solid ? 24 : 6);
      }
      case "crop":
        return TICK_HZ * 6;
      default: {
        const obj = sim.objects.get(target.ref)!;
        return TICK_HZ *
          Math.round(8 + 4 * Math.min(3, sim.physics.assembly(obj.design)?.mass ?? 1));
      }
    }
  }

  out(key: string) {
    if (this.burning.delete(key)) this.version++;
  }

  private burnOut(key: string, entry: Burning) {
    const sim = this.sim;
    const world = sim.world;
    this.burning.delete(key);
    this.version++;
    const line = this.lines.get(entry.fire);
    const [x, y, z] = this.place(entry);
    const name = this.nameOf(entry);
    switch (entry.kind) {
      case "block":
        sim.setBlock(x, y, z, Block.Air);
        break;
      case "plant":
        sim.props.set(entry.ref % world.sizeX, Math.floor(entry.ref / world.sizeX), null);
        break;
      case "crop":
        sim.crops.delete(entry.ref);
        sim.cropsVersion++;
        break;
      default: {
        const obj = sim.objects.get(entry.ref);
        if (obj) sim.removeObject(obj);
      }
    }
    if (line && !line.quiet) sim.fire("burned", this.villager(line), x, y, z, name);
  }

  private villager(line: FireLine): Agent | null {
    return line.by ? this.sim.agents.find((a) => a.name === line.by) ?? null : null;
  }

  step() {
    const sim = this.sim;
    const tick = sim.tick;
    if (!this.burning.size) {
      if (this.marked.length) this.markColumns();
      if (this.lines.size) this.lines.clear();
      return;
    }
    const raining = sim.weather().rain > 0.25 || sim.clouds() >= FIRE_LIMITS.rain;
    let moved = false;
    for (const [key, entry] of [...this.burning]) {
      if (!this.burning.has(key)) continue;
      if (!this.exists(entry)) {
        this.out(key);
        continue;
      }
      if (tick >= entry.until) {
        this.burnOut(key, entry);
        continue;
      }
      if ((tick + entry.started) % FIRE_LIMITS.spreadTicks) continue;
      if (raining && hash2(tick, entry.ref, 71) < FIRE_LIMITS.rainChance) {
        this.out(key);
        continue;
      }
      if (entry.kind === "object") {
        const obj = sim.objects.get(entry.ref)!;
        if (!obj.asleep) moved = true;
        if (this.refusal({ kind: "object", ref: obj.id, name: "" })?.includes("water")) {
          this.out(key);
          continue;
        }
      }
      if (!raining) this.spread(entry);
    }
    if (moved) this.version++;
    if (tick % 10 === 0) {
      this.markColumns();
      this.flee();
      for (const id of this.lines.keys()) {
        let active = false;
        for (const entry of this.burning.values()) {
          if (entry.fire === id) {
            active = true;
            break;
          }
        }
        if (!active) this.lines.delete(id);
      }
    }
  }

  private exists(entry: Burning): boolean {
    const sim = this.sim;
    switch (entry.kind) {
      case "block":
        return !!sim.blocks.get(sim.world.blocks[entry.ref])?.burns;
      case "plant":
        return sim.props.map.has(entry.ref);
      case "crop":
        return sim.crops.has(entry.ref);
      default: {
        const obj = sim.objects.get(entry.ref);
        return !!obj && !obj.held;
      }
    }
  }

  private spread(entry: Burning) {
    const sim = this.sim;
    const world = sim.world;
    const line = this.lines.get(entry.fire);
    if (!line || line.lit >= FIRE_LIMITS.perFire) return;
    const [x0, x1, y0, y1, z0, z1] = this.box(entry);
    const nearby: Target[] = [];
    const tx0 = Math.max(0, Math.floor(x0) - 1);
    const tx1 = Math.min(world.sizeX - 1, Math.ceil(x1));
    const tz0 = Math.max(0, Math.floor(z0) - 1);
    const tz1 = Math.min(world.sizeZ - 1, Math.ceil(z1));
    const ty0 = Math.max(0, Math.floor(y0) - 1);
    const ty1 = Math.min(world.sizeY - 1, Math.ceil(y1));

    for (let z = tz0; z <= tz1; z++) {
      for (let x = tx0; x <= tx1; x++) {
        for (let y = ty0; y <= ty1; y++) {
          const index = world.index(x, y, z);
          const id = world.blocks[index];
          if (sim.blocks.get(id)?.burns) {
            nearby.push({ kind: "block", ref: index, name: sim.blocks.name(id) });
          }
        }
        const tile = z * world.sizeX + x;
        const ground = world.heightAt(x, z) + 1;
        const prop = sim.props.map.get(tile);
        if (prop) {
          const top = ground + this.plantHeight(prop.design);
          if (top >= y0 - 1 && ground <= y1 + 1) {
            nearby.push({
              kind: "plant",
              ref: tile,
              name: plantInfo(sim.catalog, prop.design)?.entry.name ?? "",
            });
          }
        }
        const crop = sim.crops.get(tile);
        if (crop && ground + 1 >= y0 - 1 && ground <= y1 + 1) {
          nearby.push({
            kind: "crop",
            ref: tile,
            name: sim.catalog.get(crop.design)?.name ?? "crop",
          });
        }
      }
    }

    const boxCx = (x0 + x1) * 0.5;
    const boxCy = (y0 + y1) * 0.5;
    const boxCz = (z0 + z1) * 0.5;
    const boxHalf = Math.max(x1 - x0, y1 - y0, z1 - z0) * 0.5 + 1;
    for (const obj of sim.objects.list) {
      if (entry.kind === "object" && obj.id === entry.ref) continue;
      const shape = sim.physics.shape(obj.design);
      if (shape) {
        const reach = shape.radius + Math.hypot(shape.com[0], shape.com[1], shape.com[2]) +
          boxHalf;
        if (
          Math.abs(obj.pos[0] - boxCx) > reach ||
          Math.abs(obj.pos[1] - boxCy) > reach ||
          Math.abs(obj.pos[2] - boxCz) > reach
        ) {
          continue;
        }
      }
      const [ox0, ox1, oy0, oy1, oz0, oz1] = this.objectBox(obj);
      if (
        ox1 < x0 - 1 ||
        ox0 > x1 + 1 ||
        oy1 < y0 - 1 ||
        oy0 > y1 + 1 ||
        oz1 < z0 - 1 ||
        oz0 > z1 + 1
      ) {
        continue;
      }
      nearby.push({ kind: "object", ref: obj.id, name: sim.objects.nameOf(obj) });
    }

    if (!nearby.length) return;
    const dryness = 1 - sim.clouds();
    const startIndex = Math.floor(hash2(sim.tick, entry.ref, 5) * nearby.length);
    let caught = 0;
    for (let j = 0; j < nearby.length && caught < 2; j++) {
      const i = (startIndex + j) % nearby.length;
      const target = nearby[i];
      if (this.burning.size >= FIRE_LIMITS.burning || line.lit >= FIRE_LIMITS.perFire) return;
      if (this.burning.has(fireKey(target.kind, target.ref))) continue;
      const chance = FIRE_LIMITS.spreadChance * dryness;
      if (hash2(sim.tick + i * 7919, target.ref, entry.ref + 13) >= chance) continue;
      if (this.refusal(target)) continue;
      this.catchFire(target, line);
      caught++;
    }
  }

  private plantHeight(designId: number): number {
    const entry = this.sim.catalog.get(designId);
    let top = 0.3;
    for (const part of (entry?.content as DesignContent | undefined)?.parts ?? []) {
      top = Math.max(top, part.at[1] + part.size[1] * 0.5);
    }
    return top;
  }

  private objectBox(obj: WorldObject): Box {
    const design = this.sim.objects.design(obj);
    if (!design) {
      return [
        obj.pos[0],
        obj.pos[0] + 1,
        obj.pos[1],
        obj.pos[1] + 1,
        obj.pos[2],
        obj.pos[2] + 1,
      ];
    }
    const out: Box = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
    for (const box of poseBoxes(design, obj.pos, obj.rot, obj.pieces)) {
      if (box[0] < out[0]) out[0] = box[0];
      if (box[1] > out[1]) out[1] = box[1];
      if (box[2] < out[2]) out[2] = box[2];
      if (box[3] > out[3]) out[3] = box[3];
      if (box[4] < out[4]) out[4] = box[4];
      if (box[5] > out[5]) out[5] = box[5];
    }
    return out;
  }

  private cell(index: number): [number, number, number] {
    const world = this.sim.world;
    return [
      index % world.sizeX,
      Math.floor(index / (world.sizeX * world.sizeZ)),
      Math.floor(index / world.sizeX) % world.sizeZ,
    ];
  }

  box(entry: Burning): Box {
    const sim = this.sim;
    const world = sim.world;
    switch (entry.kind) {
      case "block": {
        const [x, y, z] = this.cell(entry.ref);
        return [x, x + 1, y, y + 1, z, z + 1];
      }
      case "plant":
      case "crop": {
        const x = entry.ref % world.sizeX;
        const z = Math.floor(entry.ref / world.sizeX);
        const ground = world.heightAt(x, z) + 1;
        const prop = sim.props.map.get(entry.ref);
        const crop = sim.crops.get(entry.ref);
        const height = prop
          ? this.plantHeight(prop.design) * (0.15 + 0.85 * sim.props.growth(prop, sim.tick))
          : crop
          ? 0.8
          : 0.5;
        return [x, x + 1, ground, ground + height, z, z + 1];
      }
      default: {
        const obj = sim.objects.get(entry.ref);
        return obj ? this.objectBox(obj) : [0, 0, 0, 0, 0, 0];
      }
    }
  }

  place(entry: Burning): [number, number, number] {
    if (entry.kind === "block") return this.cell(entry.ref);
    const [x0, x1, y0, , z0, z1] = this.box(entry);
    return [
      Math.floor((x0 + x1) * 0.5),
      Math.floor(y0 + 0.01) - (entry.kind === "object" ? 0 : 1),
      Math.floor((z0 + z1) * 0.5),
    ];
  }

  nameOf(entry: Burning): string {
    const sim = this.sim;
    switch (entry.kind) {
      case "block":
        return sim.blocks.name(sim.world.blocks[entry.ref]);
      case "plant": {
        const prop = sim.props.map.get(entry.ref);
        return (prop && plantInfo(sim.catalog, prop.design)?.entry.name) ?? "plant";
      }
      case "crop": {
        const crop = sim.crops.get(entry.ref);
        return (crop && sim.catalog.get(crop.design)?.name) ?? "crop";
      }
      default: {
        const obj = sim.objects.get(entry.ref);
        return obj ? sim.objects.nameOf(obj) : "Object";
      }
    }
  }

  private markColumns() {
    const world = this.sim.world;
    for (let i = 0; i < this.marked.length; i++) world.fire[this.marked[i]] = 0;
    this.marked.length = 0;
    for (const entry of this.burning.values()) {
      const [x0, x1, , , z0, z1] = this.box(entry);
      const tz0 = Math.max(0, Math.floor(z0 + 0.1));
      const tz1 = Math.min(world.sizeZ, Math.ceil(z1 - 0.1));
      const tx0 = Math.max(0, Math.floor(x0 + 0.1));
      const tx1 = Math.min(world.sizeX, Math.ceil(x1 - 0.1));
      for (let z = tz0; z < tz1; z++) {
        const row = z * world.sizeX;
        for (let x = tx0; x < tx1; x++) {
          const key = row + x;
          if (!world.fire[key]) {
            world.fire[key] = 1;
            this.marked.push(key);
          }
        }
      }
    }
  }

  private flee() {
    const sim = this.sim;
    const world = sim.world;
    for (const agent of sim.agents) {
      const tx = Math.floor(agent.x);
      const tz = Math.floor(agent.z);
      if (!world.inColumn(tx, tz) || !world.fire[tz * world.sizeX + tx]) continue;
      if (agent.downUntil !== undefined || sim.carried(agent)) continue;
      const to = this.safeTile(tx, tz, agent.y);
      if (!to) continue;
      agent.x = to[0] + 0.5;
      agent.z = to[1] + 0.5;
      agent.notes.push(`You stepped out of the fire at (${tx}, ${tz}).`);
    }

    const centersX: number[] = [];
    const centersZ: number[] = [];
    for (const entry of this.burning.values()) {
      const [x0, x1, , , z0, z1] = this.box(entry);
      centersX.push((x0 + x1) * 0.5);
      centersZ.push((z0 + z1) * 0.5);
    }
    for (const animal of sim.animals) {
      for (let i = 0; i < centersX.length; i++) {
        const cx = centersX[i];
        const cz = centersZ[i];
        const dist = Math.hypot(animal.x - cx, animal.z - cz);
        if (dist > 4) continue;
        animal.mode = AnimalMode.Flee;
        const inv = 6 / (dist || 1);
        animal.tx = animal.x + (animal.x - cx) * inv;
        animal.tz = animal.z + (animal.z - cz) * inv;
        break;
      }
    }
  }

  private safeTile(x: number, z: number, feet: number): [number, number] | null {
    const world = this.sim.world;
    for (let radius = 1; radius <= 3; radius++) {
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== radius) continue;
          const nx = x + dx;
          const nz = z + dz;
          if (!world.inColumn(nx, nz)) continue;
          if (world.fire[nz * world.sizeX + nx] || world.blocked(nx, nz)) continue;
          const floor = world.floorBelow(nx, nz, Math.floor(feet + 1.5));
          if (floor >= 0 && Math.abs(floor + 1 - feet) <= 2) return [nx, nz];
        }
      }
    }
    return null;
  }

  save(): FireSave {
    return {
      burning: [...this.burning.values()].map((b) => ({ ...b })),
      lines: [...this.lines.values()].map((l) => ({ ...l })),
    };
  }

  load(saved: FireSave | undefined) {
    this.burning.clear();
    this.lines.clear();
    for (const line of saved?.lines ?? []) {
      this.lines.set(line.id, { ...line });
      this.nextLine = Math.max(this.nextLine, line.id + 1);
    }
    for (const entry of saved?.burning ?? []) {
      this.burning.set(fireKey(entry.kind, entry.ref), { ...entry });
    }
    this.version++;
  }
}

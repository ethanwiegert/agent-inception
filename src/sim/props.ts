import type {
  CatalogLookup,
  DesignContent,
  Entry,
  Habitat,
  MaterialContent,
} from "./catalog_types.ts";
import type { World } from "./world.ts";

export const GROWN = -(2 ** 31);

export interface Prop {
  design: number;
  planted: number;
  grow: number;
}

export interface PropDiff {
  removed: number[];
  added: [number, number, number, number][];
}

export interface PlantInfo {
  entry: Entry;
  mark: string;
  solid: boolean;
  small: boolean;
  floats: boolean;
  habitat: Habitat | null;
}

const infoCache = new WeakMap<CatalogLookup, Map<number, PlantInfo>>();

export function plantInfo(catalog: CatalogLookup, id: number): PlantInfo | null {
  let cache = infoCache.get(catalog);
  if (!cache) {
    cache = new Map();
    infoCache.set(catalog, cache);
  }
  const hit = cache.get(id);
  if (hit) return hit;
  const entry = catalog.get(id);
  if (!entry || entry.kind !== "design") return null;
  const design = entry.content as DesignContent;
  const materialOf = (name: string) => catalog.byName(name)?.content as MaterialContent | undefined;
  let top = 0;
  for (const part of design.parts) {
    top = Math.max(top, part.at[1] + part.size[1] / 2);
  }
  const info: PlantInfo = {
    entry,
    mark: design.mark ??
      [...entry.name].find((ch) => ch.charCodeAt(0) >= 33 && !/[\s\d@]/.test(ch)) ??
      "?",
    solid: design.parts.some((part) => (materialOf(part.material)?.hardness ?? 0) >= 3),
    small: design.parts.every((part) => Math.min(...part.size) < 0.1),
    floats: top <= 0.25 &&
      design.parts.every((part) => (materialOf(part.material)?.density ?? 1) < 1),
    habitat: design.habitat ?? null,
  };
  info.small &&= !info.solid;
  cache.set(id, info);
  return info;
}

export function habitatRefusal(
  world: World,
  info: PlantInfo,
  x: number,
  z: number,
  ground: string,
): string | void {
  const habitat = info.habitat;
  if (!habitat) return "isn't a plant";
  if (!habitat.on.includes(ground)) return `grows on ${habitat.on.join(" or ")}, not ${ground}`;
  const toleratesWater = info.floats ||
    habitat.zones.some((zone) => zone === "shallows" || zone === "shore");
  if (!toleratesWater && world.waterTop[z * world.sizeX + x] >= 0) return "under water";
}

export class Props {
  readonly map: Map<number, Prop>;
  version = 0;
  private dirtyTiles = new Set<number>();
  private generated: Map<number, Prop>;

  constructor(
    readonly world: World,
    initial: Map<number, Prop> | Int32Array,
    public catalog: CatalogLookup,
  ) {
    this.generated = initial instanceof Int32Array ? unpackProps(initial) : initial;
    this.map = new Map(this.generated);
    for (const [key, prop] of this.map) {
      world.propSolid[key] = this.isSolid(prop) ? 1 : 0;
    }
  }

  takeDirtyTiles(): Set<number> {
    const dirty = this.dirtyTiles;
    this.dirtyTiles = new Set();
    return dirty;
  }

  retargetCatalog(catalog: CatalogLookup, pristine: CatalogLookup) {
    if (catalog === this.catalog) return;
    const remap = new Map<number, number>();
    for (const prop of this.generated.values()) {
      if (remap.has(prop.design)) continue;
      const source = pristine.get(prop.design);
      const target = source && catalog.byName(source.name);
      if (target?.kind === "design") remap.set(prop.design, target.id);
    }
    const converted = new Map<number, Prop>();
    for (const [key, prop] of this.generated) {
      const design = remap.get(prop.design);
      if (design !== undefined) converted.set(key, { ...prop, design });
    }
    this.generated = converted;
    this.catalog = catalog;
    this.map.clear();
    this.world.propSolid.fill(0);
    for (const [key, prop] of this.generated) {
      this.map.set(key, { ...prop });
      if (this.isSolid(prop)) this.world.propSolid[key] = 1;
    }
    this.version++;
  }

  info(prop: Prop): PlantInfo | null {
    return plantInfo(this.catalog, prop.design);
  }

  at(x: number, z: number): Prop | undefined {
    const world = this.world;
    if (!world.inColumn(x, z)) return undefined;
    return this.map.get(z * world.sizeX + x);
  }

  set(x: number, z: number, prop: Prop | null) {
    const key = z * this.world.sizeX + x;
    if (prop) this.map.set(key, prop);
    else this.map.delete(key);
    this.world.propSolid[key] = prop && this.isSolid(prop) ? 1 : 0;
    this.dirtyTiles.add(key);
    this.version++;
  }

  growth(prop: Prop, tick: number): number {
    if (!prop.grow || prop.planted === GROWN) return 1;
    return Math.min(1, Math.max(0, (tick - prop.planted) / prop.grow));
  }

  packGenerated(): Int32Array<ArrayBuffer> {
    const out = new Int32Array(this.generated.size * 4);
    let i = 0;
    for (const [key, prop] of this.generated) {
      out[i++] = key;
      out[i++] = prop.design;
      out[i++] = prop.planted;
      out[i++] = prop.grow;
    }
    return out;
  }

  diff(): PropDiff {
    const removed: number[] = [];
    const added: PropDiff["added"] = [];
    for (const key of this.generated.keys()) {
      if (!this.map.has(key)) removed.push(key);
    }
    for (const [key, prop] of this.map) {
      const original = this.generated.get(key);
      if (
        !original ||
        original.design !== prop.design ||
        original.planted !== prop.planted ||
        original.grow !== prop.grow
      ) {
        added.push([key, prop.design, prop.planted, prop.grow]);
      }
    }
    return { removed, added };
  }

  reset(diff: PropDiff) {
    for (const key of this.map.keys()) this.world.propSolid[key] = 0;
    this.map.clear();
    for (const [key, prop] of this.generated) {
      this.map.set(key, prop);
      if (this.isSolid(prop)) this.world.propSolid[key] = 1;
    }
    this.applyDiff(diff);
    this.version++;
  }

  applyDiff(diff: PropDiff) {
    const sizeX = this.world.sizeX;
    for (const key of diff.removed) this.set(key % sizeX, Math.floor(key / sizeX), null);
    for (const [key, design, planted, grow] of diff.added) {
      if (!plantInfo(this.catalog, design)) continue;
      this.set(key % sizeX, Math.floor(key / sizeX), { design, planted, grow });
    }
  }

  private isSolid(prop: Prop): boolean {
    return this.info(prop)?.solid ?? false;
  }
}

function unpackProps(packed: Int32Array): Map<number, Prop> {
  const map = new Map<number, Prop>();
  for (let i = 0; i < packed.length; i += 4) {
    map.set(packed[i], { design: packed[i + 1], planted: packed[i + 2], grow: packed[i + 3] });
  }
  return map;
}

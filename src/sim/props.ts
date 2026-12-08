import { BUILTIN_BLOCKS } from "./blocks.ts";
import { natureCatalog } from "./catalog.ts";
import type {
  CatalogLookup,
  DesignContent,
  Entry,
  Habitat,
  MaterialContent,
  Zone,
} from "./catalog_types.ts";
import { coarseNoiseSampler, fbm2, smoothstep } from "./noise.ts";
import { hash2 } from "./rng.ts";
import { Block, SEA_LEVEL, type World } from "./world.ts";
import { biomeAt } from "./worldgen.ts";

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

  constructor(readonly world: World, seed: number | Int32Array, public catalog: CatalogLookup) {
    this.generated = typeof seed === "number" ? generateProps(world, seed) : unpackProps(seed);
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

  retargetCatalog(catalog: CatalogLookup) {
    if (catalog === this.catalog) return;
    const pristine = natureCatalog();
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

interface PlantBucket {
  entries: { id: number; share: number }[];
  totalShare: number;
}

let cachedWildPlants: Map<Zone, Map<string, PlantBucket>> | null = null;

function wildPlantsByZoneAndGround(): Map<Zone, Map<string, PlantBucket>> {
  if (cachedWildPlants) return cachedWildPlants;
  const byZone = new Map<Zone, Map<string, PlantBucket>>();
  for (const entry of natureCatalog().entries) {
    const habitat = entry.kind === "design" ? (entry.content as DesignContent).habitat : undefined;
    if (!habitat) continue;
    for (const zone of habitat.zones) {
      let byGround = byZone.get(zone);
      if (!byGround) {
        byGround = new Map();
        byZone.set(zone, byGround);
      }
      for (const ground of habitat.on) {
        let bucket = byGround.get(ground);
        if (!bucket) {
          bucket = { entries: [], totalShare: 0 };
          byGround.set(ground, bucket);
        }
        bucket.entries.push({ id: entry.id, share: habitat.share });
        bucket.totalShare += habitat.share;
      }
    }
  }
  cachedWildPlants = byZone;
  return byZone;
}

export function generateProps(world: World, seed: number): Map<number, Prop> {
  const { sizeX, sizeZ } = world;
  const props = new Map<number, Prop>();
  const plants = wildPlantsByZoneAndGround();
  const isExpanded = sizeX > 256;
  const groveX = isExpanded ? coarseNoiseSampler(seed + 830, 0.05, 2, 4, sizeX, sizeZ) : null;
  const groveZ = isExpanded ? coarseNoiseSampler(seed + 840, 0.05, 2, 4, sizeX, sizeZ) : null;
  const top = world.top;
  const waterTop = world.waterTop;
  const blocks = world.blocks;
  const plane = sizeX * sizeZ;

  const pick = (zone: Zone, x: number, z: number): number => {
    const byGround = plants.get(zone);
    if (!byGround) return -1;
    const col = z * sizeX + x;
    const h = top[col];
    const groundName = h >= 0 ? BUILTIN_BLOCKS[blocks[h * plane + col]] ?? "" : "";
    const bucket = byGround.get(groundName);
    if (!bucket) return -1;
    const entries = bucket.entries;
    if (entries.length === 1) return entries[0].id;
    const cell = zone === "forest" || zone === "highland" ? 20 : 9;
    const wx = x +
      (groveX ? groveX(x, z) : fbm2(x * 0.05, z * 0.05, seed + 830, 2)) * cell * 0.7;
    const wz = z +
      (groveZ ? groveZ(x, z) : fbm2(x * 0.05, z * 0.05, seed + 840, 2)) * cell * 0.7;
    let roll = hash2(Math.floor(wx / cell), Math.floor(wz / cell), seed + 803 + zone.length);
    const total = bucket.totalShare;
    for (let i = 0; i < entries.length; i++) {
      roll -= entries[i].share / total;
      if (roll < 0) return entries[i].id;
    }
    return entries[entries.length - 1].id;
  };

  const hasWater = (x: number, z: number) =>
    x >= 0 && z >= 0 && x < sizeX && z < sizeZ && waterTop[z * sizeX + x] >= 0;
  const nearWater = (x: number, z: number) =>
    hasWater(x + 1, z) || hasWater(x - 1, z) || hasWater(x, z + 1) || hasWater(x, z - 1);
  const nearLand = (x: number, z: number) =>
    !hasWater(x + 1, z) || !hasWater(x - 1, z) || !hasWater(x, z + 1) || !hasWater(x, z - 1);
  const slopeAt = (x: number, z: number) => {
    const col = z * sizeX + x;
    const h = top[col];
    let maxDiff = 0;
    if (x + 1 < sizeX) maxDiff = Math.max(maxDiff, Math.abs(top[col + 1] - h));
    if (x > 0) maxDiff = Math.max(maxDiff, Math.abs(top[col - 1] - h));
    if (z + 1 < sizeZ) maxDiff = Math.max(maxDiff, Math.abs(top[col + sizeX] - h));
    if (z > 0) maxDiff = Math.max(maxDiff, Math.abs(top[col - sizeX] - h));
    return maxDiff;
  };

  const biomeStep = 16;
  const bnx = Math.ceil(sizeX / biomeStep) + 1;
  const bnz = Math.ceil(sizeZ / biomeStep) + 1;
  const biomeGrid: string[] = new Array(bnx * bnz);
  for (let bz = 0; bz < bnz; bz++) {
    const wz = Math.min(sizeZ - 1, bz * biomeStep);
    const row = bz * bnx;
    for (let bx = 0; bx < bnx; bx++) {
      biomeGrid[row + bx] = biomeAt(Math.min(sizeX - 1, bx * biomeStep), wz, seed, sizeX, sizeZ);
    }
  }
  const biomeFor = (x: number, z: number) =>
    biomeGrid[
      Math.min(bnz - 1, Math.round(z / biomeStep)) * bnx +
      Math.min(bnx - 1, Math.round(x / biomeStep))
    ];

  const halfX = sizeX / 2;
  const halfZ = sizeZ / 2;
  const clearingFactor = (x: number, z: number) =>
    smoothstep(12, 26, Math.sqrt((x - halfX) ** 2 + (z - halfZ) ** 2));

  const forest = isExpanded
    ? coarseNoiseSampler(seed + 600, 0.018, 3, 4, sizeX, sizeZ)
    : (x: number, z: number) => fbm2(x * 0.018, z * 0.018, seed + 600, 3);
  const flowersNoise = isExpanded
    ? coarseNoiseSampler(seed + 800, 0.07, 2, 3, sizeX, sizeZ)
    : (x: number, z: number) => fbm2(x * 0.07, z * 0.07, seed + 800, 2);
  const calmNoise = isExpanded
    ? coarseNoiseSampler(seed + 820, 0.06, 2, 3, sizeX, sizeZ)
    : (x: number, z: number) => fbm2(x * 0.06, z * 0.06, seed + 820, 2);

  const treeCell = 3;
  for (let cz = 0; cz < sizeZ; cz += treeCell) {
    for (let cx = 0; cx < sizeX; cx += treeCell) {
      const x = cx + Math.floor(hash2(cx, cz, seed + 101) * treeCell);
      const z = cz + Math.floor(hash2(cx, cz, seed + 102) * treeCell);
      if (x >= sizeX || z >= sizeZ) continue;
      const col = z * sizeX + x;
      const h = top[col];
      if (
        h < 0 || blocks[h * plane + col] !== Block.Grass || waterTop[col] >= 0 || nearWater(x, z)
      ) {
        continue;
      }
      if (slopeAt(x, z) > 1) continue;
      const biome = biomeFor(x, z);
      const biomeDensity = !isExpanded
        ? 1
        : biome === "birch"
        ? 1.25
        : biome === "highland"
        ? 1
        : biome === "meadow"
        ? 0.55
        : biome === "marsh"
        ? 0.35
        : 0.18;
      const density = (smoothstep(0.0, 0.4, forest(x, z)) * 0.85 + 0.035) *
        clearingFactor(x, z) * biomeDensity;
      if (hash2(x, z, seed + 103) >= density) continue;
      const altitude = h - SEA_LEVEL + fbm2(x * 0.05, z * 0.05, seed + 650, 2) * 3;
      const zone: Zone = altitude > 7 || biome === "highland"
        ? "highland"
        : biome === "birch"
        ? "birch glade"
        : "forest";
      const design = pick(zone, x, z);
      if (design >= 0) props.set(col, { design, planted: GROWN, grow: 0 });
    }
  }

  const coverStep = isExpanded ? 3 : 1;
  const coverArea = coverStep * coverStep;
  const adjustedChance = (p: number) => (coverStep === 1 ? p : 1 - Math.pow(1 - p, coverArea));
  for (let z0 = 0; z0 < sizeZ; z0 += coverStep) {
    for (let x0 = 0; x0 < sizeX; x0 += coverStep) {
      const x = x0 + Math.floor(hash2(x0, z0, seed + 199) * coverStep);
      const z = z0 + Math.floor(hash2(x0, z0, seed + 200) * coverStep);
      if (x >= sizeX || z >= sizeZ) continue;
      const col = z * sizeX + x;
      if (props.has(col)) continue;
      const roll = hash2(x, z, seed + 201);
      if (roll >= 0.9) continue;
      const h = top[col];
      if (h < 0) continue;
      const block = blocks[h * plane + col];
      let design = -1;
      if (waterTop[col] >= 0) {
        const depth = waterTop[col] - h;
        const calm = calmNoise(x, z);
        if (depth === 1 && nearLand(x, z) && roll < adjustedChance(0.3)) {
          design = pick("shore", x, z);
        } else if (depth <= 2 && calm > 0.15 && roll < adjustedChance(0.3)) {
          design = pick("shallows", x, z);
        }
      } else if (block === Block.Grass || block === Block.Sand) {
        const isSand = block === Block.Sand;
        const forestVal = forest(x, z);
        const flowerVal = flowersNoise(x, z);
        let marshBank = false;
        if (isExpanded && biomeFor(x, z) === "marsh") {
          for (let dz = -4; dz <= 4 && !marshBank; dz++) {
            for (let dx = -4; dx <= 4; dx++) {
              if (hasWater(x + dx, z + dz)) {
                marshBank = true;
                break;
              }
            }
          }
        }
        if (marshBank && roll < adjustedChance(0.16)) {
          design = pick("marsh", x, z);
        } else if (nearWater(x, z) && roll < adjustedChance(isSand ? 0.18 : 0.3)) {
          design = pick("shore", x, z);
        } else if (roll < adjustedChance(0.08 * clearingFactor(x, z)) && slopeAt(x, z) >= 2) {
          design = pick("slope", x, z);
        } else if (roll < adjustedChance(0.006 * clearingFactor(x, z))) {
          design = pick("scattered", x, z);
        } else if (
          !isSand &&
          roll <
            adjustedChance(
              0.006 + 0.05 * smoothstep(-0.2, 0.2, forestVal) * smoothstep(0.5, 0.2, forestVal),
            )
        ) {
          design = pick("forest edge", x, z);
        } else if (
          !isSand && flowerVal > 0.3 && roll < adjustedChance(0.3 * clearingFactor(x, z) + 0.05)
        ) {
          design = pick("meadow", x, z);
        }
      } else if (block === Block.Gravel && roll < adjustedChance(0.05)) {
        design = pick("riverbed", x, z);
      }
      if (design >= 0) props.set(col, { design, planted: GROWN, grow: 0 });
    }
  }
  return props;
}

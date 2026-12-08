import { BUILTIN_BLOCKS } from "./blocks.ts";
import { natureCatalog } from "./catalog.ts";
import type { DesignContent, Zone } from "./catalog_types.ts";
import { coarseNoiseSampler, fbm2, smoothstep } from "./noise.ts";
import { GROWN, type Prop } from "./props.ts";
import { hash2 } from "./rng.ts";
import { Block, SEA_LEVEL, type World } from "./world.ts";
import { biomeAt } from "./worldgen.ts";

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

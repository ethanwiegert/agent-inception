import { hash2, type Rng } from "./rng.ts";
import { TICKS_PER_DAY } from "./time.ts";
import type { World } from "./world.ts";

export interface FishDef {
  name: string;
  habitat: "river" | "sea";
  bite: number;
  schools: number;
  size: number;
}

export const FISH: FishDef[] = [
  { name: "minnow", habitat: "river", bite: 1.4, schools: 5, size: 7 },
  { name: "trout", habitat: "river", bite: 0.8, schools: 5, size: 4 },
  { name: "perch", habitat: "river", bite: 1, schools: 4, size: 5 },
  { name: "mackerel", habitat: "sea", bite: 1.2, schools: 6, size: 6 },
  { name: "cod", habitat: "sea", bite: 0.7, schools: 4, size: 3 },
];

export const FISH_REGROW = TICKS_PER_DAY / 12;

export interface School {
  id: number;
  species: number;
  x: number;
  z: number;
  homeX: number;
  homeZ: number;
  tx: number;
  tz: number;
  count: number;
  regrowAt: number;
}

export function waterHabitat(world: World, x: number, z: number): "river" | "sea" | null {
  if (!world.inColumn(x, z)) return null;
  if (world.waterTop[z * world.sizeX + x] < 0) return null;
  const dx = (x / (world.sizeX - 1)) * 2 - 1;
  const dz = (z / (world.sizeZ - 1)) * 2 - 1;
  return Math.pow(dx ** 4 + dz ** 4, 0.25) > 0.8 ? "sea" : "river";
}

function landWithin(world: World, x: number, z: number, radius: number): boolean {
  const { sizeX, sizeZ, top, waterTop } = world;
  const x0 = Math.max(0, x - radius);
  const x1 = Math.min(sizeX - 1, x + radius);
  const z0 = Math.max(0, z - radius);
  const z1 = Math.min(sizeZ - 1, z + radius);
  for (let nz = z0; nz <= z1; nz++) {
    const row = nz * sizeX;
    for (let nx = x0; nx <= x1; nx++) {
      const col = row + nx;
      if (top[col] >= 0 && waterTop[col] < 0) return true;
    }
  }
  return false;
}

export function spawnSchools(world: World, seed: number): School[] {
  const schools: School[] = [];
  const centerX = world.sizeX / 2;
  const centerZ = world.sizeZ / 2;
  const areaScale = Math.max(1, Math.round((world.sizeX * world.sizeZ) / (256 * 256)));
  let index = 0;

  for (let species = 0; species < FISH.length; species++) {
    const def = FISH[species];
    const targetCount = def.schools * areaScale;
    for (let s = 0; s < targetCount; s++, index++) {
      const requireNearby = def.habitat === "river" && s === 0;
      for (let tries = 0; tries < 2000; tries++) {
        const x = Math.floor(hash2(index, tries, seed + 1501) * world.sizeX);
        const z = Math.floor(hash2(index, tries, seed + 1502) * world.sizeZ);
        if (requireNearby && Math.hypot(x - centerX, z - centerZ) > 45) continue;
        if (waterHabitat(world, x, z) !== def.habitat || !landWithin(world, x, z, 3)) continue;
        if (schools.some((other) => Math.hypot(other.homeX - x, other.homeZ - z) < 10)) continue;
        schools.push({
          id: schools.length + 1,
          species,
          x: x + 0.5,
          z: z + 0.5,
          homeX: x + 0.5,
          homeZ: z + 0.5,
          tx: x + 0.5,
          tz: z + 0.5,
          count: def.size,
          regrowAt: 0,
        });
        break;
      }
    }
  }
  return schools;
}

export function schoolFits(world: World, school: School): boolean {
  const def = FISH[school.species];
  const x = Math.floor(school.x);
  const z = Math.floor(school.z);
  return !!def && waterHabitat(world, x, z) === def.habitat && landWithin(world, x, z, 4);
}

export function stepSchools(
  schools: School[],
  world: World,
  rng: Rng,
  tick: number,
  tickHz: number,
  swimmers: readonly { x: number; z: number; swimming?: boolean }[] = [],
) {
  const speed = 0.45 / tickHz;
  for (let i = 0; i < schools.length; i++) {
    const school = schools[i];
    const def = FISH[school.species];
    for (let j = 0; j < swimmers.length; j++) {
      const swimmer = swimmers[j];
      if (!swimmer.swimming) continue;
      const dx = school.x - swimmer.x;
      const dz = school.z - swimmer.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.01 && dist < 4) {
        const push = 4.5 / dist;
        school.tx = school.x + dx * push;
        school.tz = school.z + dz * push;
      }
    }
    if (school.count < def.size && tick >= school.regrowAt) {
      school.count++;
      school.regrowAt = tick + FISH_REGROW;
    }
    const dx = school.tx - school.x;
    const dz = school.tz - school.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.2) {
      if (rng.next() < 0.01) {
        school.tx = school.homeX + (rng.next() * 2 - 1) * 5;
        school.tz = school.homeZ + (rng.next() * 2 - 1) * 5;
      }
      continue;
    }
    const stepLen = Math.min(speed, dist);
    const nx = school.x + (dx / dist) * stepLen;
    const nz = school.z + (dz / dist) * stepLen;
    const tx = Math.floor(nx);
    const tz = Math.floor(nz);
    if (
      (tx !== Math.floor(school.x) || tz !== Math.floor(school.z)) &&
      (waterHabitat(world, tx, tz) !== def.habitat || !landWithin(world, tx, tz, 4))
    ) {
      school.tx = school.x;
      school.tz = school.z;
      continue;
    }
    school.x = nx;
    school.z = nz;
  }
}

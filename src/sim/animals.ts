import { step } from "./path.ts";
import { SURFACE_DROP } from "./physics_shapes.ts";
import { hash2, type Rng } from "./rng.ts";
import { TICKS_PER_DAY } from "./time.ts";
import { Block, CARDINAL_OFFSETS, type World } from "./world.ts";

export interface SpeciesDef {
  name: string;
  mark: string;
  habitat: "land" | "water";
  speed: number;
  roam: number;
  shy: number;
  productEvery: number;
  herds: number;
  herdSize: number;
}

const LEGACY_YOUNG_SENTINEL_SPAN = TICKS_PER_DAY * 365 * 10;

export const SPECIES: SpeciesDef[] = [
  {
    name: "sheep",
    mark: "&",
    habitat: "land",
    speed: 1.1,
    roam: 6,
    shy: 2.5,
    productEvery: TICKS_PER_DAY,
    herds: 3,
    herdSize: 4,
  },
  {
    name: "cow",
    mark: "M",
    habitat: "land",
    speed: 0.9,
    roam: 7,
    shy: 1.8,
    productEvery: TICKS_PER_DAY / 2,
    herds: 2,
    herdSize: 3,
  },
  {
    name: "chicken",
    mark: "v",
    habitat: "land",
    speed: 1.3,
    roam: 4,
    shy: 2.2,
    productEvery: TICKS_PER_DAY / 2,
    herds: 2,
    herdSize: 5,
  },
  {
    name: "duck",
    mark: "Y",
    habitat: "water",
    speed: 0.8,
    roam: 5,
    shy: 3,
    productEvery: 0,
    herds: 3,
    herdSize: 3,
  },
  {
    name: "bunny",
    mark: "r",
    habitat: "land",
    speed: 1.45,
    roam: 5,
    shy: 2.8,
    productEvery: 0,
    herds: 3,
    herdSize: 3,
  },
  {
    name: "songbird",
    mark: "b",
    habitat: "land",
    speed: 1.8,
    roam: 9,
    shy: 4,
    productEvery: 0,
    herds: 4,
    herdSize: 2,
  },
  {
    name: "frog",
    mark: "f",
    habitat: "water",
    speed: 0.9,
    roam: 4,
    shy: 2.8,
    productEvery: 0,
    herds: 3,
    herdSize: 3,
  },
  {
    name: "bee",
    mark: "*",
    habitat: "land",
    speed: 2.1,
    roam: 8,
    shy: 1.2,
    productEvery: 0,
    herds: 4,
    herdSize: 4,
  },
];

export const AnimalAnim = { Idle: 0, Walk: 1, Graze: 2, Sleep: 3 } as const;
export const AnimalMode = { Idle: 0, Walk: 1, Graze: 2, Sleep: 3, Flee: 4, Follow: 5 } as const;

export interface Animal {
  id: number;
  species: number;
  herd: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  anim: number;
  stride: number;
  mode: number;
  timer: number;
  tx: number;
  tz: number;
  readyAt: number;
  young?: boolean;
}

export interface Farmer {
  x: number;
  z: number;
  moving: boolean;
  food: number;
  swimming?: boolean;
}

export function animalY(world: World, animal: Animal): number {
  const key = Math.floor(animal.z) * world.sizeX + Math.floor(animal.x);
  const def = SPECIES[animal.species];
  if (def.habitat === "water" && world.waterTop[key] >= 0) {
    return world.waterTop[key] + 1 - SURFACE_DROP;
  }
  const ground = world.surfaceY(animal.x, animal.z, animal.y);
  return def.name === "bee" ? ground + 0.55 : ground;
}

function canEnter(world: World, animal: Animal, tx: number, tz: number): boolean {
  if (!world.inColumn(tx, tz)) return false;
  const wet = world.waterTop[tz * world.sizeX + tx] >= 0;
  if (SPECIES[animal.species].habitat === "water") return wet;
  if (wet) return false;
  const floor = world.floorBelow(
    Math.floor(animal.x),
    Math.floor(animal.z),
    Math.floor(animal.y + 0.5),
  );
  return floor >= 0 && step(world, floor, tx, tz) >= 0;
}

export function spawnAnimals(world: World, seed: number): Animal[] {
  const animals: Animal[] = [];
  const { sizeX, sizeZ } = world;
  const centerX = sizeX / 2;
  const centerZ = sizeZ / 2;
  const areaScale = Math.max(1, Math.round((sizeX * sizeZ) / (256 * 256)));
  let herd = 0;

  for (let species = 0; species < SPECIES.length; species++) {
    const def = SPECIES[species];
    const herdCount = def.herds * areaScale;
    for (let h = 0; h < herdCount; h++, herd++) {
      for (let tries = 0; tries < 400; tries++) {
        const x = Math.floor(hash2(herd, tries, seed + 1201) * sizeX);
        const z = Math.floor(hash2(herd, tries, seed + 1202) * sizeZ);
        const dist = Math.hypot(x - centerX, z - centerZ);
        if (dist < 18 || dist > sizeX * 0.375 || !suitsHabitat(world, def, x, z)) continue;
        for (let i = 0; i < def.herdSize; i++) {
          for (let attempt = 0; attempt < 12; attempt++) {
            const ax = x + Math.floor((hash2(herd * 16 + i, attempt, seed + 1203) - 0.5) * 6);
            const az = z + Math.floor((hash2(herd * 16 + i, attempt, seed + 1204) - 0.5) * 6);
            if (!suitsHabitat(world, def, ax, az)) continue;
            const animal: Animal = {
              id: animals.length + 1,
              species,
              herd,
              x: ax + 0.5,
              y: 0,
              z: az + 0.5,
              yaw: hash2(herd, i, seed + 1205) * Math.PI * 2,
              anim: AnimalAnim.Idle,
              stride: 0,
              mode: AnimalMode.Idle,
              timer: Math.floor(hash2(herd, i, seed + 1206) * 100),
              tx: ax + 0.5,
              tz: az + 0.5,
              readyAt: 0,
            };
            animal.young = def.productEvery > 0 &&
              i === def.herdSize - 1 &&
              hash2(herd, species, seed + 1207) < 0.55;
            if (animal.young) animal.readyAt = TICKS_PER_DAY;
            animal.y = animalY(world, animal);
            animals.push(animal);
            break;
          }
        }
        break;
      }
    }
  }
  return animals;
}

function suitsHabitat(world: World, def: SpeciesDef, x: number, z: number): boolean {
  if (x < 1 || z < 1 || x >= world.sizeX - 1 || z >= world.sizeZ - 1) return false;
  const key = z * world.sizeX + x;
  const h = world.heightAt(x, z);
  if (def.habitat === "water") {
    const depth = world.waterTop[key] - h;
    if (world.waterTop[key] < 0 || depth > 3) return false;
    const x0 = Math.max(0, x - 3);
    const x1 = Math.min(world.sizeX - 1, x + 3);
    const z0 = Math.max(0, z - 3);
    const z1 = Math.min(world.sizeZ - 1, z + 3);
    for (let nz = z0; nz <= z1; nz++) {
      const row = nz * world.sizeX;
      for (let nx = x0; nx <= x1; nx++) {
        if (world.waterTop[row + nx] < 0) return true;
      }
    }
    return false;
  }
  return world.waterTop[key] < 0 && !world.propSolid[key] && world.get(x, h, z) === Block.Grass;
}

let herdX = new Float64Array(128);
let herdZ = new Float64Array(128);
let herdN = new Float64Array(128);

function angleDiff(a: number, b: number): number {
  return Math.atan2(Math.sin(b - a), Math.cos(b - a));
}

function isSheltered(world: World, x: number, z: number, floor: number): boolean {
  for (let y = floor + 2; y <= floor + 6 && y < world.sizeY; y++) {
    if (world.get(x, y, z) !== Block.Air) return true;
  }
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx;
      const nz = z + dz;
      if (world.inColumn(nx, nz) && world.propSolid[nz * world.sizeX + nx]) return true;
    }
  }
  return false;
}

function findDrinkSpot(world: World, animal: Animal, radius: number): [number, number] | null {
  const cx = Math.floor(animal.x);
  const cz = Math.floor(animal.z);
  for (let dz = -radius; dz <= radius; dz++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const x = cx + dx;
      const z = cz + dz;
      if (x < 1 || z < 1 || x >= world.sizeX - 1 || z >= world.sizeZ - 1) continue;
      if (world.waterTop[z * world.sizeX + x] < 0) continue;
      for (let k = 0; k < CARDINAL_OFFSETS.length; k++) {
        const bx = x + CARDINAL_OFFSETS[k][0];
        const bz = z + CARDINAL_OFFSETS[k][1];
        if (world.waterTop[bz * world.sizeX + bx] < 0 && canEnter(world, animal, bx, bz)) {
          return [bx + 0.5, bz + 0.5];
        }
      }
    }
  }
  return null;
}

export function stepAnimals(
  animals: Animal[],
  world: World,
  rng: Rng,
  farmers: Farmer[],
  night: boolean,
  tickHz: number,
  extraRng?: Rng,
  rain = 0,
  now = 0,
) {
  let maxHerd = 0;
  for (let i = 0; i < animals.length; i++) {
    if (animals[i].herd > maxHerd) maxHerd = animals[i].herd;
  }
  if (maxHerd >= herdX.length) {
    let nextSize = herdX.length * 2;
    while (nextSize <= maxHerd) nextSize *= 2;
    herdX = new Float64Array(nextSize);
    herdZ = new Float64Array(nextSize);
    herdN = new Float64Array(nextSize);
  }
  herdX.fill(0, 0, maxHerd + 1);
  herdZ.fill(0, 0, maxHerd + 1);
  herdN.fill(0, 0, maxHerd + 1);
  for (let i = 0; i < animals.length; i++) {
    const animal = animals[i];
    herdX[animal.herd] += animal.x;
    herdZ[animal.herd] += animal.z;
    herdN[animal.herd]++;
  }

  for (let i = 0; i < animals.length; i++) {
    const animal = animals[i];
    const def = SPECIES[animal.species];
    if (animal.young && animal.readyAt - now > LEGACY_YOUNG_SENTINEL_SPAN) {
      animal.readyAt = now + TICKS_PER_DAY;
    }
    if (animal.young && now >= animal.readyAt) {
      delete animal.young;
      animal.readyAt = now + def.productEvery;
    }
    const arng = animal.species >= 4 && extraRng ? extraRng : rng;
    let nearestFarmer: Farmer | null = null;
    let nearestDist = Infinity;
    let lureFarmer: Farmer | null = null;
    let lureDist = Infinity;
    for (let j = 0; j < farmers.length; j++) {
      const farmer = farmers[j];
      const dist = Math.hypot(farmer.x - animal.x, farmer.z - animal.z);
      if (dist < nearestDist) {
        nearestFarmer = farmer;
        nearestDist = dist;
      }
      if (((farmer.food >> animal.species) & 1) && dist < lureDist) {
        lureFarmer = farmer;
        lureDist = dist;
      }
    }

    if (
      nearestFarmer && nearestFarmer.moving && nearestDist < def.shy &&
      animal.mode !== AnimalMode.Follow
    ) {
      const fleeScale = 4 / Math.max(nearestDist, 0.1);
      animal.mode = AnimalMode.Flee;
      animal.tx = animal.x + (animal.x - nearestFarmer.x) * fleeScale;
      animal.tz = animal.z + (animal.z - nearestFarmer.z) * fleeScale;
    } else if (lureFarmer && lureDist < 7 && !night) {
      animal.mode = lureDist > 1.6 ? AnimalMode.Follow : AnimalMode.Idle;
      animal.tx = lureFarmer.x;
      animal.tz = lureFarmer.z;
      if (animal.mode === AnimalMode.Idle) animal.timer = Math.max(animal.timer, 10);
    }

    if (def.name === "bee" && (night || rain > 0.25) && animal.mode !== AnimalMode.Sleep) {
      animal.mode = AnimalMode.Sleep;
    }

    switch (animal.mode) {
      case AnimalMode.Sleep:
        animal.anim = AnimalAnim.Sleep;
        if (!night && !(def.name === "bee" && rain > 0.25)) {
          animal.mode = AnimalMode.Idle;
          animal.timer = 20;
        }
        break;
      case AnimalMode.Idle:
      case AnimalMode.Graze:
        animal.anim = animal.mode === AnimalMode.Graze ? AnimalAnim.Graze : AnimalAnim.Idle;
        if (--animal.timer > 0) break;
        if (night) {
          animal.mode = AnimalMode.Sleep;
          break;
        }
        if (arng.next() < 0.45) {
          animal.mode = AnimalMode.Graze;
          animal.timer = 60 + Math.floor(arng.next() * 160);
        } else {
          const hx = herdX[animal.herd] / herdN[animal.herd];
          const hz = herdZ[animal.herd] / herdN[animal.herd];
          const strayed = Math.hypot(hx - animal.x, hz - animal.z) > def.roam;
          const ox = strayed ? hx : animal.x;
          const oz = strayed ? hz : animal.z;
          const roamRadius = def.roam * 0.6;
          animal.tx = ox + (arng.next() * 2 - 1) * roamRadius;
          animal.tz = oz + (arng.next() * 2 - 1) * roamRadius;
          if (def.habitat === "land" && def.name !== "bee" && arng.next() < 0.07) {
            const spot = findDrinkSpot(world, animal, 6);
            if (spot) {
              animal.tx = spot[0];
              animal.tz = spot[1];
            }
          }
          if (rain > 0.3 && def.habitat === "land" && def.name !== "bee") {
            for (let attempt = 0; attempt < 8; attempt++) {
              const sx = Math.floor(ox + (arng.next() * 2 - 1) * roamRadius);
              const sz = Math.floor(oz + (arng.next() * 2 - 1) * roamRadius);
              if (sx < 1 || sz < 1 || sx >= world.sizeX - 1 || sz >= world.sizeZ - 1) continue;
              const floor = world.floorBelow(sx, sz, Math.floor(animal.y));
              if (
                floor >= 0 && isSheltered(world, sx, sz, floor) && canEnter(world, animal, sx, sz)
              ) {
                animal.tx = sx + 0.5;
                animal.tz = sz + 0.5;
                break;
              }
            }
          } else if (arng.next() < 0.06) {
            const herdMates = herdN[animal.herd] - 1;
            if (herdMates > 0) {
              const pick = Math.floor(arng.next() * herdMates);
              let seen = 0;
              let mate: Animal | null = null;
              for (let j = 0; j < animals.length; j++) {
                const other = animals[j];
                if (other.herd !== animal.herd || other === animal) continue;
                if (seen++ === pick) {
                  mate = other;
                  break;
                }
              }
              if (mate) {
                animal.tx = mate.x + (arng.next() - 0.5) * 1.4;
                animal.tz = mate.z + (arng.next() - 0.5) * 1.4;
                animal.yaw = Math.atan2(mate.x - animal.x, mate.z - animal.z);
              }
            }
          }
          animal.mode = AnimalMode.Walk;
        }
        break;
      default: {
        const dx = animal.tx - animal.x;
        const dz = animal.tz - animal.z;
        const dist = Math.hypot(dx, dz);
        const speed = (def.speed / tickHz) *
          (animal.mode === AnimalMode.Flee ? 2 : 1) *
          (rain > 0.3 && def.habitat === "water" ? 1.35 : 1) *
          (animal.young ? 1.15 : 1);
        if (dist < 0.15 || (animal.mode === AnimalMode.Follow && dist < 1.6)) {
          animal.mode = AnimalMode.Idle;
          animal.timer = 20 + Math.floor(arng.next() * 60);
          break;
        }
        const move = Math.min(speed, dist);
        const nx = animal.x + (dx / dist) * move;
        const nz = animal.z + (dz / dist) * move;
        const tx = Math.floor(nx);
        const tz = Math.floor(nz);
        if (
          (tx !== Math.floor(animal.x) || tz !== Math.floor(animal.z)) &&
          !canEnter(world, animal, tx, tz)
        ) {
          animal.mode = AnimalMode.Idle;
          animal.timer = 10 + Math.floor(arng.next() * 30);
          break;
        }
        animal.x = nx;
        animal.z = nz;
        animal.stride += move;
        animal.yaw += angleDiff(animal.yaw, Math.atan2(dx, dz)) * 0.25;
        animal.anim = AnimalAnim.Walk;
      }
    }
    animal.y += (animalY(world, animal) - animal.y) * 0.35;
  }
}

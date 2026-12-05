import { step } from "./path.ts";
import { hash2, type Rng } from "./rng.ts";
import { Block, type World } from "./world.ts";

/** How a species lives. Rendering (parts and bones) lives in render/fauna.ts under the same name. */
export interface SpeciesDef {
  name: string;
  /** What `look` shows for it. */
  mark: string;
  habitat: "land" | "water";
  /** Blocks per second at a stroll; fleeing doubles it. */
  speed: number;
  /** How far from its herd an animal strays before heading back. */
  roam: number;
  /** Shied away from by farmers closer than this (0 = tame). */
  shy: number;
  /**
   * Ticks until its product is ready again after collecting (`interact`); what it gives comes
   * from the `drops` Relations of its Design in the Catalog. 0: nothing to collect.
   */
  productEvery: number;
  /** Herds per world and animals per herd. */
  herds: number;
  herdSize: number;
}

const DAY = 20 * 600;

export const SPECIES: SpeciesDef[] = [
  {
    name: "sheep",
    mark: "&",
    habitat: "land",
    speed: 1.1,
    roam: 6,
    shy: 2.5,
    productEvery: DAY,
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
    productEvery: DAY / 2,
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
    productEvery: DAY / 2,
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
/** What an animal is up to (sim side; the page sees `AnimalAnim`). */
export const AnimalMode = { Idle: 0, Walk: 1, Graze: 2, Sleep: 3, Flee: 4, Follow: 5 } as const;
const Mode = AnimalMode;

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
  /** Ticks left in the current idle/graze spell. */
  timer: number;
  tx: number;
  tz: number;
  /** Tick its product (wool, milk, egg) is ready to collect. */
  readyAt: number;
  /** A young animal: smaller, bouncier, and no product until grown. */
  young?: boolean;
}

/**
 * What animals react to: villagers' positions, whether they're moving, and which species they
 * carry food for (bit per species, from `is_food_for` Relations).
 */
export interface Farmer {
  x: number;
  z: number;
  moving: boolean;
  food: number;
  /** Wading or swimming, so nearby fish dart aside. */
  swimming?: boolean;
}

/** Water surfaces sit a little below the top of their block. */
const SURFACE_DROP = 0.12;

export function animalY(world: World, a: Animal): number {
  const key = Math.floor(a.z) * world.sizeX + Math.floor(a.x);
  if (SPECIES[a.species].habitat === "water" && world.waterTop[key] >= 0) {
    return world.waterTop[key] + 1 - SURFACE_DROP;
  }
  const ground = world.surfaceY(a.x, a.z, a.y);
  // Bees hover over flowers and crops instead of walking on the soil.
  if (SPECIES[a.species].name === "bee") return ground + 0.55;
  return ground;
}

/** Can this animal step from where it is into tile (tx, tz)? */
function canEnter(world: World, a: Animal, tx: number, tz: number): boolean {
  if (tx < 0 || tz < 0 || tx >= world.sizeX || tz >= world.sizeZ) return false;
  const wet = world.waterTop[tz * world.sizeX + tx] >= 0;
  if (SPECIES[a.species].habitat === "water") return wet;
  if (wet) return false;
  const floor = world.floorBelow(Math.floor(a.x), Math.floor(a.z), Math.floor(a.y + 0.5));
  return floor >= 0 && step(world, floor, tx, tz) >= 0;
}

/** Herds placed deterministically from the seed: land herds on open grass, ducks on calm water. */
export function spawnAnimals(world: World, seed: number): Animal[] {
  const animals: Animal[] = [];
  const { sizeX, sizeZ } = world;
  const cx = sizeX / 2, cz = sizeZ / 2;
  let herd = 0;
  const areaScale = Math.max(1, Math.round((sizeX * sizeZ) / (256 * 256)));
  SPECIES.forEach((def, species) => {
    for (let h = 0; h < def.herds * areaScale; h++, herd++) {
      for (let tries = 0; tries < 400; tries++) {
        const x = Math.floor(hash2(herd, tries, seed + 1201) * sizeX);
        const z = Math.floor(hash2(herd, tries, seed + 1202) * sizeZ);
        const d = Math.hypot(x - cx, z - cz);
        if (d < 18 || d > sizeX * 0.375 || !suits(world, def, x, z)) continue;
        for (let i = 0; i < def.herdSize; i++) {
          // Members stand on suitable tiles around the herd's spot.
          for (let k = 0; k < 12; k++) {
            const ax = x + Math.floor((hash2(herd * 16 + i, k, seed + 1203) - 0.5) * 6);
            const az = z + Math.floor((hash2(herd * 16 + i, k, seed + 1204) - 0.5) * 6);
            if (!suits(world, def, ax, az)) continue;
            const a: Animal = {
              id: animals.length + 1,
              species,
              herd,
              x: ax + 0.5,
              y: 0,
              z: az + 0.5,
              yaw: hash2(herd, i, seed + 1205) * Math.PI * 2,
              anim: AnimalAnim.Idle,
              stride: 0,
              mode: Mode.Idle,
              timer: Math.floor(hash2(herd, i, seed + 1206) * 100),
              tx: ax + 0.5,
              tz: az + 0.5,
              readyAt: 0,
            };
            a.young = def.productEvery > 0 && i === def.herdSize - 1 &&
              hash2(herd, species, seed + 1207) < 0.55;
            if (a.young) a.readyAt = DAY;
            a.y = animalY(world, a);
            animals.push(a);
            break;
          }
        }
        break;
      }
    }
  });
  return animals;
}

function suits(world: World, def: SpeciesDef, x: number, z: number): boolean {
  if (x < 1 || z < 1 || x >= world.sizeX - 1 || z >= world.sizeZ - 1) return false;
  const key = z * world.sizeX + x;
  const h = world.heightAt(x, z);
  if (def.habitat === "water") {
    // Rivers and ponds, not the open sea: water no deeper than 3 with land nearby.
    const depth = world.waterTop[key] - h;
    if (world.waterTop[key] < 0 || depth > 3) return false;
    for (let dz = -3; dz <= 3; dz++) {
      for (let dx = -3; dx <= 3; dx++) {
        if (world.waterTop[(z + dz) * world.sizeX + x + dx] < 0) return true;
      }
    }
    return false;
  }
  return world.waterTop[key] < 0 && !world.propSolid[key] && world.get(x, h, z) === Block.Grass;
}

// Reused herd-center scratch: animal stepping is a hot path shared by every physics bench.
let herdX = new Float64Array(128), herdZ = new Float64Array(128), herdN = new Float64Array(128);

const angleDiff = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

/** Whether a tile has a roof or a close trunk/canopy proxy overhead, for rain sheltering. */
function sheltered(world: World, x: number, z: number, floor: number): boolean {
  for (let y = floor + 2; y <= floor + 6 && y < world.sizeY; y++) {
    if (world.get(x, y, z) !== Block.Air) return true;
  }
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, nz = z + dz;
      if (
        nx >= 0 && nz >= 0 && nx < world.sizeX && nz < world.sizeZ &&
        world.propSolid[nz * world.sizeX + nx]
      ) return true;
    }
  }
  return false;
}

/** A dry bank tile near water within `r`, or null. Tiny deterministic scan, used only on wanders. */
function drinkSpot(world: World, a: Animal, r: number): [number, number] | null {
  const cx = Math.floor(a.x), cz = Math.floor(a.z);
  for (let dz = -r; dz <= r; dz++) {
    for (let dx = -r; dx <= r; dx++) {
      const x = cx + dx, z = cz + dz;
      if (x < 1 || z < 1 || x >= world.sizeX - 1 || z >= world.sizeZ - 1) continue;
      if (world.waterTop[z * world.sizeX + x] < 0) continue;
      for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const bx = x + ox, bz = z + oz;
        if (world.waterTop[bz * world.sizeX + bx] < 0 && canEnter(world, a, bx, bz)) {
          return [bx + 0.5, bz + 0.5];
        }
      }
    }
  }
  return null;
}

/**
 * One tick of animal life: wander near the herd, graze, sleep at night, shy away from farmers
 * walking close, and trail anyone carrying their food.
 */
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
  // Herd centers, so members drift back together. Herd ids are assigned densely at spawn;
  // scratch arrays avoid one Map and several tuple allocations on every tick.
  let maxHerd = 0;
  for (const a of animals) if (a.herd > maxHerd) maxHerd = a.herd;
  if (maxHerd >= herdX.length) {
    const n = herdX.length * 2;
    herdX = new Float64Array(n), herdZ = new Float64Array(n), herdN = new Float64Array(n);
  }
  herdX.fill(0, 0, maxHerd + 1), herdZ.fill(0, 0, maxHerd + 1), herdN.fill(0, 0, maxHerd + 1);
  for (const a of animals) {
    herdX[a.herd] += a.x, herdZ[a.herd] += a.z, herdN[a.herd]++;
  }
  for (const a of animals) {
    const def0 = SPECIES[a.species];
    // Worlds generated before younglings could mature carried a sentinel far-future date.
    // Bring those forward once, then grow the animal up before its first product collection.
    if (a.young && a.readyAt - now > DAY * 365 * 10) a.readyAt = now + DAY;
    if (a.young && now >= a.readyAt) {
      delete a.young;
      a.readyAt = now + def0.productEvery;
    }
    const arng = a.species >= 4 && extraRng ? extraRng : rng;
    const def = SPECIES[a.species];
    let near: Farmer | null = null, nearD = Infinity, lure: Farmer | null = null, lureD = Infinity;
    for (const f of farmers) {
      const d = Math.hypot(f.x - a.x, f.z - a.z);
      if (d < nearD) near = f, nearD = d;
      if ((f.food >> a.species) & 1 && d < lureD) lure = f, lureD = d;
    }

    if (near && near.moving && nearD < def.shy && a.mode !== Mode.Follow) {
      // Shy away: pick a spot a few tiles directly away from the farmer.
      const k = 4 / Math.max(nearD, 0.1);
      a.mode = Mode.Flee;
      a.tx = a.x + (a.x - near.x) * k;
      a.tz = a.z + (a.z - near.z) * k;
    } else if (lure && lureD < 7 && !night) {
      a.mode = lureD > 1.6 ? Mode.Follow : Mode.Idle;
      a.tx = lure.x, a.tz = lure.z;
      if (a.mode === Mode.Idle) a.timer = Math.max(a.timer, 10);
    }

    if (def.name === "bee" && (night || rain > 0.25) && a.mode !== Mode.Sleep) {
      a.mode = Mode.Sleep;
    }

    switch (a.mode) {
      case Mode.Sleep:
        a.anim = AnimalAnim.Sleep;
        if (!night && !(def.name === "bee" && rain > 0.25)) a.mode = Mode.Idle, a.timer = 20;
        break;
      case Mode.Idle:
      case Mode.Graze:
        a.anim = a.mode === Mode.Graze ? AnimalAnim.Graze : AnimalAnim.Idle;
        if (--a.timer > 0) break;
        if (night) {
          a.mode = Mode.Sleep;
          break;
        }
        if (arng.next() < 0.45) {
          a.mode = Mode.Graze;
          a.timer = 60 + Math.floor(arng.next() * 160);
        } else {
          // Wander somewhere near the herd (or yourself, if the herd is far).
          const hx = herdX[a.herd] / herdN[a.herd], hz = herdZ[a.herd] / herdN[a.herd];
          const away = Math.hypot(hx - a.x, hz - a.z) > def.roam;
          const ox = away ? hx : a.x, oz = away ? hz : a.z;
          const r = def.roam * 0.6;
          a.tx = ox + (arng.next() * 2 - 1) * r;
          a.tz = oz + (arng.next() * 2 - 1) * r;
          // Land herds sometimes wander to a bank for a drink; ducks already live on the water.
          if (def.habitat === "land" && def.name !== "bee" && arng.next() < 0.07) {
            const spot = drinkSpot(world, a, 6);
            if (spot) a.tx = spot[0], a.tz = spot[1];
          }
          // In rain most land animals favor cover: a roof overhead or the canopy near a trunk.
          if (rain > 0.3 && def.habitat === "land" && def.name !== "bee") {
            for (let attempt = 0; attempt < 8; attempt++) {
              const x = Math.floor(ox + (arng.next() * 2 - 1) * r);
              const z = Math.floor(oz + (arng.next() * 2 - 1) * r);
              if (x < 1 || z < 1 || x >= world.sizeX - 1 || z >= world.sizeZ - 1) continue;
              const floor = world.floorBelow(x, z, Math.floor(a.y + 2));
              if (floor >= 0 && sheltered(world, x, z, floor) && canEnter(world, a, x, z)) {
                a.tx = x + 0.5, a.tz = z + 0.5;
                break;
              }
            }
          } else if (arng.next() < 0.06) {
            // Social rhythm: pause near another member of the herd and face it for a while.
            let count = 0;
            for (const o of animals) if (o.herd === a.herd && o !== a) count++;
            if (count) {
              const pick = Math.floor(arng.next() * count);
              let at = 0, mate: Animal | null = null;
              for (const o of animals) {
                if (o.herd !== a.herd || o === a) continue;
                if (at++ === pick) mate = o;
              }
              if (mate) {
                a.tx = mate.x + (arng.next() - 0.5) * 1.4;
                a.tz = mate.z + (arng.next() - 0.5) * 1.4;
                a.yaw = Math.atan2(mate.x - a.x, mate.z - a.z);
              }
            }
          }
          a.mode = Mode.Walk;
        }
        break;
      default: {
        const dx = a.tx - a.x, dz = a.tz - a.z;
        const d = Math.hypot(dx, dz);
        const speed = (def.speed / tickHz) * (a.mode === Mode.Flee ? 2 : 1) *
          (rain > 0.3 && def.habitat === "water" ? 1.35 : 1) * (a.young ? 1.15 : 1);
        if (d < 0.15 || (a.mode === Mode.Follow && d < 1.6)) {
          a.mode = Mode.Idle;
          a.timer = 20 + Math.floor(arng.next() * 60);
          break;
        }
        const s = Math.min(speed, d);
        const nx = a.x + (dx / d) * s, nz = a.z + (dz / d) * s;
        const tx = Math.floor(nx), tz = Math.floor(nz);
        if ((tx !== Math.floor(a.x) || tz !== Math.floor(a.z)) && !canEnter(world, a, tx, tz)) {
          a.mode = Mode.Idle;
          a.timer = 10 + Math.floor(arng.next() * 30);
          break;
        }
        a.x = nx, a.z = nz;
        a.stride += s;
        a.yaw += angleDiff(a.yaw, Math.atan2(dx, dz)) * 0.25;
        a.anim = AnimalAnim.Walk;
      }
    }
    // Height following is cheap when standing still and matters most while crossing tiles;
    // stagger static corrections so dozens of animals don't rescan the column every tick.
    if (a.anim === AnimalAnim.Walk || ((a.id + a.timer) % 5) === 0) {
      a.y += (animalY(world, a) - a.y) * 0.35;
    }
  }
}

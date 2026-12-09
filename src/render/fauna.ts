import { identity, mat4, rotateX, rotateY, rotateZ, scale, translate } from "../math.ts";
import { AnimalAnim, SPECIES } from "../sim/animals.ts";
import type { CatalogLookup, DesignContent, Role, Vec3 } from "../sim/catalog_types.ts";
import { FISH } from "../sim/fish.ts";
import { ANIMAL_READY, ANIMAL_YOUNG, SCHOOL_STRIDE } from "../sim/protocol.ts";
import { hash2 } from "../sim/rng.ts";
import type { World } from "../sim/world.ts";
import type { AnimalView } from "../simclient.ts";
import { ANCHOR, jointOf, meshDesign } from "./designs.ts";
import type { InstanceBatch, MeshLibrary, Rgb } from "./meshes.ts";

interface Gait {
  gait: number;
  sleepDrop: number;
  swims?: boolean;
  pecks?: boolean;
  hops?: boolean;
}

const GAITS: Record<string, Gait> = {
  sheep: { gait: 5, sleepDrop: 0.2 },
  cow: { gait: 3.5, sleepDrop: 0.34 },
  chicken: { gait: 12, sleepDrop: 0.08, pecks: true },
  duck: { gait: 0, sleepDrop: 0.03, swims: true },
  bunny: { gait: 7.5, sleepDrop: 0.08, hops: true },
  songbird: { gait: 14, sleepDrop: 0.04, hops: true },
  frog: { gait: 5, sleepDrop: 0.04, hops: true, swims: true },
  bee: { gait: 18, sleepDrop: 0, hops: true },
};

const LEAD_LEGS = new Set<Role>(["front left leg", "back right leg", "left leg"]);
const ANIMAL_ROLES: readonly Role[] = [
  "body",
  "product",
  "head",
  "eyes",
  "tail",
  "left leg",
  "right leg",
  "front left leg",
  "front right leg",
  "back left leg",
  "back right leg",
];

interface AnimalPiece {
  role: Role;
  id: number;
  at: Vec3;
  lead: boolean;
}

export class FaunaModels {
  private rigs = new Map<number, { designId: number; pieces: AnimalPiece[] }>();
  private catalog: CatalogLookup | null = null;

  constructor(private lib: MeshLibrary) {}

  pieces(catalog: CatalogLookup, species: number): AnimalPiece[] {
    if (catalog !== this.catalog) {
      this.catalog = catalog;
      this.rigs.clear();
    }
    const named = SPECIES[species] && catalog.byName(SPECIES[species].name);
    const design = named && catalog.current(named);
    const designId = design?.kind === "design" ? design.id : 0;
    const hit = this.rigs.get(species);
    if (hit?.designId === designId) return hit.pieces;
    const pieces: AnimalPiece[] = [];
    if (design?.kind === "design") {
      const content = design.content as DesignContent;
      for (const role of ANIMAL_ROLES) {
        if (!content.parts.some((p) => p.role === role)) continue;
        const pivot = jointOf(content, role);
        const id = this.lib.define(
          `animal:${design.id}:${role}`,
          (b) => meshDesign(b, catalog, content, { role, origin: pivot, sway: false }),
        );
        pieces.push({
          role,
          id,
          at: [pivot[0] - ANCHOR[0], pivot[1] - ANCHOR[1], pivot[2] - ANCHOR[2]],
          lead: LEAD_LEGS.has(role),
        });
      }
    }
    this.rigs.set(species, { designId, pieces });
    return pieces;
  }
}

const rootMat = mat4();
const pieceMat = mat4();

export function buildAnimals(
  animals: AnimalView[],
  time: number,
  out: InstanceBatch,
  models: FaunaModels,
  catalog: CatalogLookup,
) {
  for (let i = 0; i < animals.length; i++) {
    const a = animals[i];
    const def = SPECIES[a.species];
    const rig = def && GAITS[def.name];
    if (!rig) continue;
    const pieces = models.pieces(catalog, a.species);
    if (!pieces.length) continue;
    const t = time + a.id * 2.3;
    const walking = a.anim === AnimalAnim.Walk;
    const asleep = a.anim === AnimalAnim.Sleep;
    const grazing = a.anim === AnimalAnim.Graze;
    const swing = Math.sin(a.stride * rig.gait);
    let bob = walking
      ? (rig.hops
        ? Math.abs(Math.sin(a.stride * 4.2)) * 0.16
        : Math.abs(Math.cos(a.stride * rig.gait)) * 0.03)
      : Math.sin(t * 1.6) * 0.006;
    if (rig.swims) bob = Math.sin(t * 2.1) * 0.015;
    const young = (a.flags & ANIMAL_YOUNG) !== 0;
    if (young && walking) bob += Math.abs(Math.sin(a.stride * 5.4)) * 0.05;

    identity(rootMat);
    translate(rootMat, a.x, a.y + bob - (asleep ? rig.sleepDrop : 0), a.z);
    if (young) scale(rootMat, 0.62, 0.62, 0.62);
    rotateY(rootMat, a.yaw);
    if (rig.hops && walking) rotateX(rootMat, -Math.cos(a.stride * 4.2) * 0.16);
    if (rig.swims && grazing) rotateX(rootMat, 0.5 + Math.sin(t * 3) * 0.2);

    for (let k = 0; k < pieces.length; k++) {
      const piece = pieces[k];
      pieceMat.set(rootMat);
      translate(pieceMat, piece.at[0], piece.at[1], piece.at[2]);
      switch (piece.role) {
        case "head":
        case "eyes":
          if (grazing && !rig.swims) {
            const fast = rig.pecks;
            rotateX(
              pieceMat,
              0.75 + Math.max(0, Math.sin(t * (fast ? 9 : 3))) * (fast ? 0.5 : 0.15),
            );
          } else if (asleep) {
            rotateX(pieceMat, 0.5);
          } else {
            rotateY(pieceMat, Math.sin(t * 0.4) * 0.5 * Math.max(0, Math.sin(t * 0.17)));
            rotateX(pieceMat, walking ? Math.sin(a.stride * rig.gait * 2) * 0.05 : 0);
          }
          break;
        case "product": {
          const fullness = a.flags & ANIMAL_READY ? 1 : 0.78;
          scale(pieceMat, fullness, fullness, fullness);
          rotateZ(pieceMat, walking ? swing * 0.02 : 0);
          break;
        }
        case "body":
          rotateZ(pieceMat, walking ? swing * 0.025 : Math.sin(t * 1.6) * 0.008);
          break;
        case "tail":
          rotateY(pieceMat, Math.sin(t * 3.1) * 0.3 + (walking ? swing * 0.15 : 0));
          rotateX(pieceMat, Math.sin(t * 2.2) * 0.08);
          break;
        default:
          if (asleep) scale(pieceMat, 1, 0.3, 1);
          else if (walking) rotateX(pieceMat, (piece.lead ? swing : -swing) * 0.55);
      }
      out.add(piece.id, pieceMat);
    }
  }
}

const placeMat = mat4();
const at = (x: number, y: number, z: number) => translate(identity(placeMat), x, y, z);

const FISH_LOOKS: Record<
  string,
  { length: number; back: Rgb; belly: Rgb; fin: Rgb; patch?: Rgb }
> = {
  minnow: {
    length: 0.26,
    back: [0.95, 0.32, 0.06],
    belly: [0.98, 0.96, 0.92],
    fin: [0.98, 0.52, 0.15],
    patch: [0.92, 0.18, 0.04],
  },
  trout: {
    length: 0.44,
    back: [0.96, 0.94, 0.88],
    belly: [0.98, 0.96, 0.92],
    fin: [0.96, 0.58, 0.22],
    patch: [0.92, 0.28, 0.05],
  },
  perch: {
    length: 0.36,
    back: [0.98, 0.45, 0.08],
    belly: [0.98, 0.92, 0.82],
    fin: [0.95, 0.35, 0.06],
    patch: [0.98, 0.94, 0.88],
  },
  mackerel: {
    length: 0.36,
    back: [0.06, 0.22, 0.32],
    belly: [0.78, 0.84, 0.88],
    fin: [0.1, 0.28, 0.36],
  },
  cod: {
    length: 0.52,
    back: [0.24, 0.2, 0.14],
    belly: [0.68, 0.64, 0.56],
    fin: [0.28, 0.23, 0.16],
  },
};

export interface FishModel {
  body: number;
  tail: number;
  tailAt: number;
}

export function defineFishModels(lib: MeshLibrary): FishModel[] {
  return FISH.map((def) => {
    const look = FISH_LOOKS[def.name];
    const len = look.length;
    const tailAt = -0.4 * len;
    const body = lib.define(`fish.${def.name}.body`, (b) => {
      b.sphere(
        at(0, 0.02 * len, 0),
        [0.21 * len, 0.2 * len, 0.48 * len],
        { color: look.belly, rough: 0.35 },
        { detail: 2 },
      );
      b.sphere(
        at(0, 0.07 * len, 0.08 * len),
        [0.17 * len, 0.15 * len, 0.32 * len],
        { color: look.back, rough: 0.35 },
        { detail: 2 },
      );
      if (look.patch) {
        b.sphere(
          at(0, 0.08 * len, -0.14 * len),
          [0.14 * len, 0.12 * len, 0.18 * len],
          { color: look.patch, rough: 0.35 },
          { detail: 1 },
        );
        b.sphere(
          at(0, 0.06 * len, 0.28 * len),
          [0.12 * len, 0.1 * len, 0.14 * len],
          { color: look.patch, rough: 0.35 },
          { detail: 1 },
        );
      }
      b.box(
        at(0, 0.22 * len, -0.02 * len),
        [0.025 * len, 0.13 * len, 0.28 * len],
        { color: look.fin, rough: 0.4 },
        0.008 * len,
      );
      b.box(
        rotateY(at(-0.2 * len, -0.03 * len, 0.14 * len), 0.7),
        [0.02 * len, 0.1 * len, 0.18 * len],
        { color: look.fin, rough: 0.4 },
        0.006 * len,
      );
      b.box(
        rotateY(at(0.2 * len, -0.03 * len, 0.14 * len), -0.7),
        [0.02 * len, 0.1 * len, 0.18 * len],
        { color: look.fin, rough: 0.4 },
        0.006 * len,
      );
      b.sphere(
        at(-0.14 * len, 0.05 * len, 0.32 * len),
        [0.035 * len, 0.035 * len, 0.035 * len],
        { color: [0.04, 0.04, 0.06], rough: 0.2 },
        { detail: 1 },
      );
      b.sphere(
        at(0.14 * len, 0.05 * len, 0.32 * len),
        [0.035 * len, 0.035 * len, 0.035 * len],
        { color: [0.04, 0.04, 0.06], rough: 0.2 },
        { detail: 1 },
      );
    });
    const tail = lib.define(`fish.${def.name}.tail`, (b) => {
      b.box(
        rotateY(at(-0.06 * len, 0, -0.14 * len), Math.PI / 4 + 0.35),
        [0.03 * len, 0.26 * len, 0.22 * len],
        { color: look.fin, rough: 0.4 },
        0.008 * len,
      );
      b.box(
        rotateY(at(0.06 * len, 0, -0.14 * len), Math.PI / 4 - 0.35),
        [0.03 * len, 0.26 * len, 0.22 * len],
        { color: look.fin, rough: 0.4 },
        0.008 * len,
      );
    });
    return { body, tail, tailAt };
  });
}

const FISH_DEPTH = 0.32;
const JUMP_PERIOD = 23;

export function buildFish(
  schools: Float32Array,
  world: World,
  time: number,
  out: InstanceBatch,
  models: FishModel[],
) {
  for (let i = 0; i < schools.length; i += SCHOOL_STRIDE) {
    const id = schools[i];
    const species = schools[i + 1];
    const count = schools[i + 4];
    const model = models[species];
    if (!model) continue;
    const sx = schools[i + 2];
    const sz = schools[i + 3];
    const key = Math.floor(sz) * world.sizeX + Math.floor(sx);
    if (world.waterTop[key] < 0) continue;
    const surface = world.waterTop[key] + 1 - 0.12;
    const bed = world.heightAt(Math.floor(sx), Math.floor(sz)) + 1.1;
    const jump = ((time + id * 7.3) % JUMP_PERIOD) / JUMP_PERIOD;
    for (let f = 0; f < count; f++) {
      const h1 = hash2(id, f, 31);
      const h2 = hash2(id, f, 32);
      const dir = h1 < 0.5 ? 1 : -1;
      const angularSpeed = (0.35 + h2 * 0.4) * dir;
      const angle = time * angularSpeed + (f / count) * Math.PI * 2 + h1 * 3;
      const radius = 0.35 + h2 * 0.9;
      const x = sx + Math.cos(angle) * radius;
      const z = sz + Math.sin(angle) * radius;
      let y = Math.max(bed, surface - FISH_DEPTH - h1 * 0.15);
      let pitch = 0;
      let wet = 1;
      if (f === 0 && jump < 0.04) {
        const leapT = jump / 0.04;
        y = surface - 0.15 + Math.sin(Math.PI * leapT) * 0.55;
        pitch = (leapT - 0.5) * 2.2;
        wet = y > surface ? 0 : 1;
      }
      identity(pieceMat);
      translate(pieceMat, x, y, z);
      const swim = time * 11 + f;
      rotateY(
        pieceMat,
        Math.atan2(-Math.sin(angle) * dir, Math.cos(angle) * dir) + Math.sin(swim) * 0.06,
      );
      rotateX(pieceMat, pitch);
      const depth = Math.min(1, (surface - y) / 1.5);
      const attenuation = 1 - wet * (0.35 + depth * 0.3);
      const tintR = attenuation * 0.75 + 0.25 * (1 - wet);
      const tintG = attenuation * 0.95 + 0.05 * (1 - wet);
      out.add(model.body, pieceMat, tintR, tintG, attenuation);
      translate(pieceMat, 0, 0, model.tailAt);
      rotateY(pieceMat, Math.sin(swim - 0.7) * 0.48 * wet);
      out.add(model.tail, pieceMat, tintR, tintG, attenuation);
    }
  }
}

import { identity, mat4, rotateX, rotateY, rotateZ, scale, translate } from "../math.ts";
import type { CatalogLookup, DesignContent, DesignPart, Role, Vec3 } from "../sim/catalog_types.ts";
import type { FloatseeAppearance, HeadShape } from "../sim/floatsee.ts";
import { FIRE_STRIDE } from "../sim/protocol.ts";
import { Anim, DOWN_TICKS } from "../sim/sim_types.ts";
import type { AgentView, AnimalView } from "../simclient.ts";
import { DECAL_CYL, DECAL_FLAT, DECAL_SPHERE, type FloatseeDecals } from "./decals.ts";
import { ANCHOR, jointOf, meshDesign } from "./designs.ts";
import { buildFloatseeRig, type VillagerRig } from "./floatsee_mesh.ts";
import type { InstanceBatch, MeshLibrary, Rgb } from "./meshes.ts";

const WOOD: Rgb = [0.3, 0.16, 0.06];
const IRON: Rgb = [0.35, 0.36, 0.38];
const WHITE: Rgb = [1, 1, 1];
const EMPTY_ANIMALS: readonly AnimalView[] = [];
const EMPTY_FIRES = new Float32Array(0);
const HEAD_SPRING_SLOTS = 128;

const rootMat = mat4();
const partMat = mat4();
const torsoMat = mat4();
const limbMat = mat4();
const headMat = mat4();
const placeMat = mat4();
const decalMat = mat4();

interface FacePlacement {
  shape: number;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
}

const FACE_PLACEMENT: Record<HeadShape, FacePlacement> = {
  sphere: { shape: DECAL_SPHERE, x: 0, y: 0.31, z: 0.322, w: 0.72, h: 0.72 },
  cube: { shape: DECAL_FLAT, x: 0, y: 0.28, z: 0.278, w: 0.43, h: 0.39 },
  star: { shape: DECAL_FLAT, x: 0, y: 0.31, z: 0.188, w: 0.34, h: 0.32 },
  teacup: { shape: DECAL_CYL, x: 0, y: 0.27, z: 0.276, w: 0.66, h: 0.38 },
  cloud: { shape: DECAL_SPHERE, x: 0, y: 0.29, z: 0.288, w: 0.7, h: 0.64 },
  horned: { shape: DECAL_FLAT, x: 0, y: 0.26, z: 0.258, w: 0.41, h: 0.37 },
};

const POSED_ROLES: readonly Role[] = [
  "left leg",
  "right leg",
  "body",
  "left arm",
  "right arm",
  "head",
  "eyes",
];
const LEG_ROLES: readonly (readonly [number, Role])[] = [[-1, "left leg"], [1, "right leg"]];
const ARM_ROLES: readonly (readonly [number, Role])[] = [[-1, "left arm"], [1, "right arm"]];

export class BodyModels {
  readonly cube: number;
  readonly hoe: number;
  readonly rod: number;
  readonly hammer: number;
  readonly headSpring = new Float32Array(HEAD_SPRING_SLOTS * 4);
  private rigs = new Map<string, VillagerRig | null>();
  private catalog: CatalogLookup | null = null;

  constructor(private lib: MeshLibrary) {
    const at = (x: number, y: number, z: number) => translate(identity(placeMat), x, y, z);
    this.cube = lib.define("cube", (b) => b.box(null, [1, 1, 1], { color: WHITE }));
    this.hoe = lib.define("tool.hoe", (b) => {
      b.cylinder(
        rotateX(at(0, -0.34, -0.05), Math.PI / 2),
        0.03,
        0.03,
        0.78,
        { pattern: "log", color: WOOD },
        { segments: 12 },
      );
      b.box(at(0, -0.44, 0.71), [0.2, 0.22, 0.04], { color: IRON }, 0.01);
    });
    this.rod = lib.define("tool.rod", (b) => {
      b.cylinder(
        rotateX(at(0, -0.32, 0), 2.214),
        0.022,
        0.01,
        1.6,
        { pattern: "log", color: WOOD, sway: [0, 0.3] },
        { segments: 10 },
      );
      b.cylinder(rotateX(at(0, -1.28, 1.28), -1.845), 0.004, 0.004, 1.3, {
        color: [0.8, 0.8, 0.75],
      });
      b.sphere(
        translate(rotateX(at(0, -1.28, 1.28), -1.845), 0, 1.3, 0),
        [0.045, 0.045, 0.045],
        { color: [0.85, 0.12, 0.08] },
        { detail: 1 },
      );
    });
    this.hammer = lib.define("tool.hammer", (b) => {
      b.cylinder(
        rotateX(at(0, -0.34, -0.05), Math.PI / 2),
        0.03,
        0.03,
        0.78,
        { pattern: "log", color: WOOD },
        { segments: 12 },
      );
      b.box(at(0, -0.34, 0.69), [0.16, 0.16, 0.12], { color: IRON }, 0.02);
    });
  }

  villager(
    catalog: CatalogLookup,
    body: number | null,
    look: FloatseeAppearance,
  ): VillagerRig | null {
    if (catalog !== this.catalog) {
      this.catalog = catalog;
      this.rigs.clear();
      this.headSpring.fill(0);
    }
    const chosen = body === null ? undefined : catalog.get(body);
    const design = chosen && catalog.current(chosen);
    const hasBodyPart = design?.kind === "design" &&
      (design.content as DesignContent).parts.some((p) => p.role === "body");
    if (hasBodyPart && design) {
      const key = `design:${design.id}`;
      if (this.rigs.has(key)) return this.rigs.get(key)!;
      const content = design.content as DesignContent;
      const rig: VillagerRig = { pieces: {} };
      for (const role of POSED_ROLES) {
        const matchPart = role === "body"
          ? (p: DesignPart) => !p.role || !POSED_ROLES.includes(p.role) || p.role === "body"
          : (p: DesignPart) => p.role === role;
        if (!content.parts.some(matchPart)) continue;
        const pivot = jointOf(content, role);
        const id = this.lib.define(
          `villager:${key}:${role}`,
          (b) => meshDesign(b, catalog, content, { only: matchPart, origin: pivot, sway: false }),
        );
        rig.pieces[role] = {
          id,
          at: [pivot[0] - ANCHOR[0], pivot[1] - ANCHOR[1], pivot[2] - ANCHOR[2]],
        };
      }
      this.rigs.set(key, rig);
      return rig;
    }

    const hasFront = look.frontTee !== "none";
    const hasBack = look.backTee !== "none";
    const key = `floatsee:${look.head}:${look.colors.primary}:${look.colors.accent}:` +
      `${look.colors.glow}:${hasFront ? 1 : 0}:${hasBack ? 1 : 0}`;
    if (this.rigs.has(key)) return this.rigs.get(key)!;

    const rig = buildFloatseeRig(this.lib, key, look, hasFront, hasBack);
    this.rigs.set(key, rig);
    return rig;
  }
}

function translateToJoint(
  m: Float32Array,
  pieces: Partial<Record<Role, { id: number; at: Vec3 }>>,
  to: Role,
  from?: Role,
): Float32Array {
  const target = pieces[to]!.at;
  if (!from) return translate(m, target[0], target[1], target[2]);
  const origin = pieces[from]!.at;
  return translate(m, target[0] - origin[0], target[1] - origin[1], target[2] - origin[2]);
}

function stepHeadSpring(
  springs: Float32Array,
  agentId: number,
  targetYaw: number,
  targetPitch: number,
  time: number,
): [number, number] {
  const slot = (agentId % HEAD_SPRING_SLOTS) * 4;
  const lastTime = springs[slot + 3];
  const dt = lastTime ? Math.max(0, Math.min(0.06, time - lastTime)) : 0;
  if (!lastTime) {
    springs[slot] = targetYaw;
    springs[slot + 2] = targetPitch;
  }
  springs[slot + 1] += (targetYaw - springs[slot]) * 34 * dt;
  springs[slot + 1] *= Math.max(0, 1 - 10 * dt);
  springs[slot] += springs[slot + 1] * dt;
  springs[slot + 2] += (targetPitch - springs[slot + 2]) * Math.min(1, 13 * dt);
  springs[slot + 3] = time;
  return [springs[slot], springs[slot + 2]];
}

export function buildBodies(
  agents: AgentView[],
  time: number,
  out: InstanceBatch,
  models: BodyModels,
  catalog: CatalogLookup,
  decals?: FloatseeDecals,
  animals: readonly AnimalView[] = EMPTY_ANIMALS,
  rain = 0,
  fires: Float32Array = EMPTY_FIRES,
  timeOfDay = 0.5,
) {
  for (let i = 0; i < agents.length; i++) {
    const a = agents[i];
    const rig = models.villager(catalog, a.body, a.floatsee);
    if (!rig) continue;
    const pieces = rig.pieces;
    const t = time + a.id * 1.7;
    const phase = a.stride * 2.4;
    const walking = a.anim === Anim.Walk || a.anim === Anim.Wade || a.anim === Anim.Swim ||
      a.anim === Anim.Ride || a.anim === Anim.Row;

    let legSwing = 0;
    let armL = 0;
    let armR = 0;
    let bob = 0;
    let lean = 0;
    let headPitch = 0;
    let headYaw = 0;
    let crouch = 0;
    const work = 0.5 + 0.5 * Math.sin(t * 6);

    switch (a.anim) {
      case Anim.Walk:
        legSwing = (Math.sin(phase) + Math.sin(phase * 2) * 0.1) * 0.52;
        armL = -Math.sin(phase - 0.18) * 0.42;
        armR = Math.sin(phase - 0.18) * 0.42;
        bob = Math.abs(Math.cos(phase)) * 0.045;
        lean = 0.06;
        break;
      case Anim.Wade:
        legSwing = Math.sin(phase) * 0.42;
        armL = -Math.sin(phase) * 0.28;
        armR = Math.sin(phase) * 0.28;
        bob = Math.abs(Math.cos(phase)) * 0.065;
        lean = 0.1;
        break;
      case Anim.Swim: {
        const stroke = Math.sin(t * 5.2);
        legSwing = stroke * 0.28;
        armL = -1.1 + stroke * 0.7;
        armR = -1.1 - stroke * 0.7;
        bob = Math.sin(t * 2.2) * 0.04;
        lean = 0.48;
        headPitch = -0.18;
        break;
      }
      case Anim.Ride:
        crouch = 0.34;
        legSwing = 0.18;
        armL = -0.45;
        armR = -0.45;
        lean = 0.08;
        break;
      case Anim.Row: {
        const pull = Math.sin(t * 4.6);
        crouch = 0.34;
        legSwing = 0.14;
        armL = -1.15 + pull * 0.55;
        armR = -1.15 - pull * 0.55;
        lean = 0.16 + pull * 0.04;
        headPitch = 0.08;
        break;
      }
      case Anim.Till:
        armR = -2.0 + work * 1.4;
        armL = -0.9 + work * 0.5;
        lean = 0.14 + work * 0.1;
        headPitch = 0.28;
        break;
      case Anim.Plant:
        crouch = 0.18;
        armR = -0.85 + Math.sin(t * 4) * 0.25;
        armL = -0.45;
        lean = 0.3;
        headPitch = 0.4;
        break;
      case Anim.Harvest:
        crouch = 0.1;
        armR = -1.0 + Math.sin(t * 5) * 0.42;
        armL = -1.0 - Math.sin(t * 5) * 0.42;
        lean = 0.26;
        headPitch = 0.32;
        break;
      case Anim.Fish: {
        const twitch = Math.sin(t * 1.5) * 0.04 + Math.max(0, Math.sin(t * 7)) * 0.03;
        armR = -1.25 + twitch;
        armL = -0.95 + twitch;
        lean = 0.04;
        headPitch = 0.2;
        break;
      }
      case Anim.Build:
        armR = -2.2 + work * 1.3;
        armL = -0.3;
        lean = 0.1;
        break;
      case Anim.Eat: {
        const bite = Math.max(0, Math.sin(t * 5));
        armR = -1.9 + bite * 0.35;
        armL = -0.5;
        headPitch = -0.1 + bite * 0.1;
        lean = 0.05;
        break;
      }
      case Anim.Sleep:
        armL = armR = 0.05;
        bob = Math.sin(t * 1.1) * 0.01;
        headYaw = 0.25;
        break;
      default: {
        const breathe = Math.sin(t * 1.8);
        armL = 0.04 + breathe * 0.03;
        armR = -0.04 - breathe * 0.03;
        bob = breathe * 0.008;
        headYaw = Math.sin(t * 0.37) * 0.42 * Math.max(0, Math.sin(t * 0.13));
        headPitch = Math.sin(t * 0.23) * 0.07;
        let tx = 0;
        let tz = 0;
        let bestDistSq = 64;
        let nearVillager = false;
        for (let j = 0; j < agents.length; j++) {
          const other = agents[j];
          if (other.id === a.id) continue;
          const dx = other.x - a.x;
          const dz = other.z - a.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            tx = dx;
            tz = dz;
            nearVillager = d2 < 25;
          }
        }
        for (let j = 0; j < animals.length; j++) {
          const other = animals[j];
          const dx = other.x - a.x;
          const dz = other.z - a.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            tx = dx;
            tz = dz;
          }
        }
        if (bestDistSq < 64) {
          let turn = Math.atan2(tx, tz) - a.yaw;
          while (turn > Math.PI) turn -= Math.PI * 2;
          while (turn < -Math.PI) turn += Math.PI * 2;
          headYaw = Math.max(-0.78, Math.min(0.78, turn));
          headPitch = Math.max(headPitch, -0.08);
        }
        if (nearVillager) {
          const waveCycle = (time / 15 + a.id * 0.173) % 1;
          if (waveCycle < 0.16) {
            armR = -2.15 + Math.sin(time * 8) * 0.35;
            headYaw *= 0.55;
          }
        }
        if (rain > 0.25) {
          const rainCycle = (time / 11 + a.id * 0.311) % 1;
          if (rainCycle < 0.2) {
            headPitch = -0.36;
            headYaw = Math.sin(time * 7.2) * 0.12;
          } else if (rainCycle < 0.27) {
            headYaw = Math.sin(time * 18) * 0.16;
          }
        }
        if (timeOfDay < 0.24 || timeOfDay > 0.78) {
          for (let f = 0; f < fires.length; f += FIRE_STRIDE) {
            const fx = (fires[f] + fires[f + 1]) / 2 - a.x;
            const fz = (fires[f + 4] + fires[f + 5]) / 2 - a.z;
            if (fx * fx + fz * fz < 3.5 * 3.5) {
              armL = Math.min(armL, -0.82 + Math.sin(t * 1.6) * 0.05);
              armR = Math.min(armR, -0.86 + Math.cos(t * 1.4) * 0.05);
              headPitch = Math.max(headPitch, 0.03);
              break;
            }
          }
        }
      }
    }

    if (a.carrying && a.anim !== Anim.Fall) armL = armR = -2.7;
    let fall = 0;
    if (a.anim === Anim.Fall || a.down > 0) {
      const progress = 1 - Math.min(1, a.down / DOWN_TICKS);
      fall = progress < 0.2 ? progress / 0.2 : progress < 0.7 ? 1 : (1 - progress) / 0.3;
      fall = 1.45 * fall * fall * (3 - 2 * fall);
      armL = (-1.5 * fall) / 1.45;
      armR = (-1.5 * fall) / 1.45;
      legSwing = 0;
      headPitch = 0;
      lean = 0;
      bob = 0;
    }

    identity(rootMat);
    translate(rootMat, a.x, a.y + bob - crouch, a.z);
    rotateY(rootMat, a.yaw);
    if (walking) translate(rootMat, Math.sin(phase) * 0.025, 0, 0);
    if (fall) rotateX(rootMat, -fall);
    const asleep = a.anim === Anim.Sleep;
    if (asleep) {
      translate(rootMat, 0, 0.12, 0.95);
      rotateX(rootMat, -Math.PI / 2);
    }

    for (let l = 0; l < LEG_ROLES.length; l++) {
      const [side, role] = LEG_ROLES[l];
      const leg = pieces[role];
      if (!leg) continue;
      partMat.set(rootMat);
      translate(translateToJoint(partMat, pieces, role), 0, crouch * 0.5, 0);
      rotateX(partMat, (walking ? side * legSwing : 0) - crouch * 1.1);
      out.add(leg.id, partMat, 1, 1, 1);
    }
    if (!pieces.body) continue;

    const torsoTwist = walking ? -Math.sin(phase) * 0.08 : 0;
    torsoMat.set(rootMat);
    translateToJoint(torsoMat, pieces, "body");
    rotateY(torsoMat, torsoTwist);
    rotateX(torsoMat, lean);
    out.add(pieces.body.id, torsoMat, 1, 1, 1);

    if (rig.floatsee && decals) {
      const frontLayer = decals.teeLayer(a.floatsee.frontTee);
      if (frontLayer >= 0) {
        decalMat.set(torsoMat);
        translate(decalMat, 0, 0.36, 0.334);
        rotateX(decalMat, -0.17);
        scale(decalMat, 0.23, 0.25, 1);
        decals.add(DECAL_FLAT, decalMat, frontLayer, false);
      }
      const backLayer = decals.teeLayer(a.floatsee.backTee);
      if (backLayer >= 0) {
        decalMat.set(torsoMat);
        translate(decalMat, 0, 0.36, -0.336);
        rotateY(decalMat, Math.PI);
        rotateX(decalMat, -0.17);
        scale(decalMat, 0.285, 0.315, 1);
        decals.add(DECAL_FLAT, decalMat, backLayer, false);
      }
    }

    for (let r = 0; r < ARM_ROLES.length; r++) {
      const [side, role] = ARM_ROLES[r];
      const arm = pieces[role];
      if (!arm) continue;
      limbMat.set(torsoMat);
      translateToJoint(limbMat, pieces, role, "body");
      rotateX(limbMat, side < 0 ? armL : armR);
      out.add(arm.id, limbMat, 1, 1, 1);
      if (side > 0) {
        if (a.anim === Anim.Till) out.add(models.hoe, limbMat, 1, 1, 1);
        else if (a.anim === Anim.Build) out.add(models.hammer, limbMat, 1, 1, 1);
        else if (a.anim === Anim.Fish) out.add(models.rod, limbMat, 1, 1, 1);
      }
    }

    if (!pieces.head) continue;
    headMat.set(torsoMat);
    translateToJoint(headMat, pieces, "head", "body");
    if (rig.floatsee) {
      const hover = asleep ? -0.04 : Math.sin(t * 2.4) * 0.036;
      const swayZ = asleep ? 0 : Math.sin(t * 1.45) * 0.04;
      translate(headMat, 0, hover, 0);
      rotateZ(headMat, swayZ);
    }
    const targetYaw = headYaw - torsoTwist * 0.65;
    const targetPitch = headPitch - (walking ? lean * 0.5 : 0);
    const [springYaw, springPitch] = stepHeadSpring(
      models.headSpring,
      a.id,
      targetYaw,
      targetPitch,
      time,
    );
    rotateY(headMat, springYaw);
    rotateX(headMat, springPitch);
    out.add(pieces.head.id, headMat, 1, 1, 1);

    if (rig.floatsee && decals) {
      const fp = FACE_PLACEMENT[a.floatsee.head] ?? FACE_PLACEMENT.sphere;
      const exprLayer = decals.expressionLayer(
        a.expression,
        a.floatsee.expressions[a.expression],
        a.floatsee.colors.glow,
      );
      const blink = asleep ? 0.18 : a.expression === "happy" && (t % 4.7) < 0.11 ? 0.22 : 1;
      decalMat.set(headMat);
      translate(decalMat, fp.x, fp.y, fp.z);
      scale(decalMat, fp.w, fp.h * blink, fp.w);
      decals.add(fp.shape, decalMat, exprLayer, true, 1.85);
    } else if (pieces.eyes) {
      const blink = asleep || (t % 4.3) < 0.12 ? 0.15 : 1;
      partMat.set(headMat);
      out.add(
        pieces.eyes.id,
        scale(translateToJoint(partMat, pieces, "eyes", "head"), 1, blink, 1),
      );
    }
  }
}

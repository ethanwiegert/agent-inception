import type { CatalogLookup, DesignContent, Vec3 } from "./catalog_types.ts";
import { BroadphaseGrid, CandidateManifold, ContactBuffer } from "./physics_broadphase.ts";
import { Narrowphase } from "./physics_collide.ts";
import { MAX_PIECES_PER_OBJECT, mul3, PAIR_INDEX_SHIFT, quatMatrix } from "./physics_math.ts";
import {
  type Assembly,
  type BodyState,
  compileAssembly,
  ensurePieces,
  GRAVITY,
  type Hit,
  LAND_SPEED,
  type Mover,
  piecePoseOf,
  RuntimeBody,
  type Shape,
  SURFACE_DROP,
} from "./physics_shapes.ts";
import { ConstraintSolver } from "./physics_solver.ts";
import { WaterFlow } from "./waterflow.ts";
import type { World } from "./world.ts";

export {
  lean,
  MAX_PIECES_PER_OBJECT,
  partAxes,
  type Quat,
  quatConj,
  quatMatrix,
  quatMul,
  transformPointInto,
  wornPos,
  yawQuat,
} from "./physics_math.ts";
export {
  type Assembly,
  type BodyState,
  compileAssembly,
  compileShape,
  ensurePieces,
  foldPieces,
  GRAVITY,
  type Hit,
  type JointDef,
  type JointState,
  Kind,
  LAND_SPEED,
  MOTOR_TORQUE,
  type Mover,
  type PartShape,
  piecePoseOf,
  type PieceState,
  poseBoxes,
  SERVO_TORQUE,
  type Shape,
  SURFACE_DROP,
} from "./physics_shapes.ts";

const SUBSTEPS = 2;
const STACKED_ITERATIONS = 8;
const SIMPLE_ITERATIONS = 4;
const MAX_SPEED = 25;
const MAX_SPIN = 20;
const SLEEP_TICKS = 4;
const AIR_DRAG = 0.02;
const AIR_SPIN_DRAG = 0.2;
const WATER_DRAG = 1.6;
const WATER_SPIN_DRAG = 2;
const ROLL_DRAG = 1.2;
const GROUND_DRAG = 1.0;
const REST_DAMP_SPEED = 0.35;
const REST_DAMP = 12;
const SLEEP_POS_EPS = 0.005;
const TETHER_REACH = 8;

const scratchMatA = new Float64Array(9);
const scratchMatB = new Float64Array(9);
const scratchMatC = new Float64Array(9);

export class Physics {
  private runtimeBodies = new Map<number, RuntimeBody>();
  private assemblies = new Map<number, Assembly>();
  private shapesVersion = -1;
  private contacts = new ContactBuffer();
  private manifold = new CandidateManifold();
  private broadphase = new BroadphaseGrid();
  private narrowphase: Narrowphase;
  private solver: ConstraintSolver;
  private awake: RuntimeBody[] = [];
  private all: RuntimeBody[] = [];
  private jointed: RuntimeBody[] = [];
  private settleStamp = 0;
  private islandParent = new Int32Array(0);
  private islandBins = new Map<RuntimeBody, BodyState[]>();
  private movers: Mover[] = [];
  private readonly flowScratch: [number, number] = [0, 0];

  readonly hits: Hit[] = [];
  readonly landings: { body: BodyState; speed: number }[] = [];
  readonly moved: BodyState[] = [];
  readonly flow: WaterFlow;
  wind: [number, number, number] = [0, 0, 0];

  constructor(readonly world: World, public catalog: CatalogLookup) {
    this.flow = new WaterFlow(world);
    this.narrowphase = new Narrowphase(world, this.manifold, this.contacts);
    this.solver = new ConstraintSolver(this.contacts);
  }

  assembly(design: number): Assembly | null {
    if (this.shapesVersion !== this.catalog.version) {
      this.assemblies.clear();
      this.shapesVersion = this.catalog.version;
    }
    let assembly = this.assemblies.get(design);
    if (assembly) return assembly;
    const entry = this.catalog.get(design);
    if (entry?.kind !== "design") return null;
    assembly = compileAssembly(this.catalog, entry.content as DesignContent);
    this.assemblies.set(design, assembly);
    return assembly;
  }

  shape(design: number): Shape | null {
    return this.assembly(design)?.shapes[0] ?? null;
  }

  mass(design: number): number {
    return this.assembly(design)?.mass ?? 0;
  }

  centerInto(body: BodyState, out: Vec3): Vec3 {
    const shape = this.shape(body.design);
    const rot = quatMatrix(body.rot, scratchMatA);
    const com = shape?.com ?? [0, 0, 0];
    out[0] = body.pos[0] + rot[0] * com[0] + rot[1] * com[1] + rot[2] * com[2];
    out[1] = body.pos[1] + rot[3] * com[0] + rot[4] * com[1] + rot[5] * com[2];
    out[2] = body.pos[2] + rot[6] * com[0] + rot[7] * com[1] + rot[8] * com[2];
    return out;
  }

  center(body: BodyState): Vec3 {
    return this.centerInto(body, [0, 0, 0]);
  }

  lowest(design: number, rot: ArrayLike<number>): number {
    const assembly = this.assembly(design);
    if (!assembly) return 0;
    const mat = quatMatrix(rot, scratchMatB);
    const rootCom = assembly.shapes[0].com;
    let lowestY = 0;
    for (const shape of assembly.shapes) {
      const ox = shape.com[0] - rootCom[0];
      const oy = shape.com[1] - rootCom[1];
      const oz = shape.com[2] - rootCom[2];
      const pts = shape.points;
      for (let i = 0; i < pts.length; i += 3) {
        const y = mat[3] * (ox + pts[i]) + mat[4] * (oy + pts[i + 1]) + mat[5] * (oz + pts[i + 2]);
        if (y < lowestY) lowestY = y;
      }
      if (shape.hasSpheres) {
        for (const part of shape.parts) {
          if (!part.sphereRadius) continue;
          const y = mat[3] * (ox + part.center[0]) +
            mat[4] * (oy + part.center[1]) +
            mat[5] * (oz + part.center[2]) -
            part.sphereRadius;
          if (y < lowestY) lowestY = y;
        }
      }
    }
    return lowestY;
  }

  wake(body: BodyState) {
    const assembly = this.assembly(body.design);
    if (!assembly?.movable || body.held) return;
    if (!body.asleep) {
      this.wakeObject(body);
      return;
    }
    const seed = this.runtimeBodies.get(body.id * MAX_PIECES_PER_OBJECT);
    const islandRoot = seed?.island ?? null;
    if (!islandRoot) {
      this.wakeObject(body);
      return;
    }
    const members = this.islandBins.get(islandRoot);
    if (members?.length) {
      for (const member of members) this.wakeObject(member);
      return;
    }
    for (const rt of this.all) {
      if (rt.island === islandRoot) this.wakeObject(rt.body);
    }
  }

  applyImpulse(
    body: BodyState,
    px: number,
    py: number,
    pz: number,
    jx: number,
    jy: number,
    jz: number,
  ) {
    const shape = this.shape(body.design);
    if (!shape || shape.fixed || body.held) return;
    this.wake(body);
    const center = this.center(body);
    const rot = quatMatrix(body.rot, scratchMatA);
    const invIw = scratchMatB;
    mul3(rot, shape.invI, scratchMatC);
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        invIw[i * 3 + j] = scratchMatC[i * 3] * rot[j * 3] +
          scratchMatC[i * 3 + 1] * rot[j * 3 + 1] +
          scratchMatC[i * 3 + 2] * rot[j * 3 + 2];
      }
    }
    const rx = px - center[0];
    const ry = py - center[1];
    const rz = pz - center[2];
    const tx = ry * jz - rz * jy;
    const ty = rz * jx - rx * jz;
    const tz = rx * jy - ry * jx;
    body.vel = [
      body.vel[0] + jx * shape.invMass,
      body.vel[1] + jy * shape.invMass,
      body.vel[2] + jz * shape.invMass,
    ];
    body.spin = [
      body.spin[0] + invIw[0] * tx + invIw[1] * ty + invIw[2] * tz,
      body.spin[1] + invIw[3] * tx + invIw[4] * ty + invIw[5] * tz,
      body.spin[2] + invIw[6] * tx + invIw[7] * ty + invIw[8] * tz,
    ];
  }

  applyForce(
    body: BodyState,
    px: number,
    py: number,
    pz: number,
    fx: number,
    fy: number,
    fz: number,
  ) {
    const shape = this.shape(body.design);
    if (!shape || shape.fixed || body.held) return;
    this.wake(body);
    const center = this.center(body);
    const rx = px - center[0];
    const ry = py - center[1];
    const rz = pz - center[2];
    const force = body.force ??= [0, 0, 0, 0, 0, 0];
    force[0] += fx;
    force[1] += fy;
    force[2] += fz;
    force[3] += ry * fz - rz * fy;
    force[4] += rz * fx - rx * fz;
    force[5] += rx * fy - ry * fx;
  }

  reach(body: BodyState, dx: number, dz: number): number {
    const assembly = this.assembly(body.design);
    if (!assembly) return 0.5;
    const rootCenter = this.center(body);
    let maxReach = 0;
    for (let k = 0; k < assembly.shapes.length; k++) {
      const shape = assembly.shapes[k];
      const pose = piecePoseOf(body, k);
      const rot = quatMatrix(pose.rot, scratchMatA);
      const com = shape.com;
      const ox = pose.pos[0] + rot[0] * com[0] + rot[1] * com[1] + rot[2] * com[2] - rootCenter[0];
      const oz = pose.pos[2] + rot[6] * com[0] + rot[7] * com[1] + rot[8] * com[2] - rootCenter[2];
      const projX0 = rot[0] * dx + rot[6] * dz;
      const projX1 = rot[1] * dx + rot[7] * dz;
      const projX2 = rot[2] * dx + rot[8] * dz;
      const baseProj = ox * dx + oz * dz;
      const pts = shape.points;
      for (let i = 0; i < pts.length; i += 3) {
        const proj = baseProj + projX0 * pts[i] + projX1 * pts[i + 1] + projX2 * pts[i + 2];
        if (proj > maxReach) maxReach = proj;
      }
      if (shape.hasSpheres) {
        for (const part of shape.parts) {
          if (!part.sphereRadius) continue;
          const proj = baseProj +
            projX0 * part.center[0] +
            projX1 * part.center[1] +
            projX2 * part.center[2] +
            part.sphereRadius;
          if (proj > maxReach) maxReach = proj;
        }
      }
    }
    return maxReach;
  }

  wakeNear(list: BodyState[], x: number, y: number, z: number, radius: number) {
    for (const body of list) {
      if (!body.asleep) continue;
      const assembly = this.assembly(body.design);
      if (!assembly?.movable) continue;
      for (let k = 0; k < assembly.shapes.length; k++) {
        const pose = piecePoseOf(body, k);
        const shape = assembly.shapes[k];
        const rot = quatMatrix(pose.rot, scratchMatA);
        const com = shape.com;
        const cx = pose.pos[0] + rot[0] * com[0] + rot[1] * com[1] + rot[2] * com[2];
        const cy = pose.pos[1] + rot[3] * com[0] + rot[4] * com[1] + rot[5] * com[2];
        const cz = pose.pos[2] + rot[6] * com[0] + rot[7] * com[1] + rot[8] * com[2];
        if (Math.hypot(cx - x, cy - y, cz - z) <= shape.radius + radius) {
          this.wake(body);
          break;
        }
      }
    }
  }

  forget(id: number) {
    for (let k = 0; k < MAX_PIECES_PER_OBJECT; k++) {
      this.runtimeBodies.delete(id * MAX_PIECES_PER_OBJECT + k);
    }
  }

  step(list: BodyState[], movers: Mover[], dt: number) {
    this.hits.length = 0;
    this.landings.length = 0;
    this.moved.length = 0;
    this.movers = movers;
    this.solver.resetMovers(movers.length);

    const awake = this.awake;
    const all = this.all;
    const jointed = this.jointed;
    awake.length = 0;
    all.length = 0;
    jointed.length = 0;

    for (const body of list) {
      if (body.held) continue;
      const assembly = this.assembly(body.design);
      if (!assembly) continue;
      if (assembly.shapes.length > 1 || assembly.joints.length) ensurePieces(body, assembly);
      let group: RuntimeBody[] | null = null;
      for (let k = 0; k < assembly.shapes.length; k++) {
        const rt = this.syncBody(body, k, assembly.shapes[k]);
        if (k === 0) group = rt.group;
        else if (rt.group !== group) rt.group = group!;
        group![k] = rt;
        rt.allIndex = all.length;
        all.push(rt);
        rt.queued = rt.dynamic;
        if (rt.dynamic) awake.push(rt);
      }
      group!.length = assembly.shapes.length;
      if (assembly.joints.length) {
        for (const rt of group!) {
          if (rt.dynamic) {
            jointed.push(group![0]);
            break;
          }
        }
      }
    }

    this.broadphase.valid = false;
    if (movers.length) {
      this.broadphase.binMovers(movers, this.world);
      this.wakeByMovers();
    }
    if (!awake.length) return;

    for (const rt of awake) {
      rt.impact = 0;
      rt.startPos.set(rt.pos);
      rt.startQuat.set(rt.quat);
    }

    const h = dt / SUBSTEPS;
    for (let stepIdx = 0; stepIdx < SUBSTEPS; stepIdx++) this.substep(h);

    this.computeIslands();
    const stamp = ++this.settleStamp;
    for (const rt of awake) this.writeBack(rt);
    for (const rt of awake) {
      if (rt.group[0].settleStamp === stamp) continue;
      rt.group[0].settleStamp = stamp;
      this.settleGroup(rt.group);
    }
    for (const body of list) delete body.force;
    this.sleepIslands(dt);
  }

  private wakeObject(body: BodyState) {
    const assembly = this.assembly(body.design);
    if (!assembly?.movable || body.held) return;
    if (body.asleep) body.asleep = false;
    body.still = 0;
    const seed = this.runtimeBodies.get(body.id * MAX_PIECES_PER_OBJECT);
    if (seed) seed.motion = -1;
    for (let k = 0; k < assembly.shapes.length; k++) {
      const rt = this.runtimeBodies.get(body.id * MAX_PIECES_PER_OBJECT + k);
      if (rt) rt.posed = false;
    }
  }

  private wakeByMovers() {
    const movers = this.movers;
    const all = this.all;
    let wokeAny = false;
    for (let i = 0; i < all.length; i++) {
      const rt = all[i];
      if (rt.dynamic || rt.shape.fixed) continue;
      const found = this.broadphase.queryMoversNear(rt.pos[0], rt.pos[2], rt.shape.radius);
      if (!found) continue;
      const list = this.broadphase.moverList;
      const r = rt.shape.radius;
      const p = rt.pos;
      for (let mi = 0; mi < found; mi++) {
        const mover = movers[list[mi]];
        if (Math.abs(mover.vx) + Math.abs(mover.vz) < 0.2) continue;
        const reach = r + mover.radius;
        const dx = mover.x - p[0];
        const dz = mover.z - p[2];
        if (dx * dx + dz * dz >= reach * reach) continue;
        if (p[1] - r >= mover.y + mover.top || p[1] + r <= mover.y) continue;
        this.wake(rt.body);
        wokeAny = true;
        break;
      }
    }
    if (!wokeAny) return;
    for (let i = 0; i < all.length; i++) {
      const rt = all[i];
      if (rt.queued || rt.shape.fixed || rt.body.asleep || rt.body.held) continue;
      rt.dynamic = true;
      rt.invMass = rt.shape.invMass;
      rt.queued = true;
      this.awake.push(rt);
      const group = rt.group;
      if (group.length > 1 && !this.jointed.includes(group[0])) this.jointed.push(group[0]);
    }
  }

  private syncBody(body: BodyState, piece: number, shape: Shape): RuntimeBody {
    const key = body.id * MAX_PIECES_PER_OBJECT + piece;
    let rt = this.runtimeBodies.get(key);
    if (!rt || rt.body !== body) {
      rt = new RuntimeBody(body, piece);
      this.runtimeBodies.set(key, rt);
    }
    rt.poseState = piece ? body.pieces![piece - 1] : body;
    if (rt.shape !== shape) {
      rt.shape = shape;
      rt.posed = false;
      rt.worldPoints = new Float64Array(shape.points.length);
      rt.partCenters = new Float64Array(shape.parts.length * 3);
      rt.partRots = new Float64Array(shape.parts.length * 9);
    }
    rt.dynamic = !shape.fixed && !body.asleep && !body.held;
    rt.invMass = rt.dynamic ? shape.invMass : 0;
    if (rt.dynamic || !rt.posed) {
      const state = rt.poseState;
      rt.quat.set(state.rot);
      const rot = quatMatrix(rt.quat, rt.rot);
      const com = shape.com;
      rt.pos[0] = state.pos[0] + rot[0] * com[0] + rot[1] * com[1] + rot[2] * com[2];
      rt.pos[1] = state.pos[1] + rot[3] * com[0] + rot[4] * com[1] + rot[5] * com[2];
      rt.pos[2] = state.pos[2] + rot[6] * com[0] + rot[7] * com[1] + rot[8] * com[2];
      if (rt.dynamic) {
        rt.vel[0] = state.vel[0];
        rt.vel[1] = state.vel[1];
        rt.vel[2] = state.vel[2];
        rt.spin[0] = state.spin[0];
        rt.spin[1] = state.spin[1];
        rt.spin[2] = state.spin[2];
      } else {
        rt.vel.fill(0);
        rt.spin.fill(0);
      }
      this.updatePoseDerived(rt);
    }
    return rt;
  }

  private updatePoseDerived(rt: RuntimeBody) {
    const shape = rt.shape;
    const rot = rt.rot;
    const p = rt.pos;
    const box = shape.box;
    const ext = rt.halfExtents;
    ext[0] = Math.abs(rot[0]) * box[0] + Math.abs(rot[1]) * box[1] + Math.abs(rot[2]) * box[2];
    ext[1] = Math.abs(rot[3]) * box[0] + Math.abs(rot[4]) * box[1] + Math.abs(rot[5]) * box[2];
    ext[2] = Math.abs(rot[6]) * box[0] + Math.abs(rot[7]) * box[1] + Math.abs(rot[8]) * box[2];

    const pts = shape.points;
    const out = rt.worldPoints;
    const px = p[0];
    const py = p[1];
    const pz = p[2];
    const r0 = rot[0];
    const r1 = rot[1];
    const r2 = rot[2];
    const r3 = rot[3];
    const r4 = rot[4];
    const r5 = rot[5];
    const r6 = rot[6];
    const r7 = rot[7];
    const r8 = rot[8];
    for (let i = 0; i < pts.length; i += 3) {
      const x = pts[i];
      const y = pts[i + 1];
      const z = pts[i + 2];
      out[i] = px + r0 * x + r1 * y + r2 * z;
      out[i + 1] = py + r3 * x + r4 * y + r5 * z;
      out[i + 2] = pz + r6 * x + r7 * y + r8 * z;
    }

    const parts = shape.parts;
    for (let j = 0; j < parts.length; j++) {
      const c = parts[j].center;
      const dst = j * 3;
      rt.partCenters[dst] = px + r0 * c[0] + r1 * c[1] + r2 * c[2];
      rt.partCenters[dst + 1] = py + r3 * c[0] + r4 * c[1] + r5 * c[2];
      rt.partCenters[dst + 2] = pz + r6 * c[0] + r7 * c[1] + r8 * c[2];
      mul3(rot, parts[j].rot, rt.partRots, j * 9);
    }

    mul3(rot, shape.invI, scratchMatA);
    const invIw = rt.invIw;
    for (let i = 0; i < 3; i++) {
      const row = i * 3;
      const a0 = scratchMatA[row];
      const a1 = scratchMatA[row + 1];
      const a2 = scratchMatA[row + 2];
      invIw[row] = a0 * r0 + a1 * r1 + a2 * r2;
      invIw[row + 1] = a0 * r3 + a1 * r4 + a2 * r5;
      invIw[row + 2] = a0 * r6 + a1 * r7 + a2 * r8;
    }
    rt.posed = true;
  }

  private substep(h: number) {
    for (const rt of this.awake) this.applyExternalForces(rt, h);
    this.contacts.count = 0;
    const hasMovers = this.movers.length > 0;
    for (const rt of this.awake) {
      rt.contact = false;
      this.narrowphase.collideWorld(rt);
      if (hasMovers) this.narrowphase.collideMovers(rt, this.movers, this.broadphase);
    }

    const all = this.all;
    if (!this.broadphase.valid) this.broadphase.buildBodyPairs(all);
    const pairs = this.broadphase.pairs;
    const pairCount = this.broadphase.pairCount;
    for (let i = 0; i < pairCount; i++) {
      const packed = pairs[i];
      const idxA = Math.floor(packed / PAIR_INDEX_SHIFT);
      const idxB = packed - idxA * PAIR_INDEX_SHIFT;
      const a = all[idxA];
      const b = all[idxB];
      if (!a.dynamic && !b.dynamic) continue;
      if (a.body === b.body) continue;
      if (
        Math.abs(a.pos[0] - b.pos[0]) > a.halfExtents[0] + b.halfExtents[0] ||
        Math.abs(a.pos[1] - b.pos[1]) > a.halfExtents[1] + b.halfExtents[1] ||
        Math.abs(a.pos[2] - b.pos[2]) > a.halfExtents[2] + b.halfExtents[2]
      ) {
        continue;
      }
      this.narrowphase.collidePair(a, b);
    }

    const hasComplexConstraints = this.solver.prepare(
      this.awake,
      this.jointed,
      this.movers,
      h,
      (design) => this.assembly(design),
      (body) => this.wake(body),
    );
    const iterations = hasComplexConstraints ? STACKED_ITERATIONS : SIMPLE_ITERATIONS;
    for (let iter = 0; iter < iterations; iter++) this.solver.solveIteration();
    this.solver.unload(this.awake);
    if (hasMovers) this.solver.reportHits(this.hits);
    for (const rt of this.awake) this.integrate(rt, h);
  }

  private applyExternalForces(rt: RuntimeBody, h: number) {
    const v = rt.vel;
    const w = rt.spin;
    const shape = rt.shape;
    const world = this.world;
    v[1] -= GRAVITY * h;

    const steadyForce = rt.piece ? undefined : rt.body.force;
    if (steadyForce) {
      const invIw = rt.invIw;
      const scale = rt.invMass * h;
      v[0] += steadyForce[0] * scale;
      v[1] += steadyForce[1] * scale;
      v[2] += steadyForce[2] * scale;
      w[0] += (invIw[0] * steadyForce[3] + invIw[1] * steadyForce[4] + invIw[2] * steadyForce[5]) *
        h;
      w[1] += (invIw[3] * steadyForce[3] + invIw[4] * steadyForce[4] + invIw[5] * steadyForce[5]) *
        h;
      w[2] += (invIw[6] * steadyForce[3] + invIw[7] * steadyForce[4] + invIw[8] * steadyForce[5]) *
        h;
    }

    const [windX, windZ, windSpeed] = this.wind;
    let submergedVolume = 0;
    const parts = shape.parts;
    const sizeX = world.sizeX;
    const sizeZ = world.sizeZ;
    for (let j = 0; j < parts.length; j++) {
      const part = parts[j];
      const c = j * 3;
      const cx = rt.partCenters[c];
      const cy = rt.partCenters[c + 1];
      const cz = rt.partCenters[c + 2];
      const ix = Math.floor(cx);
      const iz = Math.floor(cz);
      if (ix < 0 || iz < 0 || ix >= sizeX || iz >= sizeZ) continue;
      const water = world.waterTop[iz * sizeX + ix];
      if (water < 0) continue;
      const rot = rt.partRots;
      const o = j * 9;
      const half = part.half;
      const verticalExtent = Math.abs(rot[o + 3]) * half[0] +
        Math.abs(rot[o + 4]) * half[1] +
        Math.abs(rot[o + 5]) * half[2];
      const surface = water + 1 - SURFACE_DROP;
      const submergedFraction = Math.max(
        0,
        Math.min(1, (surface - (cy - verticalExtent)) / Math.max(0.02, 2 * verticalExtent)),
      );
      if (!submergedFraction) continue;
      submergedVolume += part.volume * submergedFraction;
      const lift = part.volume * submergedFraction * GRAVITY * h;
      v[1] += lift * rt.invMass;
      const rx = cx - rt.pos[0];
      const rz = cz - rt.pos[2];
      const tx = -rz * lift;
      const tz = rx * lift;
      const invIw = rt.invIw;
      w[0] += invIw[0] * tx + invIw[2] * tz;
      w[1] += invIw[3] * tx + invIw[5] * tz;
      w[2] += invIw[6] * tx + invIw[8] * tz;
    }

    if (windSpeed > 1.0 && shape.hasSails) {
      for (let j = 0; j < parts.length; j++) {
        const part = parts[j];
        if (!part.sail) continue;
        const c = j * 3;
        const cx = rt.partCenters[c];
        const cy = rt.partCenters[c + 1];
        const cz = rt.partCenters[c + 2];
        const force = windSpeed * windSpeed * 0.028 * Math.cbrt(part.volume * part.volume) * h;
        const fx = windX * force;
        const fz = windZ * force;
        v[0] += fx * rt.invMass;
        v[2] += fz * rt.invMass;
        const rx = cx - rt.pos[0];
        const ry = cy - rt.pos[1];
        const rz = cz - rt.pos[2];
        const tx = ry * fz;
        const ty = rz * fx - rx * fz;
        const tz = -ry * fx;
        const invIw = rt.invIw;
        w[0] += invIw[0] * tx + invIw[1] * ty + invIw[2] * tz;
        w[1] += invIw[3] * tx + invIw[4] * ty + invIw[5] * tz;
        w[2] += invIw[6] * tx + invIw[7] * ty + invIw[8] * tz;
      }
    }

    const anchor = rt.body.anchor;
    if (rt.piece === 0 && anchor) {
      const dx = rt.pos[0] - anchor[0];
      const dy = rt.pos[1] - anchor[1];
      const dz = rt.pos[2] - anchor[2];
      const dist = Math.hypot(dx, dy, dz);
      if (dist > TETHER_REACH) {
        const ux = dx / dist;
        const uy = dy / dist;
        const uz = dz / dist;
        const stretch = dist - TETHER_REACH;
        const radial = v[0] * ux + v[1] * uy + v[2] * uz;
        const pull = (stretch * 7 + Math.max(0, radial) * 2.5) * h;
        v[0] -= ux * pull;
        v[1] -= uy * pull;
        v[2] -= uz * pull;
      }
    }

    const submergedShare = shape.volume ? submergedVolume / shape.volume : 0;
    if (submergedShare > 0) {
      this.flow.at(rt.pos[0], rt.pos[2], this.flowScratch);
      const follow = Math.min(1, submergedShare * 1.8 * h);
      v[0] += (this.flowScratch[0] - v[0]) * follow;
      v[2] += (this.flowScratch[1] - v[2]) * follow;
    }

    if (windSpeed > 1.0 && submergedShare < 0.8) {
      const exposure = (1 - submergedShare) * Math.min(1.2, shape.windArea);
      const force = windSpeed * windSpeed * 0.018 * exposure;
      v[0] += windX * force * rt.invMass * h;
      v[2] += windZ * force * rt.invMass * h;
    }

    const rollDrag = (rt.body.air ?? 0) === 0 ? ROLL_DRAG : 0;
    const slidingDrag = rollDrag && rt.group.length === 1 &&
        w[0] * w[0] + w[1] * w[1] + w[2] * w[2] < 1
      ? GROUND_DRAG
      : 0;
    const linDamp = Math.max(0, 1 - (AIR_DRAG + WATER_DRAG * submergedShare + slidingDrag) * h);
    const angDamp = Math.max(
      0,
      1 - (AIR_SPIN_DRAG + WATER_SPIN_DRAG * submergedShare + rollDrag) * h,
    );
    v[0] *= linDamp;
    v[1] *= linDamp;
    v[2] *= linDamp;
    w[0] *= angDamp;
    w[1] *= angDamp;
    w[2] *= angDamp;
  }

  private integrate(rt: RuntimeBody, h: number) {
    const v = rt.vel;
    const w = rt.spin;
    const p = rt.pos;
    const q = rt.quat;
    const linearSpeed = Math.hypot(v[0], v[1], v[2]);
    if (linearSpeed > MAX_SPEED) {
      const scale = MAX_SPEED / linearSpeed;
      v[0] *= scale;
      v[1] *= scale;
      v[2] *= scale;
    }
    const angularSpeed = Math.hypot(w[0], w[1], w[2]);
    if (angularSpeed > MAX_SPIN) {
      const scale = MAX_SPIN / angularSpeed;
      w[0] *= scale;
      w[1] *= scale;
      w[2] *= scale;
    }
    if (rt.contact && linearSpeed < REST_DAMP_SPEED) {
      const damp = Math.max(0, 1 - REST_DAMP * h);
      v[0] *= damp;
      v[1] *= damp;
      v[2] *= damp;
      w[0] *= damp;
      w[1] *= damp;
      w[2] *= damp;
    }
    p[0] += v[0] * h;
    p[1] += v[1] * h;
    p[2] += v[2] * h;

    const qx = q[0];
    const qy = q[1];
    const qz = q[2];
    const qw = q[3];
    const halfStep = 0.5 * h;
    q[0] += halfStep * (w[0] * qw + w[1] * qz - w[2] * qy);
    q[1] += halfStep * (w[1] * qw + w[2] * qx - w[0] * qz);
    q[2] += halfStep * (w[2] * qw + w[0] * qy - w[1] * qx);
    q[3] += halfStep * (-w[0] * qx - w[1] * qy - w[2] * qz);
    const len = Math.hypot(q[0], q[1], q[2], q[3]);
    q[0] /= len;
    q[1] /= len;
    q[2] /= len;
    q[3] /= len;

    p[0] = Math.max(0.5, Math.min(this.world.sizeX - 0.5, p[0]));
    p[2] = Math.max(0.5, Math.min(this.world.sizeZ - 0.5, p[2]));
    if (p[1] < 0) {
      p[1] = 0;
      if (v[1] < 0) v[1] = 0;
    }
    quatMatrix(q, rt.rot);
    this.updatePoseDerived(rt);
    this.broadphase.invalidateIfMoved(rt);
  }

  private findIsland(parent: Int32Array, index: number): number {
    let root = index;
    while (parent[root] !== root) root = parent[root];
    let cur = index;
    while (parent[cur] !== root) {
      const next = parent[cur];
      parent[cur] = root;
      cur = next;
    }
    return root;
  }

  private unionIsland(parent: Int32Array, a: number, b: number) {
    const rootA = this.findIsland(parent, a);
    const rootB = this.findIsland(parent, b);
    if (rootA === rootB) return;
    if (rootA < rootB) parent[rootB] = rootA;
    else parent[rootA] = rootB;
  }

  private computeIslands() {
    const all = this.all;
    const count = all.length;
    if (this.islandParent.length < count) this.islandParent = new Int32Array(Math.max(16, count));
    const parent = this.islandParent;
    for (let i = 0; i < count; i++) parent[i] = i;
    for (let i = 1; i < count; i++) {
      if (all[i].body === all[i - 1].body) this.unionIsland(parent, i - 1, i);
    }
    const contacts = this.contacts;
    for (let k = 0; k < contacts.count; k++) {
      const a = contacts.bodyA[k];
      const b = contacts.bodyB[k];
      if (a && b) this.unionIsland(parent, a.allIndex, b.allIndex);
    }
    const bins = this.islandBins;
    bins.clear();
    for (let i = 0; i < count; i++) {
      const rt = all[i];
      if (rt.shape.fixed) {
        rt.island = null;
        continue;
      }
      const rootBody = all[this.findIsland(parent, i)];
      rt.island = rootBody;
      let members = bins.get(rootBody);
      if (!members) {
        members = [];
        bins.set(rootBody, members);
      }
      if (members[members.length - 1] !== rt.body) members.push(rt.body);
    }
  }

  private sleepIslands(dt: number) {
    const neededTicks = SLEEP_TICKS * Math.max(1, Math.round(0.05 / dt));
    for (const members of this.islandBins.values()) {
      if (!members.length) continue;
      let allStill = true;
      for (const body of members) {
        if (body.asleep) continue;
        if ((body.still ?? 0) < neededTicks || this.hasActiveMotor(body)) {
          allStill = false;
          break;
        }
      }
      if (!allStill) continue;
      for (const body of members) {
        if (body.asleep) continue;
        body.asleep = true;
        const assembly = this.assembly(body.design);
        for (let k = 0; k < (assembly?.shapes.length ?? 0); k++) {
          const rt = this.runtimeBodies.get(body.id * MAX_PIECES_PER_OBJECT + k);
          if (!rt || !rt.dynamic) continue;
          rt.poseState.vel.fill(0);
          rt.poseState.spin.fill(0);
          rt.vel.fill(0);
          rt.spin.fill(0);
        }
        delete body.mover;
        delete body.quiet;
        delete body.still;
        delete body.air;
      }
    }
  }

  private hasActiveMotor(body: BodyState): boolean {
    if (!body.joints) return false;
    const defs = this.assembly(body.design)?.joints;
    if (!defs) return false;
    for (let i = 0; i < body.joints.length; i++) {
      const state = body.joints[i];
      if (state.on) return true;
      const limits = defs[i]?.limits;
      if (limits) {
        const target = Math.max(limits[0], Math.min(limits[1], state.target ?? 0));
        if (Math.abs((state.at ?? 0) - target) > 0.06) return true;
      }
    }
    return false;
  }

  private writeBack(rt: RuntimeBody) {
    const state = rt.poseState;
    const rot = rt.rot;
    const com = rt.shape.com;
    state.pos[0] = rt.pos[0] - (rot[0] * com[0] + rot[1] * com[1] + rot[2] * com[2]);
    state.pos[1] = rt.pos[1] - (rot[3] * com[0] + rot[4] * com[1] + rot[5] * com[2]);
    state.pos[2] = rt.pos[2] - (rot[6] * com[0] + rot[7] * com[1] + rot[8] * com[2]);
    state.vel[0] = rt.vel[0];
    state.vel[1] = rt.vel[1];
    state.vel[2] = rt.vel[2];
    state.spin[0] = rt.spin[0];
    state.spin[1] = rt.spin[1];
    state.spin[2] = rt.spin[2];
    state.rot[0] = rt.quat[0];
    state.rot[1] = rt.quat[1];
    state.rot[2] = rt.quat[2];
    state.rot[3] = rt.quat[3];
  }

  private settleGroup(group: RuntimeBody[]) {
    const body = group[0].body;
    this.moved.push(body);
    let maxImpact = 0;
    let maxMotion = 0;
    for (const rt of group) {
      if (!rt.dynamic) continue;
      if (rt.impact > maxImpact) maxImpact = rt.impact;
      const move = Math.hypot(
        rt.pos[0] - rt.startPos[0],
        rt.pos[1] - rt.startPos[1],
        rt.pos[2] - rt.startPos[2],
      );
      const dot = Math.abs(
        rt.quat[0] * rt.startQuat[0] +
          rt.quat[1] * rt.startQuat[1] +
          rt.quat[2] * rt.startQuat[2] +
          rt.quat[3] * rt.startQuat[3],
      );
      const turn = 2 * Math.acos(Math.min(1, dot)) * rt.shape.radius;
      if (move > maxMotion) maxMotion = move;
      if (turn > maxMotion) maxMotion = turn;
    }
    const root = group[0];
    root.motion = root.motion < 0 ? maxMotion : root.motion * 0.25 + maxMotion * 0.75;
    const airTicks = body.air ?? 0;
    if (maxImpact > LAND_SPEED && airTicks > 2) {
      this.landings.push({ body, speed: maxImpact });
    }
    body.air = maxImpact > 0 ? 0 : airTicks + 1;
    body.still = root.motion < SLEEP_POS_EPS ? (body.still ?? 0) + 1 : 0;
  }
}

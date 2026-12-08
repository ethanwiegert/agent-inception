import { findPath, levelAt, MAX_HOP_DOWN, MAX_WADE, octile } from "./path.ts";
import { quatMatrix } from "./physics_math.ts";
import type { Sim } from "./sim.ts";
import { type Agent, Anim, type Job } from "./sim_types.ts";
import { articleFor } from "./text.ts";
import { TICK_HZ } from "./time.ts";
import { MAX_AREA } from "./tooltypes.ts";
import { dismountAgent, findDismountSpot } from "./vehicles.ts";

const WALK_SPEED = 2.2 / TICK_HZ;
const CARRY_PACE = 0.75;
const STRANDED_DISTANCE = 6;
const DOOR_HINT_RANGE = 8;

export { MAX_AREA };
export const MAX_REACH = 3;

export type Args = Record<string, unknown>;
export type Handler = (sim: Sim, agent: Agent, args: Args) => string | Job;

export { articleFor as an };

export function num(value: unknown, name: string): number {
  const n = typeof value === "number" || (typeof value === "string" && value.trim())
    ? Number(value)
    : NaN;
  if (!Number.isFinite(n)) throw new Error(`"${name}" must be a number.`);
  if (!Number.isInteger(n)) throw new Error(`"${name}" must be a whole number, not ${n}.`);
  return n;
}

export function areaArgs(args: Args): { x0: number; z0: number; width: number; depth: number } {
  const x0 = num(args.x, "x");
  const z0 = num(args.z, "z");
  const width = num(args.width ?? 1, "width");
  const depth = num(args.depth ?? 1, "depth");
  if (width < 1 || depth < 1) throw new Error("width and depth are 1 or more (tiles).");
  if (width * depth > MAX_AREA) {
    throw new Error(`At most ${MAX_AREA} tiles per call (width × depth, like 4 × 4).`);
  }
  return { x0, z0, width, depth };
}

function dismountBeforeWalking(sim: Sim, agent: Agent) {
  if (!agent.riding) return;
  const vehicle = sim.objects.get(agent.riding);
  if (!vehicle) {
    delete agent.riding;
    return;
  }
  const spot = findDismountSpot(sim, agent, vehicle, true);
  if (!spot) throw new Error("There's no safe place to step off before walking.");
  dismountAgent(sim, agent, vehicle, spot);
}

function* followPath(sim: Sim, agent: Agent, path: number[]): Generator<void, void> {
  agent.anim = Anim.Walk;
  for (let i = 0; i < path.length; i += 2) {
    const tx = path[i] + 0.5;
    const tz = path[i + 1] + 0.5;
    for (;;) {
      const dx = tx - agent.x;
      const dz = tz - agent.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 1e-3) break;
      const pace = (sim.carried(agent) ? CARRY_PACE : 1) * (agent.pace ?? 1);
      const stepLen = Math.min(WALK_SPEED * pace, dist);
      agent.x += (dx / dist) * stepLen;
      agent.z += (dz / dist) * stepLen;
      agent.stride += stepLen;
      const ix = Math.floor(agent.x);
      const iz = Math.floor(agent.z);
      const floor = sim.world.floorBelow(ix, iz, Math.ceil(agent.y));
      const depth = sim.world.waterDepth(ix, iz, floor);
      agent.anim = depth > MAX_WADE ? Anim.Swim : depth > 0 ? Anim.Wade : Anim.Walk;
      agent.yaw = turn(agent.yaw, Math.atan2(dx, dz), 0.35);
      yield;
    }
  }
  agent.anim = Anim.Idle;
}

export function* walk(
  sim: Sim,
  agent: Agent,
  goal: (x: number, z: number) => boolean,
  heuristic: (x: number, z: number) => number,
  label: string,
): Generator<void, void> {
  dismountBeforeWalking(sim, agent);
  const path = route(sim, agent, goal, heuristic);
  if (!path) {
    const door = shutDoorNear(sim, agent.x, agent.z);
    throw new Error(
      `You can't find a way to ${label}: you climb 1 block and drop 2, and trees, rocks and tall ` +
        "Objects are in the way. " +
        (door
          ? `The ${door.name} nearby is shut and a closed door is a wall: use x=${door.x} ` +
            `z=${door.z} opens it.`
          : "A step (place_block, or terraform) gets you up a bigger rise."),
    );
  }
  yield* followPath(sim, agent, path);
}

function shutDoorNear(
  sim: Sim,
  x: number,
  z: number,
): { name: string; x: number; z: number } | null {
  let best: { name: string; x: number; z: number; dist: number } | null = null;
  const R = new Float64Array(9);
  for (const o of sim.objects.list) {
    const joints = sim.physics.assembly(o.design)?.joints;
    if (!joints?.length) continue;
    for (let i = 0; i < joints.length; i++) {
      const joint = joints[i];
      const state = o.joints?.[i];
      if (!joint.limits || Math.abs(state?.target ?? 0) > 1e-6) continue;
      const body = joint.a ? o.pieces?.[joint.a - 1] ?? o : o;
      quatMatrix(body.rot, R);
      const anchor = joint.anchor;
      const px = body.pos[0] + R[0] * anchor[0] + R[1] * anchor[1] + R[2] * anchor[2];
      const pz = body.pos[2] + R[6] * anchor[0] + R[7] * anchor[1] + R[8] * anchor[2];
      const dist = Math.hypot(px - x, pz - z);
      if (dist > DOOR_HINT_RANGE || (best && best.dist <= dist)) continue;
      const name = sim.objects.nameOf(o);
      best = {
        name: name.includes(joint.piece) ? name : `${name}'s ${joint.piece}`,
        x: Math.floor(px),
        z: Math.floor(pz),
        dist,
      };
    }
  }
  return best;
}

export function route(
  sim: Sim,
  agent: Agent,
  goal: (x: number, z: number) => boolean,
  heuristic: (x: number, z: number) => number,
): number[] | null {
  const world = sim.world;
  const ax = Math.floor(agent.x);
  const az = Math.floor(agent.z);
  const floor = levelAt(world, ax, az, agent.y);
  const plain = findPath(world, ax, az, floor, goal, heuristic);
  if (plain) return plain;
  const hop = findPath(world, ax, az, floor, goal, heuristic, 8000, MAX_HOP_DOWN);
  if (!hop?.length) return hop;
  const stranded = !findPath(
    world,
    ax,
    az,
    floor,
    (x, z) => Math.max(Math.abs(x - ax), Math.abs(z - az)) >= STRANDED_DISTANCE,
    () => 0,
    2000,
  );
  if (stranded) return hop;
  const gx = hop[hop.length - 2];
  const gz = hop[hop.length - 1];
  const canReturn = findPath(
    world,
    gx,
    gz,
    levelAt(world, gx, gz, world.heightAt(gx, gz) + 1),
    (x, z) => x === ax && z === az,
    octile(ax, az),
  );
  return canReturn ? hop : null;
}

export function* reach(
  sim: Sim,
  agent: Agent,
  x: number,
  z: number,
  y?: number,
  avoid?: (x: number, z: number) => boolean,
): Generator<void, void> {
  if (sim.world.heightAt(x, z) < 0) throw new Error(`(${x}, ${z}) is outside the world.`);
  const targetHeight = sim.world.heightAt(x, z);
  const fitsHeight = (cx: number, cz: number) => {
    if (y === undefined) return Math.abs(sim.world.heightAt(cx, cz) - targetHeight) <= 2;
    if (Math.abs(sim.world.heightAt(cx, cz) + 1 - y) <= MAX_REACH) return true;
    const floor = sim.world.floorBelow(cx, cz, y + 1);
    return floor >= 0 && Math.abs(floor + 1 - y) <= MAX_REACH;
  };
  const ringGoal = (distance: number, keepClear: boolean) => (cx: number, cz: number) =>
    Math.max(Math.abs(cx - x), Math.abs(cz - z)) === distance &&
    fitsHeight(cx, cz) &&
    !(keepClear && avoid?.(cx, cz));
  const goals = avoid
    ? [ringGoal(1, true), ringGoal(2, true), ringGoal(1, false), ringGoal(2, false)]
    : [ringGoal(1, false), ringGoal(2, false)];

  const ax = Math.floor(agent.x);
  const az = Math.floor(agent.z);
  for (const goal of goals) {
    if (goal(ax, az) || (yield* tryWalk(sim, agent, goal, octile(x, z)))) {
      return yield* face(agent, x, z);
    }
  }
  const feet = Math.floor(agent.y + 0.5);
  if (
    y !== undefined &&
    Math.max(Math.abs(ax - x), Math.abs(az - z)) <= 2 &&
    Math.abs(y - feet) <= MAX_REACH
  ) {
    return yield* face(agent, x, z);
  }
  throw new Error(`You can't find a way to (${x}, ${z}).`);
}

function* tryWalk(
  sim: Sim,
  agent: Agent,
  goal: (x: number, z: number) => boolean,
  heuristic: (x: number, z: number) => number,
): Generator<void, boolean> {
  if (agent.riding) {
    const vehicle = sim.objects.get(agent.riding);
    if (vehicle && !findDismountSpot(sim, agent, vehicle, true)) {
      throw new Error("There's no safe place to step off before walking.");
    }
  }
  const path = route(sim, agent, goal, heuristic);
  if (!path) return false;
  if (agent.riding) {
    dismountBeforeWalking(sim, agent);
    const dismountedPath = route(sim, agent, goal, heuristic);
    if (!dismountedPath) return false;
    yield* followPath(sim, agent, dismountedPath);
    return true;
  }
  yield* followPath(sim, agent, path);
  return true;
}

export function* face(agent: Agent, x: number, z: number): Generator<void, void> {
  const target = Math.atan2(x + 0.5 - agent.x, z + 0.5 - agent.z);
  while (Math.abs(angleDiff(agent.yaw, target)) > 0.05) {
    agent.yaw = turn(agent.yaw, target, 0.3);
    yield;
  }
}

export function* work(agent: Agent, anim: number, ticks: number): Generator<void, void> {
  agent.anim = anim;
  for (let i = 0; i < ticks; i += agent.pace ?? 1) yield;
  agent.anim = Anim.Idle;
}

export function solidProp(sim: Sim, x: number, z: number): string | undefined {
  const prop = sim.props.at(x, z);
  const info = prop && sim.props.info(prop);
  if (!prop || !info?.solid) return undefined;
  const young = sim.props.growth(prop, sim.tick) < 1 ? "young " : "";
  return `${articleFor(young + info.entry.name)} ${young}${info.entry.name} is in the way`;
}

export function angleDiff(a: number, b: number): number {
  return Math.atan2(Math.sin(b - a), Math.cos(b - a));
}

export function turn(from: number, to: number, rate: number): number {
  return from + angleDiff(from, to) * rate;
}

export function give(agent: Agent, item: string, count: number) {
  agent.inventory[item] = (agent.inventory[item] ?? 0) + count;
}

export function inventoryText(agent: Agent): string {
  const items = Object.entries(agent.inventory).filter(([, count]) => count > 0);
  return `Inventory: ${items.length ? items.map(([k, n]) => `${k} ${n}`).join(", ") : "empty"}.`;
}

export function clock(timeOfDay: number): string {
  const minutes = Math.floor(timeOfDay * 24 * 60);
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${
    String(minutes % 60).padStart(2, "0")
  }`;
}

export function gameMinutes(minutes: number): string {
  if (minutes < 1) return "just now";
  if (minutes < 2) return "1 game minute";
  if (minutes < 90) return `${Math.floor(minutes)} game minutes`;
  if (minutes < 2160) return `${Math.round(minutes / 60)} game hours`;
  return `${Math.round(minutes / 1440)} game days`;
}

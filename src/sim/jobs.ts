import { findPath, levelAt, MAX_HOP_DOWN, MAX_WADE, octile } from "./path.ts";
import { quatMatrix } from "./physics.ts";
import { type Agent, Anim, type Job, type Sim, TICK_HZ } from "./sim.ts";

/** Building blocks for tool handlers: walking, reaching, working and the inventory. */

const WALK_SPEED = 2.2 / TICK_HZ; // blocks per tick: an unhurried stroll
/** Share of walking pace while carrying something overhead. */
const CARRY_PACE = 0.75;

export type Args = Record<string, unknown>;
export type Handler = (sim: Sim, agent: Agent, args: Args) => string | Job;

export const num = (v: unknown, name: string): number => {
  // Number(null), Number("") and Number(true) are numbers too; none of them is meant as one.
  const n = typeof v === "number" || (typeof v === "string" && v.trim()) ? Number(v) : NaN;
  if (!Number.isFinite(n)) throw new Error(`"${name}" must be a number.`);
  // Tiles and counts are whole: 1.5 would quietly mean 1, somewhere you didn't ask for.
  if (!Number.isInteger(n)) throw new Error(`"${name}" must be a whole number, not ${n}.`);
  return n;
};

/** Tiles an area tool covers at most (width × depth). */
export const MAX_AREA = 16;

/** An area tool's x, z, width and depth: width and depth 1 or more, at most MAX_AREA tiles. */
export function areaArgs(args: Args): { x0: number; z0: number; width: number; depth: number } {
  const x0 = num(args.x, "x"), z0 = num(args.z, "z");
  const width = num(args.width ?? 1, "width"), depth = num(args.depth ?? 1, "depth");
  if (width < 1 || depth < 1) throw new Error("width and depth are 1 or more (tiles).");
  if (width * depth > MAX_AREA) {
    throw new Error(`At most ${MAX_AREA} tiles per call (width × depth, like 4 × 4).`);
  }
  return { x0, z0, width, depth };
}

export function* walk(
  sim: Sim,
  agent: Agent,
  goal: (x: number, z: number) => boolean,
  heuristic: (x: number, z: number) => number,
  label: string,
): Generator<void, void> {
  if (agent.riding) {
    // Ordinary work tools implicitly step off a vehicle. Without this the rider transform snaps
    // them back to the seat every tick, so the walking loop can never make progress.
    const vehicle = sim.objects.get(agent.riding);
    if (vehicle) {
      const c = sim.physics.center(vehicle);
      let spot: [number, number, number] | null = null;
      let best = Infinity;
      // Pick the safest stepping height, not merely the first dry tile in spiral order: a wall or
      // roof beside the vehicle is not a sensible place to start ground work.
      for (let dz = -3; dz <= 3; dz++) {
        for (let dx = -3; dx <= 3; dx++) {
          if (!dx && !dz) continue;
          const x = Math.floor(c[0]) + dx, z = Math.floor(c[2]) + dz;
          const h = sim.world.heightAt(x, z);
          if (h < 0 || sim.world.propSolid[z * sim.world.sizeX + x]) continue;
          if (sim.world.waterDepth(x, z, h) > 1) continue;
          const y = h + 1;
          // Compare pathing levels rather than raw feet: a swimmer's feet hang below the surface,
          // so a bank less than one block above the water is still a valid step out.
          const floorHere = sim.world.floorBelow(
            Math.floor(c[0]),
            Math.floor(c[2]),
            Math.floor(agent.y + 0.5),
          );
          const fromLevel = sim.world.waterDepth(Math.floor(c[0]), Math.floor(c[2]), floorHere) > 1
            ? sim.world.waterTop[Math.floor(c[2]) * sim.world.sizeX + Math.floor(c[0])]
            : floorHere;
          const depth = sim.world.waterDepth(x, z, h);
          const toLevel = depth > 1 ? sim.world.waterTop[z * sim.world.sizeX + x] : h;
          const climb = toLevel - fromLevel, drop = fromLevel - toLevel;
          if (climb > 1 || drop > 2) continue;
          const score = Math.abs(toLevel - fromLevel) + Math.hypot(dx, dz) * 0.01;
          if (score < best) {
            best = score;
            spot = [x + 0.5, y, z + 0.5];
          }
        }
      }
      if (!spot) throw new Error("There's no safe place to step off before walking.");
      const name = sim.catalog.get(vehicle.design)?.name ?? "vehicle";
      delete agent.riding;
      agent.x = spot[0], agent.y = spot[1], agent.z = spot[2];
      agent.anim = Anim.Idle;
      sim.fire("dismounted", agent, Math.floor(c[0]), Math.floor(c[1]), Math.floor(c[2]), name);
    } else delete agent.riding;
  }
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
  agent.anim = Anim.Walk;
  for (let i = 0; i < path.length; i += 2) {
    const tx = path[i] + 0.5, tz = path[i + 1] + 0.5;
    for (;;) {
      const dx = tx - agent.x, dz = tz - agent.z;
      const d = Math.hypot(dx, dz);
      if (d < 1e-3) break;
      // Something heavy overhead slows you down, and so do hunger and tiredness.
      const pace = (sim.carried(agent) ? CARRY_PACE : 1) * (agent.pace ?? 1);
      const s = Math.min(WALK_SPEED * pace, d);
      agent.x += (dx / d) * s;
      agent.z += (dz / d) * s;
      agent.stride += s;
      const floor = sim.world.floorBelow(
        Math.floor(agent.x),
        Math.floor(agent.z),
        Math.ceil(agent.y),
      );
      const depth = sim.world.waterDepth(Math.floor(agent.x), Math.floor(agent.z), floor);
      agent.anim = depth > MAX_WADE ? Anim.Swim : depth > 0 ? Anim.Wade : Anim.Walk;
      agent.yaw = turn(agent.yaw, Math.atan2(dx, dz), 0.35);
      yield;
    }
  }
  agent.anim = Anim.Idle;
}

/** The nearest shut door or gate (a hinge or slider with limits, as built) within 8 tiles. */
function shutDoorNear(sim: Sim, x: number, z: number) {
  let best: { name: string; x: number; z: number; d: number } | null = null;
  for (const o of sim.objects.list) {
    const joints = sim.physics.assembly(o.design)?.joints ?? [];
    joints.forEach((j, i) => {
      const st = o.joints?.[i];
      if (!j.limits || Math.abs(st?.target ?? 0) > 1e-6) return;
      const at = j.a ? o.pieces?.[j.a - 1] ?? o : o;
      const R = quatMatrix(at.rot, new Float64Array(9)), p = j.anchor;
      const px = at.pos[0] + R[0] * p[0] + R[1] * p[1] + R[2] * p[2];
      const pz = at.pos[2] + R[6] * p[0] + R[7] * p[1] + R[8] * p[2];
      const d = Math.hypot(px - x, pz - z);
      if (d > 8 || (best && best.d <= d)) return;
      const name = sim.catalog.get(o.design)?.name ?? "door";
      best = {
        name: name.includes(j.piece) ? name : `${name}'s ${j.piece}`,
        x: Math.floor(px),
        z: Math.floor(pz),
        d,
      };
    });
  }
  return best as { name: string; x: number; z: number } | null;
}

/**
 * A path for `agent` to a column `goal` accepts: by ordinary steps, or, when those can't get
 * there, hopping down drops of up to four blocks (off a roof, out of a tree house). A hop is only
 * taken when there's an ordinary way back, or when the villager is stranded where they stand:
 * never into a pit they couldn't climb out of.
 */
export function route(
  sim: Sim,
  agent: Agent,
  goal: (x: number, z: number) => boolean,
  heuristic: (x: number, z: number) => number,
): number[] | null {
  const w = sim.world;
  const ax = Math.floor(agent.x), az = Math.floor(agent.z);
  const floor = levelAt(w, ax, az, agent.y);
  const plain = findPath(w, ax, az, floor, goal, heuristic);
  if (plain) return plain;
  const hop = findPath(w, ax, az, floor, goal, heuristic, 8000, MAX_HOP_DOWN);
  if (!hop?.length) return hop;
  const stranded = !findPath(
    w,
    ax,
    az,
    floor,
    (x, z) => Math.max(Math.abs(x - ax), Math.abs(z - az)) >= STRANDED,
    () => 0,
    2000,
  );
  if (stranded) return hop;
  const gx = hop[hop.length - 2], gz = hop[hop.length - 1];
  const back = findPath(
    w,
    gx,
    gz,
    levelAt(w, gx, gz, w.heightAt(gx, gz) + 1),
    (x, z) => x === ax && z === az,
    octile(ax, az),
  );
  return back ? hop : null;
}

/** A villager who can't walk this far by ordinary steps is stranded (on a roof, in a pit). */
const STRANDED = 6;

/** How far above or below their feet a farmer can place or dig a block. */
export const MAX_REACH = 3;

/**
 * Stand next to (x, z), facing it, or failing that within arm's length (two tiles). `avoid` marks
 * columns not to stand on if any other will do (the bottom of a pit being dug, the top of a
 * building going up).
 */
export function* reach(
  sim: Sim,
  agent: Agent,
  x: number,
  z: number,
  y?: number,
  avoid?: (x: number, z: number) => boolean,
): Generator<void, void> {
  if (sim.world.heightAt(x, z) < 0) throw new Error(`(${x}, ${z}) is outside the world.`);
  const h = sim.world.heightAt(x, z);
  // Within 2 of the column's top, or (for a given block height) within arm's reach of it, from
  // the column's top or a floor under a roof (inside a house).
  const fits = (cx: number, cz: number) => {
    if (y === undefined) return Math.abs(sim.world.heightAt(cx, cz) - h) <= 2;
    if (Math.abs(sim.world.heightAt(cx, cz) + 1 - y) <= MAX_REACH) return true;
    const floor = sim.world.floorBelow(cx, cz, y + 1);
    return floor >= 0 && Math.abs(floor + 1 - y) <= MAX_REACH;
  };
  const within = (d: number, keepClear: boolean) => (cx: number, cz: number) =>
    Math.max(Math.abs(cx - x), Math.abs(cz - z)) === d && fits(cx, cz) &&
    !(keepClear && avoid?.(cx, cz));
  const options = avoid
    ? [within(1, true), within(2, true), within(1, false), within(2, false)]
    : [within(1, false), within(2, false)];
  const ax = Math.floor(agent.x), az = Math.floor(agent.z);
  for (const goal of options) {
    if (goal(ax, az) || (yield* tryWalk(sim, agent, goal, octile(x, z)))) {
      return yield* face(agent, x, z);
    }
  }
  // Nowhere to walk to (shut in, down a shaft): work from where you stand if it's within reach,
  // so a villager can always dig up or build a step out.
  const feet = Math.floor(agent.y + 0.5);
  if (
    y !== undefined && Math.max(Math.abs(ax - x), Math.abs(az - z)) <= 2 &&
    Math.abs(y - feet) <= MAX_REACH
  ) return yield* face(agent, x, z);
  throw new Error(`You can't find a way to (${x}, ${z}).`);
}

/** Walk to a column `goal` accepts if there's a way; false (without moving) if there isn't. */
function* tryWalk(
  sim: Sim,
  agent: Agent,
  goal: (x: number, z: number) => boolean,
  heuristic: (x: number, z: number) => number,
): Generator<void, boolean> {
  if (!route(sim, agent, goal, heuristic)) return false;
  yield* walk(sim, agent, goal, heuristic, "there");
  return true;
}

export function* face(agent: Agent, x: number, z: number): Generator<void, void> {
  const target = Math.atan2(x + 0.5 - agent.x, z + 0.5 - agent.z);
  while (Math.abs(angleDiff(agent.yaw, target)) > 0.05) {
    agent.yaw = turn(agent.yaw, target, 0.3);
    yield;
  }
}

/** Work for `ticks` at a steady pace; a hungry or tired villager takes longer. */
export function* work(agent: Agent, anim: number, ticks: number): Generator<void, void> {
  agent.anim = anim;
  for (let i = 0; i < ticks; i += agent.pace ?? 1) yield;
  agent.anim = Anim.Idle;
}

/** Why a solid prop stops work on a tile, or nothing. */
export function solidProp(sim: Sim, x: number, z: number): string | undefined {
  const p = sim.props.at(x, z);
  const info = p && sim.props.info(p);
  if (!p || !info?.solid) return undefined;
  const young = sim.props.growth(p, sim.tick) < 1 ? "young " : "";
  return `${an(young + info.entry.name)} ${young}${info.entry.name} is in the way`;
}

/** "a" or "an" before a name (leading quotes skipped): names aren't constrained to consonants. */
export const an = (s: string) => (/^\W*[aeiou]/i.test(s) ? "an" : "a");

export const angleDiff = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
export const turn = (from: number, to: number, rate: number) => from + angleDiff(from, to) * rate;

export function give(agent: Agent, item: string, n: number) {
  agent.inventory[item] = (agent.inventory[item] ?? 0) + n;
}

export function inventoryText(agent: Agent): string {
  const items = Object.entries(agent.inventory).filter(([, n]) => n > 0);
  return `Inventory: ${items.length ? items.map(([k, n]) => `${k} ${n}`).join(", ") : "empty"}.`;
}

/** "06:30" for a time of day 0-1. */
export function clock(t: number): string {
  const m = Math.floor(t * 24 * 60);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** Game time in words: "just now", "1 game minute", then minutes, hours (from 90) and days. */
export const gameMinutes = (n: number) =>
  n < 1
    ? "just now"
    : n < 2
    ? "1 game minute"
    : n < 90
    ? `${Math.floor(n)} game minutes`
    : n < 2160
    ? `${Math.round(n / 60)} game hours`
    : `${Math.round(n / 1440)} game days`;

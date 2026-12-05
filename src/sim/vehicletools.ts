import { type Handler, num, reach, work } from "./jobs.ts";
import { findPath, octile } from "./path.ts";
import { solid } from "./world.ts";
import type { WorldObject } from "./objects.ts";
import { lean, quatMul, yawQuat } from "./physics.ts";
import { type Agent, Anim, type Sim, TICK_HZ } from "./sim.ts";
import type { ToolDef } from "./tools.ts";

/** Riding vehicles: any Catalog Design with a seat Part is rideable. */

const int = (description: string) => ({ type: "integer", description });

export const VEHICLE_TOOL_DEFS: ToolDef[] = [
  {
    name: "ride",
    description: "Board a nearby boat, wagon or other vehicle built with a seat part. " +
      "One rider per vehicle; steer or walk_to drives it, dismount steps off.",
    inputSchema: {
      type: "object",
      properties: { x: int("A tile the vehicle is on."), z: int("A tile the vehicle is on.") },
      required: ["x", "z"],
    },
  },
  {
    name: "steer",
    description: "Drive or sail the vehicle you ride toward a tile. Calls are bounded; call " +
      "again with the next waypoint for long island journeys.",
    inputSchema: {
      type: "object",
      properties: { x: int("Target x."), z: int("Target z.") },
      required: ["x", "z"],
    },
  },
  {
    name: "dismount",
    description: "Step off the vehicle you ride onto the nearest safe ground or shallow water.",
    inputSchema: { type: "object", properties: {} },
  },
];

const nameOf = (sim: Sim, o: WorldObject) => sim.catalog.get(o.design)?.name ?? "Object";
const hasSeat = (sim: Sim, o: WorldObject) => {
  const d = sim.catalog.get(o.design)?.content;
  return !!d && typeof d === "object" && "parts" in d &&
    (d.parts as { part: string }[]).some((p) => p.part === "seat");
};
const riderOf = (sim: Sim, o: WorldObject) => sim.agents.find((a) => a.riding === o.id);

function vehicleAt(sim: Sim, x: number, z: number): WorldObject {
  let best: WorldObject | null = null, bd = Infinity;
  for (const o of sim.objects.list) {
    if (o.held || !hasSeat(sim, o)) continue;
    const c = sim.physics.center(o);
    const d = Math.hypot(c[0] - x - 0.5, c[2] - z - 0.5);
    if (d < bd) best = o, bd = d;
  }
  if (!best || bd > 3) throw new Error(`There's no rideable vehicle with a seat at (${x}, ${z}).`);
  return best;
}

function waterAt(sim: Sim, x: number, z: number): number {
  const ix = Math.floor(x), iz = Math.floor(z);
  if (ix < 0 || iz < 0 || ix >= sim.world.sizeX || iz >= sim.world.sizeZ) return 0;
  const floor = sim.world.floorBelow(ix, iz, sim.world.sizeY - 1);
  return sim.world.waterDepth(ix, iz, floor);
}

/** The passable surface in a column closest to the traveller's current level. */
function passageFloorNear(sim: Sim, x: number, z: number, from: number, maxY: number): number {
  const world = sim.world;
  let best = -1, bestDist = Infinity;
  // Vehicle routes never step more than two blocks, so surfaces farther below the traveller
  // can never be the right level; only a small vertical window needs clearance checks.
  for (let y = Math.max(0, from - 2); y <= maxY; y++) {
    if (
      solid(world.get(x, y, z)) && !solid(world.get(x, y + 1, z)) &&
      !solid(world.get(x, y + 2, z))
    ) {
      const d = Math.abs(y - from);
      if (d < bestDist) best = y, bestDist = d;
    }
  }
  return best;
}

/** Vehicle pathing steps. Wagons keep to dry gentle ground; boats keep to connected water. */
function landStep(
  sim: Sim,
  self: number,
  from: number,
  x: number,
  z: number,
  maxDrop: number,
): number {
  const world = sim.world;
  const to = passageFloorNear(sim, x, z, from, from + 1);
  // Unlike a stepping villager, a wagon cannot enter the bottom block of a taller wall.
  const key = z * world.sizeX + x;
  const blocked = world.propSolid[key] || world.fire[key] ||
    (world.objSolid[key] && world.objectAt[key] !== self);
  if (to < 0 || world.heightAt(x, z) > from + 1 || blocked) return -1;
  // Vehicle bodies are wider than a point: keep their centers out of cells touching a wall.
  // Read the lowest passable surface rather than the column top, so a high roof is not a wall.
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const near = passageFloorNear(sim, x + dx, z + dz, to, to + 2);
      if (near < 0 || near > to + 1) return -1;
    }
  }
  if (world.waterDepth(x, z, to) > 0.5) return -1;
  return from - to > maxDrop ? -1 : to;
}

function boatStep(sim: Sim, self: number, _from: number, x: number, z: number): number {
  const world = sim.world;
  const boatKey = z * world.sizeX + x;
  if (
    world.propSolid[boatKey] || world.fire[boatKey] ||
    (world.objSolid[boatKey] && world.objectAt[boatKey] !== self)
  ) return -1;
  const floor = world.floorBelow(x, z, world.sizeY - 1);
  if (floor < 0) return -1;
  const depth = world.waterDepth(x, z, floor);
  if (depth >= 0.35) return world.waterTop[z * world.sizeX + x];
  // Shore-built boats need a launch path: they may cross the beach strip directly beside
  // navigable water, but not use that strip as a land bridge around the island.
  if (depth <= 0.2) {
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nf = world.floorBelow(x + dx, z + dz, world.sizeY - 1);
        // A beach shelf within one step of the water surface is a launch, however deep
        // the water below it; a higher bank is not.
        const surface = world.waterTop[(z + dz) * world.sizeX + x + dx];
        if (
          nf >= 0 && world.waterDepth(x + dx, z + dz, nf) >= 0.35 && Math.abs(floor - surface) <= 1
        ) return floor;
      }
    }
  }
  return -1;
}

export function vehiclePath(
  sim: Sim,
  o: WorldObject,
  x: number,
  z: number,
  wet: boolean,
): number[] | null {
  const c = sim.physics.center(o);
  const sx = Math.floor(c[0]), sz = Math.floor(c[2]);
  const floor = passageFloorNear(sim, sx, sz, Math.floor(c[1]), Math.floor(c[1] + 1));
  return findPath(
    sim.world,
    sx,
    sz,
    Math.max(0, floor),
    (px, pz) => px === x && pz === z,
    octile(x, z),
    20000,
    2,
    wet
      ? (_w, from, px, pz) => boatStep(sim, o.id, from, px, pz)
      : (_w, from, px, pz, drop = 2) => landStep(sim, o.id, from, px, pz, drop),
    () => 1,
  );
}

function turnToward(o: WorldObject, yaw: number) {
  // A small bounded yaw rotation about vertical; enough to make hulls visibly swing into a turn.
  const delta = Math.max(-0.09, Math.min(0.09, yaw));
  o.rot = quatMul(yawQuat(delta), o.rot);
  o.asleep = false;
}

export const VEHICLE_HANDLERS: Record<string, Handler> = {
  ride(sim, agent, args) {
    const x = num(args.x, "x"), z = num(args.z, "z");
    if (agent.riding) throw new Error("You're already riding: dismount first.");
    if (sim.carried(agent)) throw new Error("Your hands are full: put_down what you carry first.");
    const o = vehicleAt(sim, x, z);
    const name = nameOf(sim, o);
    if (riderOf(sim, o)) throw new Error(`Someone already rides the ${name}.`);
    if (lean(o.rot) > 0.96) throw new Error(`The ${name} is capsized; right it before riding.`);
    return (function* () {
      yield;
      const c = sim.physics.center(o);
      yield* reach(sim, agent, Math.floor(c[0]), Math.floor(c[2]));
      if (!sim.objects.get(o.id)) throw new Error(`The ${name} is gone.`);
      if (riderOf(sim, o)) throw new Error(`Someone boarded the ${name} first.`);
      yield* work(agent, Anim.Build, 8);
      agent.riding = o.id;
      agent.anim = Anim.Ride;
      o.mover = agent.name;
      o.asleep = false;
      sim.updateRiders();
      sim.fire("mounted", agent, Math.floor(c[0]), Math.floor(c[1]), Math.floor(c[2]), name);
      if (!sim.moments.some((m) => m.kind === "boat_launch" && m.agents.includes(agent.id))) {
        sim.moment(
          "boat_launch",
          c[0],
          c[1],
          c[2],
          [agent.id],
          `${agent.name} first rode a ${name}`,
        );
      }
      return `You climb onto the ${name}. steer x=… z=… drives it; dismount steps off.`;
    })();
  },

  steer(sim, agent, args) {
    const x = num(args.x, "x"), z = num(args.z, "z");
    if (!agent.riding) throw new Error("You aren't riding anything (ride boards a seat first).");
    const o = sim.objects.get(agent.riding);
    if (!o) {
      delete agent.riding;
      throw new Error("Your vehicle is gone.");
    }
    if (sim.world.heightAt(x, z) < 0) throw new Error(`(${x}, ${z}) is outside the world.`);
    return (function* () {
      const name = nameOf(sim, o);
      const d = sim.catalog.get(o.design)?.content;
      const sailing = !!d && typeof d === "object" && "parts" in d &&
        (d.parts as { part: string }[]).some((p) => p.part === "sail");
      let stall = 0;
      const start = sim.physics.center(o);
      const wheeled = !!d && typeof d === "object" && "parts" in d &&
        (d.parts as { part: string }[]).some((p) => p.part === "wheel");
      const waterborne = waterAt(sim, start[0], start[2]) > 0.15 ||
        (!wheeled && waterAt(sim, x + 0.5, z + 0.5) > 0.15);
      const path = vehiclePath(sim, o, x, z, waterborne);
      if (!path) {
        return `The ${name} can't reach x=${x} z=${z} by ${waterborne ? "water" : "land"}.`;
      }
      let waypoint = 0;
      let lastX = start[0], lastZ = start[2];
      for (let t = 0; t < TICK_HZ * 42; t++) {
        if (!sim.objects.get(o.id) || agent.riding !== o.id) break;
        const c = sim.physics.center(o);
        const traveled = Math.hypot(c[0] - lastX, c[2] - lastZ) * TICK_HZ;
        lastX = c[0], lastZ = c[2];
        let wx = x + 0.5, wz = z + 0.5;
        if (waypoint < path.length) {
          wx = path[waypoint] + 0.5, wz = path[waypoint + 1] + 0.5;
          if (Math.hypot(wx - c[0], wz - c[2]) < 0.85) {
            waypoint += 2;
            if (waypoint < path.length) wx = path[waypoint] + 0.5, wz = path[waypoint + 1] + 0.5;
          }
        }
        const tx = x + 0.5 - c[0], tz = z + 0.5 - c[2];
        const targetDist = Math.hypot(tx, tz);
        if (targetDist < 0.9) break;
        const dx = wx - c[0], dz = wz - c[2];
        const dist = Math.max(0.01, Math.hypot(dx, dz));
        const ux = dx / dist, uz = dz / dist;
        const wet = waterAt(sim, c[0], c[2]) > 0.15;
        const wind = sim.weather().windSpeed;
        const cap = wet ? sailing ? Math.min(5.5, 3.2 + wind * 1.4) : 3.4 : 3.8;
        const desired = Math.min(cap, 1 + targetDist * 0.45);
        // Bounded drivetrain velocity control: contacts, buoyancy, cargo and slopes still come
        // from the rigid-body solver, while the vehicle itself never exceeds its safe speed cap.
        const response = Math.min(1, 5 / TICK_HZ);
        o.vel[0] += (ux * desired - o.vel[0]) * response;
        o.vel[2] += (uz * desired - o.vel[2]) * response;
        o.asleep = false;
        turnToward(o, Math.atan2(ux, uz) - agent.yaw);
        agent.anim = wet && !sailing ? Anim.Row : Anim.Ride;
        agent.stride += Math.hypot(o.vel[0], o.vel[2]) / TICK_HZ;
        if (traveled < 0.04 && t > TICK_HZ) {
          if (++stall > TICK_HZ * 2) {
            return `The ${name} is blocked at x=${Math.floor(c[0])} z=${Math.floor(c[2])}.`;
          }
        } else stall = 0;
        yield;
      }
      const c = sim.physics.center(o);
      agent.anim = Anim.Ride;
      return `You stop the ${name} at x=${Math.floor(c[0])} z=${Math.floor(c[2])}.`;
    })();
  },

  dismount(sim, agent, _args) {
    const o = agent.riding ? sim.objects.get(agent.riding) : undefined;
    if (!agent.riding || !o) throw new Error("You aren't riding anything.");
    const name = nameOf(sim, o);
    return (function* () {
      yield;
      const c = sim.physics.center(o);
      let spot: [number, number, number] | null = null;
      for (let r = 1; r <= 3 && !spot; r++) {
        for (let dz = -r; dz <= r && !spot; dz++) {
          for (let dx = -r; dx <= r && !spot; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
            const x = Math.floor(c[0]) + dx, z = Math.floor(c[2]) + dz;
            const h = sim.world.heightAt(x, z);
            if (h < 0 || sim.world.propSolid[z * sim.world.sizeX + x]) continue;
            if (sim.world.waterDepth(x, z, h) <= 1) spot = [x + 0.5, h + 1, z + 0.5];
          }
        }
      }
      if (!spot) {
        throw new Error("There's no safe bank or shallow tile within 3 tiles to step onto.");
      }
      delete agent.riding;
      agent.x = spot[0], agent.y = spot[1], agent.z = spot[2];
      agent.anim = Anim.Idle;
      sim.fire("dismounted", agent, Math.floor(c[0]), Math.floor(c[1]), Math.floor(c[2]), name);
      return `You step off the ${name} at x=${Math.floor(spot[0])} z=${Math.floor(spot[2])}.`;
    })();
  },
};

/** `walk_to` delegates here while mounted, so agents needn't learn a special driving verb. */
export function steerJob(sim: Sim, agent: Agent, args: Record<string, unknown>) {
  return VEHICLE_HANDLERS.steer(sim, agent, args);
}

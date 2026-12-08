import { type Handler, num, reach, work } from "./jobs.ts";
import type { WorldObject } from "./objects.ts";
import { findPath, octile } from "./path.ts";
import { lean, quatMul, yawQuat } from "./physics_math.ts";
import type { Sim } from "./sim.ts";
import { type Agent, Anim } from "./sim_types.ts";
import { TICK_HZ } from "./time.ts";
import { intParam, type ToolDef } from "./tooltypes.ts";
import { dismountAgent, findDismountSpot, hasSeatPart } from "./vehicles.ts";
import { solid } from "./world.ts";

export const VEHICLE_TOOL_DEFS: ToolDef[] = [
  {
    name: "ride",
    description: "Board a nearby boat, wagon or other vehicle built with a seat part. " +
      "One rider per vehicle; steer or walk_to drives it, dismount steps off.",
    inputSchema: {
      type: "object",
      properties: {
        x: intParam("A tile the vehicle is on."),
        z: intParam("A tile the vehicle is on."),
      },
      required: ["x", "z"],
    },
  },
  {
    name: "steer",
    description: "Drive or sail the vehicle you ride toward a tile. Calls are bounded; call " +
      "again with the next waypoint for long island journeys.",
    inputSchema: {
      type: "object",
      properties: { x: intParam("Target x."), z: intParam("Target z.") },
      required: ["x", "z"],
    },
  },
  {
    name: "dismount",
    description: "Step off the vehicle you ride onto the nearest safe ground or shallow water.",
    inputSchema: { type: "object", properties: {} },
  },
];

function riderOf(sim: Sim, o: WorldObject): Agent | undefined {
  return sim.agents.find((a) => a.riding === o.id);
}

function vehicleAt(sim: Sim, x: number, z: number): WorldObject {
  let best: WorldObject | null = null;
  let bestDist = Infinity;
  for (const o of sim.objects.list) {
    if (o.held || !hasSeatPart(sim.catalog, o.design)) continue;
    const center = sim.physics.center(o);
    const dist = Math.hypot(center[0] - x - 0.5, center[2] - z - 0.5);
    if (dist < bestDist) {
      best = o;
      bestDist = dist;
    }
  }
  if (!best || bestDist > 3) {
    throw new Error(`There's no rideable vehicle with a seat at (${x}, ${z}).`);
  }
  return best;
}

function waterDepthAt(sim: Sim, x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  if (!sim.world.inColumn(ix, iz)) return 0;
  const floor = sim.world.floorBelow(ix, iz, sim.world.sizeY - 1);
  return sim.world.waterDepth(ix, iz, floor);
}

function passageFloorNear(sim: Sim, x: number, z: number, from: number, maxY: number): number {
  const world = sim.world;
  let best = -1;
  let bestDist = Infinity;
  for (let y = Math.max(0, from - 2); y <= maxY; y++) {
    if (
      solid(world.get(x, y, z)) &&
      !solid(world.get(x, y + 1, z)) &&
      !solid(world.get(x, y + 2, z))
    ) {
      const dist = Math.abs(y - from);
      if (dist < bestDist) {
        best = y;
        bestDist = dist;
      }
    }
  }
  return best;
}

function landStep(
  sim: Sim,
  selfId: number,
  from: number,
  x: number,
  z: number,
  maxDrop: number,
): number {
  const world = sim.world;
  const to = passageFloorNear(sim, x, z, from, from + 1);
  const key = z * world.sizeX + x;
  const blocked = world.propSolid[key] ||
    world.fire[key] ||
    (world.objSolid[key] && world.objectAt[key] !== selfId);
  if (to < 0 || world.heightAt(x, z) > from + 1 || blocked) return -1;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const near = passageFloorNear(sim, x + dx, z + dz, to, to + 2);
      if (near < 0 || near > to + 1) return -1;
    }
  }
  if (world.waterDepth(x, z, to) > 0.5) return -1;
  return from - to > maxDrop ? -1 : to;
}

function boatStep(sim: Sim, selfId: number, _from: number, x: number, z: number): number {
  const world = sim.world;
  const key = z * world.sizeX + x;
  if (
    world.propSolid[key] ||
    world.fire[key] ||
    (world.objSolid[key] && world.objectAt[key] !== selfId)
  ) {
    return -1;
  }
  const floor = world.floorBelow(x, z, world.sizeY - 1);
  if (floor < 0) return -1;
  const depth = world.waterDepth(x, z, floor);
  if (depth >= 0.35) return world.waterTop[key];
  if (depth <= 0.2) {
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const nz = z + dz;
        if (!world.inColumn(nx, nz)) continue;
        const neighborFloor = world.floorBelow(nx, nz, world.sizeY - 1);
        const surface = world.waterTop[nz * world.sizeX + nx];
        if (
          neighborFloor >= 0 &&
          world.waterDepth(nx, nz, neighborFloor) >= 0.35 &&
          Math.abs(floor - surface) <= 1
        ) {
          return floor;
        }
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
  waterborne: boolean,
): number[] | null {
  const center = sim.physics.center(o);
  const sx = Math.floor(center[0]);
  const sz = Math.floor(center[2]);
  const floor = passageFloorNear(sim, sx, sz, Math.floor(center[1]), Math.floor(center[1] + 1));
  return findPath(
    sim.world,
    sx,
    sz,
    Math.max(0, floor),
    (px, pz) => px === x && pz === z,
    octile(x, z),
    20000,
    2,
    waterborne
      ? (_w, from, px, pz) => boatStep(sim, o.id, from, px, pz)
      : (_w, from, px, pz, drop = 2) => landStep(sim, o.id, from, px, pz, drop),
    () => 1,
  );
}

function turnToward(o: WorldObject, deltaYaw: number) {
  const bounded = Math.max(-0.09, Math.min(0.09, deltaYaw));
  o.rot = quatMul(yawQuat(bounded), o.rot);
  o.asleep = false;
}

export const VEHICLE_HANDLERS: Record<string, Handler> = {
  ride(sim, agent, args) {
    const x = num(args.x, "x");
    const z = num(args.z, "z");
    if (agent.riding) throw new Error("You're already riding: dismount first.");
    if (sim.carried(agent)) throw new Error("Your hands are full: put_down what you carry first.");
    const vehicle = vehicleAt(sim, x, z);
    const name = sim.objects.nameOf(vehicle);
    if (riderOf(sim, vehicle)) throw new Error(`Someone already rides the ${name}.`);
    if (lean(vehicle.rot) > 0.96) {
      throw new Error(`The ${name} is capsized; right it before riding.`);
    }
    return (function* () {
      yield;
      const center = sim.physics.center(vehicle);
      yield* reach(sim, agent, Math.floor(center[0]), Math.floor(center[2]));
      if (!sim.objects.get(vehicle.id)) throw new Error(`The ${name} is gone.`);
      if (riderOf(sim, vehicle)) throw new Error(`Someone boarded the ${name} first.`);
      yield* work(agent, Anim.Build, 8);
      agent.riding = vehicle.id;
      agent.anim = Anim.Ride;
      vehicle.mover = agent.name;
      vehicle.asleep = false;
      sim.updateRiders();
      sim.fire(
        "mounted",
        agent,
        Math.floor(center[0]),
        Math.floor(center[1]),
        Math.floor(center[2]),
        name,
      );
      if (!sim.moments.some((m) => m.kind === "boat_launch" && m.agents.includes(agent.id))) {
        sim.moment(
          "boat_launch",
          center[0],
          center[1],
          center[2],
          [agent.id],
          `${agent.name} first rode a ${name}`,
        );
      }
      return `You climb onto the ${name}. steer x=… z=… drives it; dismount steps off.`;
    })();
  },

  steer(sim, agent, args) {
    const x = num(args.x, "x");
    const z = num(args.z, "z");
    if (!agent.riding) throw new Error("You aren't riding anything (ride boards a seat first).");
    const vehicle = sim.objects.get(agent.riding);
    if (!vehicle) {
      delete agent.riding;
      throw new Error("Your vehicle is gone.");
    }
    if (sim.world.heightAt(x, z) < 0) throw new Error(`(${x}, ${z}) is outside the world.`);
    return (function* () {
      const name = sim.objects.nameOf(vehicle);
      const design = sim.objects.design(vehicle);
      const sailing = !!design?.parts.some((p) => p.part === "sail");
      const wheeled = !!design?.parts.some((p) => p.part === "wheel");
      const start = sim.physics.center(vehicle);
      const waterborne = waterDepthAt(sim, start[0], start[2]) > 0.15 ||
        (!wheeled && waterDepthAt(sim, x + 0.5, z + 0.5) > 0.15);
      const path = vehiclePath(sim, vehicle, x, z, waterborne);
      if (!path) {
        return `The ${name} can't reach x=${x} z=${z} by ${waterborne ? "water" : "land"}.`;
      }
      let waypoint = 0;
      let stall = 0;
      let lastX = start[0];
      let lastZ = start[2];
      const maxTicks = TICK_HZ * 42;
      const response = Math.min(1, 5 / TICK_HZ);

      for (let t = 0; t < maxTicks; t++) {
        if (!sim.objects.get(vehicle.id) || agent.riding !== vehicle.id) break;
        const center = sim.physics.center(vehicle);
        const traveled = Math.hypot(center[0] - lastX, center[2] - lastZ) * TICK_HZ;
        lastX = center[0];
        lastZ = center[2];
        let wx = x + 0.5;
        let wz = z + 0.5;
        if (waypoint < path.length) {
          wx = path[waypoint] + 0.5;
          wz = path[waypoint + 1] + 0.5;
          if (Math.hypot(wx - center[0], wz - center[2]) < 0.85) {
            waypoint += 2;
            if (waypoint < path.length) {
              wx = path[waypoint] + 0.5;
              wz = path[waypoint + 1] + 0.5;
            }
          }
        }
        const targetDist = Math.hypot(x + 0.5 - center[0], z + 0.5 - center[2]);
        if (targetDist < 0.9) break;
        const dx = wx - center[0];
        const dz = wz - center[2];
        const dist = Math.max(0.01, Math.hypot(dx, dz));
        const ux = dx / dist;
        const uz = dz / dist;
        const wet = waterDepthAt(sim, center[0], center[2]) > 0.15;
        const wind = sim.weather().windSpeed;
        const cap = wet ? (sailing ? Math.min(5.5, 3.2 + wind * 1.4) : 3.4) : 3.8;
        const desired = Math.min(cap, 1 + targetDist * 0.45);
        vehicle.vel[0] += (ux * desired - vehicle.vel[0]) * response;
        vehicle.vel[2] += (uz * desired - vehicle.vel[2]) * response;
        vehicle.asleep = false;
        turnToward(vehicle, Math.atan2(ux, uz) - agent.yaw);
        agent.anim = wet && !sailing ? Anim.Row : Anim.Ride;
        agent.stride += Math.hypot(vehicle.vel[0], vehicle.vel[2]) / TICK_HZ;
        if (traveled < 0.04 && t > TICK_HZ) {
          if (++stall > TICK_HZ * 2) {
            return `The ${name} is blocked at x=${Math.floor(center[0])} z=${
              Math.floor(center[2])
            }.`;
          }
        } else {
          stall = 0;
        }
        yield;
      }
      const end = sim.physics.center(vehicle);
      agent.anim = Anim.Ride;
      return `You stop the ${name} at x=${Math.floor(end[0])} z=${Math.floor(end[2])}.`;
    })();
  },

  dismount(sim, agent, _args) {
    const vehicle = agent.riding ? sim.objects.get(agent.riding) : undefined;
    if (!agent.riding || !vehicle) throw new Error("You aren't riding anything.");
    return (function* () {
      yield;
      const spot = findDismountSpot(sim, agent, vehicle, false);
      if (!spot) {
        throw new Error("There's no safe bank or shallow tile within 3 tiles to step onto.");
      }
      const name = dismountAgent(sim, agent, vehicle, spot);
      return `You step off the ${name} at x=${Math.floor(spot[0])} z=${Math.floor(spot[2])}.`;
    })();
  },
};

export function steerJob(sim: Sim, agent: Agent, args: Record<string, unknown>) {
  return VEHICLE_HANDLERS.steer(sim, agent, args);
}

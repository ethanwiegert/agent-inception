import { type Handler, num, reach, work } from "./jobs.ts";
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
      for (let t = 0; t < TICK_HZ * 42; t++) {
        if (!sim.objects.get(o.id) || agent.riding !== o.id) break;
        const c = sim.physics.center(o);
        const dx = x + 0.5 - c[0], dz = z + 0.5 - c[2];
        const dist = Math.hypot(dx, dz);
        if (dist < 0.9) break;
        const ux = dx / dist, uz = dz / dist;
        const wet = waterAt(sim, c[0], c[2]) > 0.15;
        const wind = sim.weather().windSpeed;
        const cap = wet ? sailing ? Math.min(5.5, 3.2 + wind * 1.4) : 3.4 : 3.8;
        const along = o.vel[0] * ux + o.vel[2] * uz;
        const desired = Math.min(cap, 1 + dist * 0.45);
        const mass = sim.physics.mass(o.design);
        const force = Math.max(-mass * 4, Math.min(mass * 4, mass * (desired - along) * 2.2));
        sim.physics.applyForce(o, c[0], c[1], c[2], ux * force, 0, uz * force);
        turnToward(o, Math.atan2(ux, uz) - agent.yaw);
        agent.anim = wet && !sailing ? Anim.Row : Anim.Ride;
        agent.stride += Math.hypot(o.vel[0], o.vel[2]) / TICK_HZ;
        if (Math.hypot(o.vel[0], o.vel[2]) < 0.04 && t > TICK_HZ) {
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

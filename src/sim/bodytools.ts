import type { DesignContent } from "./catalog_types.ts";
import { an, type Handler, num, reach, walk, work } from "./jobs.ts";
import type { WorldObject } from "./objects.ts";
import { octile } from "./path.ts";
import { GRAVITY } from "./physics.ts";
import { lean, type Quat, quatConj, quatMul, yawQuat } from "./physics_math.ts";
import { foldPieces, Kind } from "./physics_shapes.ts";
import { COMPASS } from "./rule_schema.ts";
import type { Sim } from "./sim.ts";
import { type Agent, Anim } from "./sim_types.ts";
import { TICK_HZ } from "./time.ts";
import { CARRY_MAX, formatMassKg as kg, MAX_PUSH_TILES, PUSH_MAX } from "./tooltypes.ts";

export { CARRY_MAX, kg, PUSH_MAX };
export const PUSH_FORCE = 10;

const PUSH_SPEED = 1.2;
const TOSS_MAX_MASS = 0.15;
const TOSS_MAX_RANGE = 8;

function movableObjectAt(sim: Sim, x: number, z: number): WorldObject {
  if (sim.world.heightAt(x, z) < 0) throw new Error(`(${x}, ${z}) is outside the world.`);
  const candidates = sim.objects.allAt(x, z);
  for (const object of sim.objects.list) {
    if (candidates.includes(object) || object.held) continue;
    const center = sim.physics.center(object);
    if (Math.floor(center[0]) === x && Math.floor(center[2]) === z) candidates.push(object);
  }
  if (!candidates.length) {
    const nearest = sim.objects.list
      .filter((object) => !object.held)
      .map((object) => ({ object, center: sim.physics.center(object) }))
      .sort((a, b) =>
        Math.hypot(a.center[0] - x, a.center[2] - z) - Math.hypot(b.center[0] - x, b.center[2] - z)
      )[0];
    const hint = nearest && Math.hypot(nearest.center[0] - x, nearest.center[2] - z) < 12
      ? ` The nearest Object is the ${sim.objects.nameOf(nearest.object)} at x=${
        Math.floor(nearest.center[0])
      } z=${Math.floor(nearest.center[2])}.`
      : " Build one from a Design with parts (build), or look for Objects on the map.";
    throw new Error(`There's no Object at (${x}, ${z}).${hint}`);
  }
  for (const object of candidates) {
    const shape = sim.physics.shape(object.design);
    if (shape && !shape.fixed) return object;
  }
  const object = candidates[0];
  const design = sim.objects.design(object);
  const joint = sim.physics.assembly(object.design)?.joints[0];
  const jointHint = joint
    ? ` Its ${joint.piece} moves on ${an(joint.kind)} ${joint.kind}: use x=${x} z=${z}.`
    : "";
  throw new Error(
    (design?.blocks
      ? `The ${sim.objects.nameOf(object)} is built into its blocks; it doesn't move.`
      : `The ${sim.objects.nameOf(object)} is anchored (its Design says so); it doesn't move.`) +
      jointHint,
  );
}

function holderName(sim: Sim, object: WorldObject): string | undefined {
  return sim.agents.find((agent) => agent.id === object.held)?.name;
}

export const BODY_HANDLERS: Record<string, Handler> = {
  push(sim, agent, args) {
    const x = num(args.x, "x");
    const z = num(args.z, "z");
    const toward = String(args.toward ?? "").trim().toLowerCase().replace(/[\s_-]/g, "");
    const dir = COMPASS[toward];
    if (!dir) throw new Error("toward is a direction: north, south, east, west, northeast…");
    const tiles = num(args.tiles ?? 1, "tiles");
    if (tiles < 1 || tiles > MAX_PUSH_TILES) throw new Error(`tiles is 1-${MAX_PUSH_TILES}.`);
    if (sim.carried(agent)) throw new Error("Your hands are full: put_down what you carry first.");
    const object = movableObjectAt(sim, x, z);
    const name = sim.objects.nameOf(object);
    const mass = sim.physics.mass(object.design);
    const assembly = sim.physics.assembly(object.design)!;
    if (mass > PUSH_MAX) {
      throw new Error(
        `The ${name} weighs about ${kg(mass)}, far too heavy to push (a villager shoves up ` +
          "to about 1.5 t, more if it rolls).",
      );
    }
    const [dx, dz] = dir;
    return (function* () {
      const startCenter = sim.physics.center(object);
      const backReach = sim.physics.reach(object, -dx, -dz);
      const bx = startCenter[0] - dx * (backReach + 0.6);
      const bz = startCenter[2] - dz * (backReach + 0.6);
      const isBehind = (cx: number, cz: number) => {
        const ex = cx + 0.5 - startCenter[0];
        const ez = cz + 0.5 - startCenter[2];
        return ex * dx + ez * dz < -backReach * 0.5 &&
          Math.hypot(cx + 0.5 - bx, cz + 0.5 - bz) < 1.3;
      };
      if (!isBehind(Math.floor(agent.x), Math.floor(agent.z))) {
        try {
          yield* walk(sim, agent, isBehind, octile(Math.floor(bx), Math.floor(bz)), "behind it");
        } catch {
          throw new Error(
            `You can't get behind the ${name} to push it ${toward}: the ground there is too steep ` +
              "or something is in the way.",
          );
        }
      }
      agent.pushing = object.id;
      object.mover = agent.name;
      const origin = sim.physics.center(object);
      const initialLean = lean(object.rot);
      let bestProgress = 0;
      let stallTicks = 0;
      let apartTicks = 0;
      let stopReason = "";
      const maxTicks = Math.ceil((tiles / PUSH_SPEED + 4) * TICK_HZ);
      agent.anim = Anim.Walk;
      try {
        for (let t = 0; t < maxTicks; t++) {
          if (!sim.objects.get(object.id) || object.held) {
            stopReason = "someone else took it";
            break;
          }
          const center = sim.physics.center(object);
          const moved = (center[0] - origin[0]) * dx + (center[2] - origin[2]) * dz;
          if (moved >= tiles - 0.05) break;
          if (moved > bestProgress + 0.02) {
            bestProgress = moved;
            stallTicks = 0;
          } else if (++stallTicks > TICK_HZ * 1.5) {
            stopReason = bestProgress < 0.1
              ? mass > 1 ? "it won't budge, it's too heavy" : "it won't budge, something holds it"
              : "it stuck fast";
            break;
          }
          const ext = sim.physics.reach(object, -dx, -dz);
          const tx = center[0] - dx * (ext + 0.32);
          const tz = center[2] - dz * (ext + 0.32);
          const ex = tx - agent.x;
          const ez = tz - agent.z;
          const dist = Math.hypot(ex, ez);
          const stepLen = Math.min(dist, (PUSH_SPEED * 1.4) / TICK_HZ);
          if (dist > 1e-3) {
            const nx = agent.x + (ex / dist) * stepLen;
            const nz = agent.z + (ez / dist) * stepLen;
            if (canStandWhilePushing(sim, agent, nx, nz, object)) {
              agent.x = nx;
              agent.z = nz;
              agent.stride += stepLen;
            }
          }
          agent.yaw = Math.atan2(dx, dz);
          if (Math.hypot(agent.x - tx, agent.z - tz) > 0.3) {
            if (++apartTicks > TICK_HZ * 1.5) {
              stopReason = moved > 0.1 ? "it got away from you" : "you couldn't get to it";
              break;
            }
            yield;
            continue;
          }
          apartTicks = 0;
          const alongSpeed = object.vel[0] * dx + object.vel[2] * dz;
          const force = Math.min(
            PUSH_FORCE,
            Math.max(0, mass * (PUSH_SPEED - alongSpeed) * TICK_HZ),
          );
          if (force > 0) {
            const lowY = center[1] + sim.physics.lowest(object.design, object.rot);
            const pushY = Math.min(agent.y + 1.1, lowY + 0.3 * (center[1] - lowY));
            sim.physics.applyForce(
              object,
              center[0] - dx * ext,
              pushY,
              center[2] - dz * ext,
              dx * force,
              0,
              dz * force,
            );
          }
          yield;
        }
      } finally {
        delete agent.pushing;
        agent.anim = Anim.Idle;
      }
      const finalCenter = sim.physics.center(object);
      const moved = Math.max(
        0,
        (finalCenter[0] - origin[0]) * dx + (finalCenter[2] - origin[2]) * dz,
      );
      sim.fire(
        "pushed",
        agent,
        Math.floor(finalCenter[0]),
        Math.floor(finalCenter[1]),
        Math.floor(finalCenter[2]),
        name,
      );
      let text = moved < 0.1
        ? `The ${name} didn't move`
        : `You pushed the ${name} ${moved.toFixed(1)} tiles ${toward}`;
      if (stopReason) text += ` (${stopReason})`;
      const afterNotes: string[] = [];
      const isRound = assembly.shapes.some((shape) =>
        shape.parts.some((part) => part.sphereRadius || part.kind === Kind.Cylinder)
      );
      const speed = Math.hypot(object.vel[0], object.vel[2]);
      if (isRound) {
        if (speed > 0.3) afterNotes.push("it rolls on");
      } else if (lean(object.rot) > initialLean + 0.6) {
        afterNotes.push("it toppled over");
      } else if (speed > 0.6) {
        afterNotes.push("it slides on");
      }
      if (afterNotes.length) text += `; ${afterNotes.join(", ")}`;
      return `${text}. It's at x=${Math.floor(finalCenter[0])} z=${
        Math.floor(finalCenter[2])
      } and weighs about ${kg(mass)}; you followed it to x=${Math.floor(agent.x)} z=${
        Math.floor(agent.z)
      }.`;
    })();
  },

  carry(sim, agent, args) {
    const x = num(args.x, "x");
    const z = num(args.z, "z");
    const carried = sim.carried(agent);
    if (carried) {
      throw new Error(
        `Your hands are full with the ${sim.objects.nameOf(carried)}: put_down it first.`,
      );
    }
    const object = movableObjectAt(sim, x, z);
    const name = sim.objects.nameOf(object);
    const mass = sim.physics.mass(object.design);
    if (mass > CARRY_MAX) {
      throw new Error(
        `The ${name} weighs about ${kg(mass)}; you can lift up to ${kg(CARRY_MAX)}. ` +
          "push moves heavier things.",
      );
    }
    return (function* () {
      yield* reach(sim, agent, x, z);
      yield* work(agent, Anim.Build, 10);
      const center = sim.physics.center(object);
      if (!sim.objects.get(object.id)) throw new Error(`The ${name} is gone.`);
      if (object.held) {
        throw new Error(`${holderName(sim, object) ?? "Someone"} picked up the ${name} first.`);
      }
      if (
        Math.hypot(center[0] - agent.x, center[2] - agent.z) > 3.5 ||
        Math.abs(center[1] - agent.y) > 3.5
      ) {
        throw new Error(
          `The ${name} moved out of reach (it's at x=${Math.floor(center[0])} z=${
            Math.floor(center[2])
          }).`,
        );
      }
      sim.physics.wakeNear(sim.objects.list, center[0], center[1], center[2], 1);
      object.held = agent.id;
      delete object.anchor;
      object.heldTurn = quatMul(quatConj(yawQuat(agent.yaw)), object.rot);
      object.mover = agent.name;
      object.asleep = false;
      foldPieces(object);
      sim.objects.raster(object);
      sim.objects.version++;
      sim.fire(
        "carried",
        agent,
        Math.floor(center[0]),
        Math.floor(center[1]),
        Math.floor(center[2]),
        name,
      );
      return `You lift the ${name} (about ${kg(mass)}) over your head. walk_to where it ` +
        "should go, then put_down.";
    })();
  },

  put_down(sim, agent, args) {
    const x = num(args.x, "x");
    const z = num(args.z, "z");
    const object = sim.carried(agent);
    if (!object) throw new Error("You aren't carrying anything (carry lifts an Object).");
    let turn: number | undefined;
    if (args.turn !== undefined && args.turn !== null) {
      turn = Number(args.turn);
      if (!Number.isFinite(turn)) throw new Error("turn is a number of degrees.");
    }
    const world = sim.world;
    const name = sim.objects.nameOf(object);
    if (world.heightAt(x, z) < 0) throw new Error(`(${x}, ${z}) is outside the world.`);
    if (world.propSolid[z * world.sizeX + x]) {
      throw new Error(`A tree or rock stands at (${x}, ${z}).`);
    }
    const other = sim.agents.find((a) =>
      a !== agent && Math.floor(a.x) === x && Math.floor(a.z) === z
    );
    if (other) throw new Error(`${other.name} is standing at (${x}, ${z}).`);
    return (function* () {
      yield* reach(sim, agent, x, z);
      if (sim.carried(agent) !== object) throw new Error(`You dropped the ${name} on the way.`);
      yield* work(agent, Anim.Build, 10);
      if (sim.carried(agent) !== object) throw new Error(`You dropped the ${name} on the way.`);
      const rot = turn === undefined
        ? object.rot
        : quatMul(yawQuat((-turn * Math.PI) / 180), stripHeading(object.rot));
      const low = sim.physics.lowest(object.design, rot);
      const center = sim.physics.center({ ...object, pos: [0, 0, 0], rot });
      const span = Math.max(0.5, sim.physics.reach({ ...object, rot, pieces: undefined }, 1, 0));
      let surfaceTop = -Infinity;
      for (let tz = Math.floor(z + 0.5 - span); tz <= Math.floor(z + 0.5 + span); tz++) {
        for (let tx = Math.floor(x + 0.5 - span); tx <= Math.floor(x + 0.5 + span); tx++) {
          surfaceTop = Math.max(
            surfaceTop,
            world.heightAt(tx, tz) + 1,
            sim.objects.topAt(tx, tz, object.id),
          );
        }
      }
      if (surfaceTop - agent.y > 3) {
        throw new Error(
          `(${x}, ${z}) is too high to reach (${Math.round(surfaceTop - agent.y)} up).`,
        );
      }
      object.rot = rot;
      object.pos = [x + 0.5 - center[0], surfaceTop + 0.03 - low - center[1], z + 0.5 - center[2]];
      const entry = sim.catalog.get(object.design);
      if ((entry?.content as DesignContent | undefined)?.parts?.some((p) => p.part === "tether")) {
        object.anchor = sim.physics.center(object);
      }
      foldPieces(object);
      sim.release(agent, object);
      sim.posesVersion++;
      return `You set the ${name} down at x=${x} z=${z}` +
        (turn === undefined ? "." : `, turned ${Math.round(turn)}° from how it was built.`);
    })();
  },

  toss(sim, agent, args) {
    const x = num(args.x, "x");
    const z = num(args.z, "z");
    const object = sim.carried(agent);
    if (!object) throw new Error("You aren't carrying anything (carry lifts an Object first).");
    const name = sim.objects.nameOf(object);
    const mass = sim.physics.mass(object.design);
    if (mass > TOSS_MAX_MASS) {
      throw new Error(`The ${name} weighs about ${kg(mass)}; you can toss up to 150 kg.`);
    }
    const dx = x + 0.5 - agent.x;
    const dz = z + 0.5 - agent.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.5) throw new Error("Choose a tile at least one step away.");
    if (dist > TOSS_MAX_RANGE) {
      throw new Error(`That's ${dist.toFixed(1)} tiles away; toss reaches ${TOSS_MAX_RANGE}.`);
    }
    if (sim.world.heightAt(x, z) < 0) throw new Error(`(${x}, ${z}) is outside the world.`);
    return (function* () {
      yield* work(agent, Anim.Build, 8);
      if (sim.carried(agent) !== object) {
        throw new Error(`You dropped the ${name} before throwing it.`);
      }
      const flightTime = Math.max(0.55, Math.min(1.25, dist / 5.5));
      const targetFloor = sim.world.heightAt(x, z) + 1;
      const vy = (targetFloor - agent.y - 1.6 + 0.5 * GRAVITY * flightTime * flightTime) /
        flightTime;
      sim.release(agent, object);
      object.vel = [dx / flightTime, Math.max(1.8, vy), dz / flightTime];
      object.spin = [0.8 * (dz / dist), 0.4, -0.8 * (dx / dist)];
      sim.posesVersion++;
      return `You toss the ${name} toward x=${x} z=${z}.`;
    })();
  },
};

function stripHeading(q: Quat): Quat {
  const [x, y, z, w] = q;
  const ax = 1 - 2 * (y * y + z * z);
  const az = 2 * (x * z - y * w);
  return quatMul(quatConj(yawQuat(Math.atan2(-az, ax))), q);
}

function canStandWhilePushing(
  sim: Sim,
  agent: Agent,
  x: number,
  z: number,
  pushing: WorldObject,
): boolean {
  const ax = Math.floor(agent.x);
  const az = Math.floor(agent.z);
  const tx = Math.floor(x);
  const tz = Math.floor(z);
  if (ax === tx && az === tz) return true;
  const world = sim.world;
  const key = tz * world.sizeX + tx;
  const from = world.floorBelow(ax, az, Math.floor(agent.y + 0.5));
  if (from < 0 || world.propSolid[key]) return false;
  if (world.objSolid[key] && sim.objects.allAt(tx, tz).some((o) => o !== pushing)) return false;
  const to = world.floorBelow(tx, tz, from + 1);
  return to >= 0 && from - to <= 2 && world.waterDepth(tx, tz, to) <= 1;
}

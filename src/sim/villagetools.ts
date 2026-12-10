import { type DesignContent, type Entry, type PartContent, rigOf } from "./catalog_types.ts";
import { clock, type Handler, inventoryText, num, reach, work } from "./jobs.ts";
import type { WorldObject } from "./objects.ts";
import { quatMatrix } from "./physics_math.ts";
import { heldMaterial } from "./rules.ts";
import type { Sim } from "./sim.ts";
import { type Agent, Anim } from "./sim_types.ts";
import { TICK_HZ, TICKS_PER_DAY } from "./time.ts";
import { BED_RANGE, MAX_BITES, NEEDS, NIGHT } from "./tooltypes.ts";
import { pct } from "./village.ts";
import { food } from "./worth.ts";

export { NIGHT };

const TICKS_PER_HOUR = TICKS_PER_DAY / 24;
const MAX_SLEEP_TICKS = TICKS_PER_HOUR * 2;

export const VILLAGE_HANDLERS: Record<string, Handler> = {
  eat(sim, agent, args) {
    const bites = args.count === undefined ? 1 : num(args.count, "count");
    if (bites < 1 || bites > MAX_BITES) throw new Error(`count is 1-${MAX_BITES} bites.`);
    if (agent.fed >= 0.99) throw new Error(`You're full (fed ${pct(agent.fed)}).`);
    const foods = heldFoods(sim, agent);
    let item: string;
    if (args.item === undefined) {
      if (!foods.length) throw new Error(`You carry nothing to eat. ${foodHint(sim)}`);
      const room = 1 - agent.fed;
      item = ([...foods].sort((a, b) => b[1] - a[1]).find(([, value]) => value <= room + 0.05) ??
        [...foods].sort((a, b) => a[1] - b[1])[0])[0];
    } else {
      const entry = heldMaterial(sim.catalog, args.item, "item");
      if (!food(sim.catalog, entry)) {
        throw new Error(
          `${entry.name} isn't food.${
            foods.length ? ` You could eat: ${foods.map(([name]) => name).join(", ")}.` : ""
          } ${foodHint(sim)}`,
        );
      }
      if (!agent.inventory[entry.name]) {
        throw new Error(`You have no ${entry.name}. ${foodHint(sim)}`);
      }
      item = entry.name;
    }
    const fills = food(sim.catalog, sim.catalog.byName(item)!);
    return (function* () {
      const before = agent.fed;
      let eaten = 0;
      for (let i = 0; i < bites && agent.fed < 0.99 && (agent.inventory[item] ?? 0) > 0; i++) {
        yield* work(agent, Anim.Eat, TICK_HZ);
        if (!agent.inventory[item]) break;
        agent.inventory[item]--;
        agent.fed = Math.min(1, agent.fed + fills);
        eaten++;
        const fx = Math.floor(agent.x);
        const fz = Math.floor(agent.z);
        sim.fire("ate", agent, fx, sim.world.heightAt(fx, fz), fz, item);
      }
      const fullNote = agent.fed >= 0.99 && eaten < bites ? " You're full." : "";
      return `You ate ${eaten} ${item}: fed ${pct(before)} → ${pct(agent.fed)}.${fullNote}` +
        (sim.village.life ? "" : " (Sandbox: nobody gets hungry here.)") +
        ` ${inventoryText(agent)}`;
    })();
  },

  sleep(sim, agent) {
    const hour = sim.timeOfDay() * 24;
    if (!isNightHour(hour)) {
      throw new Error(
        `It's ${clock(sim.timeOfDay())}: villagers sleep at night, from ${NIGHT[0]}:00 to ` +
          `0${NIGHT[1]}:00. You're rested ${pct(agent.rested)}` +
          (agent.rested < NEEDS.low ? " and slow with it; nightfall puts that right." : "."),
      );
    }
    if (agent.rested >= 0.99) throw new Error(`You're wide awake (rested ${pct(agent.rested)}).`);
    if (sim.carried(agent)) throw new Error("Put down what you carry before you lie down.");
    return (function* () {
      let bed = findFreeBed(sim, agent);
      if (bed) {
        try {
          yield* reach(sim, agent, bed.tileX, bed.tileZ);
        } catch {
          bed = null;
        }
      }
      if (bed && sim.agents.some((a) => a !== agent && a.sleeping === bed!.o.id)) bed = null;
      const standingPose = { x: agent.x, y: agent.y, z: agent.z, yaw: agent.yaw };
      const startTick = sim.tick;
      const initialRest = agent.rested;
      const recoveryRate = 1 / ((bed ? NEEDS.bedHours : NEEDS.groundHours) * TICKS_PER_HOUR);
      agent.sleeping = bed ? bed.o.id : 0;
      agent.anim = Anim.Sleep;
      let wakeReason = "";
      try {
        for (;;) {
          if (bed) {
            const pose = bedPose(sim, bed.o, bed.part);
            if (!pose) {
              wakeReason = "your bed moved";
              break;
            }
            agent.x = pose.x;
            agent.y = pose.y;
            agent.z = pose.z;
            agent.yaw = pose.yaw;
          }
          if (agent.rested >= 1) break;
          if (!isNightHour(sim.timeOfDay() * 24)) {
            wakeReason = "morning came";
            break;
          }
          if (sim.tick - startTick >= MAX_SLEEP_TICKS) break;
          agent.rested = Math.min(1, agent.rested + recoveryRate);
          yield;
        }
      } finally {
        delete agent.sleeping;
        agent.anim = Anim.Idle;
        if (bed) Object.assign(agent, standingPose);
      }
      const sleptTicks = sim.tick - startTick;
      if (sleptTicks >= TICKS_PER_HOUR / 2) {
        const fx = Math.floor(agent.x);
        const fz = Math.floor(agent.z);
        sim.fire("slept", agent, fx, sim.world.heightAt(fx, fz), fz, bed ? "bed" : "ground");
      }
      const where = bed
        ? `in the ${sim.catalog.get(bed.o.design)?.name ?? "bed"} at (${bed.tileX}, ${bed.tileZ})`
        : "on the ground";
      const suffix = agent.rested >= 1
        ? " You're fully rested."
        : wakeReason
        ? ` You woke: ${wakeReason}.`
        : " Call sleep again to sleep on.";
      const bedHint = bed ? "" : ' A bed (catalog_get "bed") rests you twice as fast.';
      return `You slept ${formatDuration(sleptTicks)} ${where} and woke at ${
        clock(sim.timeOfDay())
      }: rested ${pct(initialRest)} → ${pct(agent.rested)}.${suffix}${bedHint}`;
    })();
  },

  errands(sim, agent, args) {
    const village = sim.village;
    const action = String(args.action ?? "list").trim().toLowerCase();
    if (!["list", "take", "give", "drop"].includes(action)) {
      throw new Error('action is "list", "take", "give" or "drop".');
    }
    if (!village.life) {
      throw new Error(
        "The world is a Sandbox: no errands, no needs, everything unlocked. Do what you like.",
      );
    }
    if (action === "list") {
      const lines = village.errands.map((errand) => `  ${village.line(errand, agent)}`);
      return `Errands on the board. The village is ${village.levelText()}.\n` +
        (lines.length ? lines.join("\n") : "  none right now; new ones are posted every hour.") +
        '\nTake one with errands action "take" and its id.';
    }
    if (args.id === undefined) throw new Error(`Say which errand to ${action} (id).`);
    const id = num(args.id, "id");
    const errand = village.errands.find((candidate) => candidate.id === id);
    if (!errand) {
      throw new Error(
        (Number.isInteger(id) && id >= 1 && id <= village.serial
          ? `Errand #${id} is off the board: it was done, or it lapsed`
          : `There's no errand #${id} on the board`) +
          `${
            village.errands.length
              ? ` (open: #${village.errands.map((x) => x.id).join(", #")})`
              : ""
          }.`,
      );
    }
    if (action === "take") return village.take(agent, errand);
    if (action === "drop") return village.drop(agent, errand);
    return village.give(agent, errand) + ` ${inventoryText(agent)}`;
  },
};

function isNightHour(hour: number): boolean {
  return hour >= NIGHT[0] || hour < NIGHT[1];
}

function formatDuration(ticks: number): string {
  const minutes = Math.round((ticks / TICKS_PER_DAY) * 24 * 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
}

function heldFoods(sim: Sim, agent: Agent): [string, number][] {
  const out: [string, number][] = [];
  for (const [item, count] of Object.entries(agent.inventory)) {
    const entry = count > 0 ? sim.catalog.byName(item) : undefined;
    const nutrition = entry ? food(sim.catalog, entry) : 0;
    if (nutrition > 0) out.push([item, nutrition]);
  }
  return out;
}

function foodHint(sim: Sim): string {
  const foods = sim.catalog.entries
    .filter((entry) => entry && !entry.retired && food(sim.catalog, entry) > 0)
    .sort((a, b) => food(sim.catalog, b) - food(sim.catalog, a))
    .slice(0, 8)
    .map((entry) => `${entry.name} ${pct(food(sim.catalog, entry))}`);
  return `Food: ${foods.join(", ")} (harvest wheat, pick berries, collect eggs, milk, fish; bake ` +
    "bread at an oven).";
}

function mattressPartIndex(sim: Sim, object: WorldObject): number {
  const design = sim.catalog.get(object.design)?.content as DesignContent | undefined;
  return design?.parts.findIndex((part) =>
    (sim.catalog.byName(part.part)?.content as PartContent | undefined)?.furniture === "mattress"
  ) ?? -1;
}

function bedPose(sim: Sim, object: WorldObject, partIndex: number) {
  if (!sim.objects.get(object.id) || object.held) return null;
  const design = sim.catalog.get(object.design)!.content as DesignContent;
  const part = design.parts[partIndex];
  const piece = rigOf(design).pieceOf[partIndex];
  const pose = piece ? object.pieces?.[piece - 1] ?? object : object;
  const R = quatMatrix(pose.rot, new Float64Array(9));
  if (R[4] < 0.8) return null;
  const [lx, ly, lz] = part.at;
  const topY = ly + part.size[1] / 2;
  const x = pose.pos[0] + R[0] * lx + R[1] * topY + R[2] * lz;
  const y = pose.pos[1] + R[3] * lx + R[4] * topY + R[5] * lz;
  const z = pose.pos[2] + R[6] * lx + R[7] * topY + R[8] * lz;
  const turnRad = (part.turn * Math.PI) / 180;
  const [ax, az] = part.size[2] >= part.size[0]
    ? [Math.sin(turnRad), Math.cos(turnRad)]
    : [Math.cos(turnRad), -Math.sin(turnRad)];
  const dx = R[0] * ax + R[2] * az;
  const dz = R[6] * ax + R[8] * az;
  return { x, y, z, yaw: Math.atan2(dx, dz) };
}

function findFreeBed(sim: Sim, agent: Agent) {
  let best: { o: WorldObject; part: number; tileX: number; tileZ: number; d: number } | null = null;
  for (const object of sim.objects.list) {
    const part = mattressPartIndex(sim, object);
    if (part < 0 || sim.agents.some((a) => a !== agent && a.sleeping === object.id)) continue;
    const pose = bedPose(sim, object, part);
    if (!pose) continue;
    const dist = Math.hypot(pose.x - agent.x, pose.z - agent.z);
    if (dist > BED_RANGE || (best && best.d <= dist)) continue;
    best = { o: object, part, tileX: Math.floor(pose.x), tileZ: Math.floor(pose.z), d: dist };
  }
  return best;
}

export function nearestOf(
  sim: Sim,
  design: Entry,
  x: number,
  z: number,
  range: number,
): { o: WorldObject; x: number; z: number; d: number } | null {
  const catalog = sim.catalog;
  const wantId = catalog.current(design)?.id ?? design.id;
  let best: { o: WorldObject; x: number; z: number; d: number } | null = null;
  for (const object of sim.objects.list) {
    const entry = catalog.get(object.design);
    if (!entry || (catalog.current(entry)?.id ?? entry.id) !== wantId || object.held) continue;
    const center = sim.physics.center(object);
    const dist = Math.hypot(center[0] - x, center[2] - z);
    if (dist <= range && (!best || dist < best.d)) {
      best = { o: object, x: Math.floor(center[0]), z: Math.floor(center[2]), d: dist };
    }
  }
  return best;
}

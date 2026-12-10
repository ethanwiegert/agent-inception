import type { DesignContent, Entry, RelationContent } from "./catalog_types.ts";
import { FISH, FISH_REGROW, waterHabitat } from "./fish.ts";
import {
  areaArgs,
  type Args,
  face,
  give,
  type Handler,
  inventoryText,
  num,
  reach,
  solidProp,
  walk,
  work,
} from "./jobs.ts";
import { octile } from "./path.ts";
import { habitatRefusal, plantInfo } from "./props.ts";
import type { Sim } from "./sim.ts";
import { type Agent, Anim, type Job } from "./sim_types.ts";
import { TICK_HZ, TICKS_PER_DAY } from "./time.ts";
import { CAST_RANGE } from "./tooltypes.ts";
import { Block } from "./world.ts";

interface TileAction {
  check(x: number, y: number, z: number): string | void;
  apply(x: number, y: number, z: number): void;
}

export function objectThere(sim: Sim, x: number, z: number): string | undefined {
  const object = sim.objects.at(x, z);
  return object ? `the ${sim.objects.nameOf(object)} stands there` : undefined;
}

function eachTile(
  sim: Sim,
  agent: Agent,
  args: Args,
  verb: string,
  anim: number,
  ticks: number,
  action: TileAction,
): Job {
  const { x0, z0, width, depth } = areaArgs(args);
  return (function* () {
    let done = 0;
    const skipped: string[] = [];
    const skip = (x: number, z: number, reason: string) => skipped.push(`(${x},${z}) ${reason}`);
    for (let j = 0; j < depth; j++) {
      for (let i = 0; i < width; i++) {
        const x = x0 + (j % 2 ? width - 1 - i : i);
        const z = z0 + j;
        const y = sim.world.heightAt(x, z);
        const before = y < 0 ? "outside the world" : action.check(x, y, z);
        if (before) {
          skip(x, z, before);
          continue;
        }
        try {
          yield* reach(sim, agent, x, z);
        } catch {
          skip(x, z, "unreachable");
          continue;
        }
        yield* work(agent, anim, ticks);
        const yNow = sim.world.heightAt(x, z);
        const after = action.check(x, yNow, z);
        if (after) {
          skip(x, z, after);
        } else {
          action.apply(x, yNow, z);
          done++;
        }
      }
    }
    return `${verb} ${done} tile${done === 1 ? "" : "s"}.` +
      (skipped.length ? ` Skipped: ${skipped.join("; ")}.` : "") + ` ${inventoryText(agent)}`;
  })();
}

function resolvePlantable(
  sim: Sim,
  agent: Agent,
  wanted: unknown,
): { seed: string; design: Entry; grow: number } {
  const catalog = sim.catalog;
  const raw = String(wanted ?? "wheat seeds").trim().toLowerCase();
  const query = catalog.byName(raw) ? raw : raw.replace(/_/g, " ");
  const options: { seed: string; design: Entry; rel: RelationContent }[] = [];
  for (const [item, count] of Object.entries(agent.inventory)) {
    const entry = count > 0 ? catalog.byName(item) : undefined;
    if (!entry) continue;
    for (const { entry: grown, rel } of catalog.links(entry.id, "grows_into")) {
      options.push({ seed: entry.name, design: grown, rel });
    }
  }
  const hit = options.find((opt) => opt.seed.toLowerCase() === query) ??
    options.find((opt) => opt.design.name.toLowerCase() === query) ??
    options.find((opt) => opt.seed.toLowerCase().startsWith(`${query} `)) ??
    options.find((opt) => opt.design.name.toLowerCase().startsWith(`${query} `));
  if (!hit) {
    const available = [...new Set(options.map((opt) => opt.seed))];
    throw new Error(
      `You have nothing to plant called "${query}". ` +
        (available.length
          ? `You can plant: ${available.join(", ")}.`
          : "You have no seeds or saplings."),
    );
  }
  const design = catalog.current(hit.design);
  if (!design) {
    throw new Error(`"${hit.design.name}" is retired, so nothing grows from ${hit.seed} now.`);
  }
  if (!(design.content as DesignContent).habitat) {
    throw new Error(
      `"${design.name}" isn't a plant (no habitat), so nothing grows from ${hit.seed} now.`,
    );
  }
  return {
    seed: hit.seed,
    design,
    grow: Math.round(((hit.rel.hours ?? 24) / 24) * TICKS_PER_DAY),
  };
}

export const FARM_HANDLERS: Record<string, Handler> = {
  till: (sim, agent, args) =>
    eachTile(sim, agent, args, "Tilled", Anim.Till, 24, {
      check(x, y, z) {
        const block = sim.world.get(x, y, z);
        const blocked = solidProp(sim, x, z) ?? objectThere(sim, x, z);
        if (blocked) return blocked;
        if (block === Block.Farmland) return "already farmland";
        if (block !== Block.Grass && block !== Block.Dirt) {
          return `${sim.blocks.name(block)} can't be tilled`;
        }
      },
      apply(x, y, z) {
        const previous = sim.blocks.name(sim.world.get(x, y, z));
        sim.setBlock(x, y, z, Block.Farmland);
        sim.fire("tilled", agent, x, y, z, previous);
      },
    }),

  plant(sim, agent, args) {
    const { seed, design, grow } = resolvePlantable(sim, agent, args.seed);
    const info = plantInfo(sim.catalog, design.id)!;
    const sizeX = sim.world.sizeX;
    return eachTile(sim, agent, args, `Planted ${design.name} on`, Anim.Plant, 16, {
      check(x, y, z) {
        const key = z * sizeX + x;
        const groundName = sim.blocks.name(sim.world.get(x, y, z));
        const ground = habitatRefusal(sim.world, info, x, z, groundName);
        if (ground?.startsWith("grows on")) return `${design.name} ${ground}`;
        if (ground) return ground;
        if (sim.crops.has(key)) return "already planted";
        const object = objectThere(sim, x, z);
        if (object) return object;
        const prop = sim.props.at(x, z);
        if (prop) return `${sim.props.info(prop)?.entry.name ?? "something"} already there`;
        if (info.solid && Math.floor(agent.x) === x && Math.floor(agent.z) === z) {
          return "you're standing there";
        }
        if (!agent.inventory[seed]) return `out of ${seed}`;
      },
      apply(x, y, z) {
        agent.inventory[seed]--;
        const plant = { design: design.id, planted: sim.tick, grow };
        if (sim.world.get(x, y, z) === Block.Farmland) {
          sim.crops.set(z * sizeX + x, plant);
          sim.cropsVersion++;
        } else {
          sim.props.set(x, z, plant);
        }
        sim.fire("planted", agent, x, y, z, design.name);
      },
    });
  },

  harvest: (sim, agent, args) =>
    eachTile(sim, agent, args, "Harvested", Anim.Harvest, 20, {
      check(x, _y, z) {
        const key = z * sim.world.sizeX + x;
        const crop = sim.crops.get(key);
        if (!crop) return "nothing planted";
        if (sim.cropGrowth(crop, key) < 1) return "not ripe yet";
      },
      apply(x, y, z) {
        const key = z * sim.world.sizeX + x;
        const crop = sim.crops.get(key)!;
        sim.crops.delete(key);
        sim.cropsVersion++;
        const design = sim.catalog.get(crop.design);
        for (const [item, count] of design ? sim.drops(design) : []) give(agent, item, count);
        sim.fire("harvested", agent, x, y, z, design?.name ?? "crop");
      },
    }),

  fish(sim, agent, args) {
    const x = num(args.x, "x");
    const z = num(args.z, "z");
    const casts = Math.min(5, Math.max(1, num(args.casts ?? 1, "casts")));
    const habitat = waterHabitat(sim.world, x, z);
    if (!habitat) throw new Error(`(${x}, ${z}) isn't water. Fish in a river, pond or the sea.`);
    return (function* () {
      const world = sim.world;
      const isBank = (cx: number, cz: number) =>
        Math.max(Math.abs(cx - x), Math.abs(cz - z)) <= CAST_RANGE &&
        world.waterTop[cz * world.sizeX + cx] < 0;
      if (!isBank(Math.floor(agent.x), Math.floor(agent.z))) {
        yield* walk(sim, agent, isBank, octile(x, z), `the bank near (${x}, ${z})`);
      }
      yield* face(agent, x, z);
      const caught: string[] = [];
      for (let cast = 0; cast < casts; cast++) {
        yield* work(agent, Anim.Fish, Math.round((3 + sim.rng.next() * 6) * TICK_HZ));
        const school = sim.schools
          .filter((s) => s.count > 0 && Math.hypot(s.x - x - 0.5, s.z - z - 0.5) < 3.5)
          .sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))[0];
        const time = sim.timeOfDay();
        const dawnOrDusk = (time > 0.2 && time < 0.32) || (time > 0.72 && time < 0.85);
        const night = time < 0.2 || time > 0.85;
        const mood = (dawnOrDusk ? 1.4 : night ? 0.6 : 1) * (sim.clouds() > 0.6 ? 1.25 : 1);
        const local = FISH.map((def, index) => ({ def, index })).filter(({ def }) =>
          def.habitat === habitat
        );
        const species = school
          ? school.species
          : local[Math.floor(sim.rng.next() * local.length)].index;
        const biteChance = Math.min(0.95, (school ? 0.7 : 0.1) * FISH[species].bite * mood);
        if (sim.rng.next() >= biteChance) continue;
        if (school) {
          if (school.count === FISH[school.species].size) {
            school.regrowAt = sim.tick + FISH_REGROW;
          }
          school.count--;
        }
        const name = sim.produce(FISH[species].name);
        if (!name) continue;
        give(agent, name, 1);
        caught.push(name);
        sim.events.push({ type: "catch", agent: agent.id, fish: name });
        sim.fire("caught", agent, x, Math.max(0, world.waterTop[z * world.sizeX + x]), z, name);
      }
      agent.anim = Anim.Idle;
      const tries = casts === 1 ? "You cast" : `You cast ${casts} times`;
      if (!caught.length) {
        return `${tries} at (${x}, ${z}) but nothing bit. Fish where you see a school ` +
          `(f on the look map); dawn and dusk are best. ${inventoryText(agent)}`;
      }
      return `${tries} at (${x}, ${z}) and caught ${caught.length}: ${caught.join(", ")}. ` +
        inventoryText(agent);
    })();
  },
};

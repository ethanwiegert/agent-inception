import { type Animal, SPECIES } from "./animals.ts";
import type { DesignContent, Entry, MaterialContent } from "./catalog_types.ts";
import { an, areaArgs, give, type Handler, inventoryText, num, reach, work } from "./jobs.ts";
import { PART_TICKS, partCost } from "./objects.ts";
import type { Sim } from "./sim.ts";
import { type Agent, Anim } from "./sim_types.ts";
import { formatCountMap } from "./text.ts";
import { TICK_HZ } from "./time.ts";
import { MAX_CRAFT_BATCHES } from "./tooltypes.ts";
import { nearestOf } from "./villagetools.ts";

const BENCH_SEARCH_RANGE = 48;
const BENCH_WORK_RANGE = 3;
const CRAFT_TICKS = TICK_HZ;
const ANIMAL_REACH = 2.2;
const ANIMAL_SEARCH_MARGIN = 2;

const GATHER_ANIMAL_VERBS: Record<string, string> = {
  sheep: "sheared",
  cow: "milked",
  chicken: "collected eggs from",
};

interface Recipe {
  output: string;
  input: string;
  extras: { material: string; count: number }[];
  count: number;
  others: string[];
}

export const MAKE_HANDLERS: Record<string, Handler> = {
  craft(sim, agent, args) {
    const times = args.times === undefined ? 1 : num(args.times, "times");
    if (times < 1 || times > MAX_CRAFT_BATCHES) {
      throw new Error(`times is 1-${MAX_CRAFT_BATCHES}.`);
    }
    const recipe = pickRecipe(sim, agent, args.item, args.from);
    const product = sim.catalog.byName(recipe.output)!;
    const benches = sim.catalog.links(product.id, "needs").map(({ entry }) => entry);
    const bench = benches
      .map((design) => nearestOf(sim, design, agent.x, agent.z, BENCH_SEARCH_RANGE))
      .filter((candidate) => candidate !== null)
      .sort((a, b) => a.d - b.d)[0];
    if (benches.length && !bench) {
      const names = benches.map((d) => `"${(sim.catalog.current(d) ?? d).name}"`).join(" or ");
      throw new Error(
        `${product.name} is made at ${
          an(names)
        } ${names}, and none stands within ${BENCH_SEARCH_RANGE} tiles. ` +
          `Build one (catalog_get ${
            names.split(" or ")[0]
          } says what it takes) and craft beside it.`,
      );
    }
    return (function* () {
      if (bench && bench.d > BENCH_WORK_RANGE) yield* reach(sim, agent, bench.x, bench.z);
      let made = 0;
      let used = 0;
      for (let i = 0; i < times; i++) {
        if (!hasIngredients(agent, recipe)) break;
        yield* work(agent, Anim.Build, CRAFT_TICKS);
        if (!hasIngredients(agent, recipe)) break;
        agent.inventory[recipe.input]--;
        for (const extra of recipe.extras) agent.inventory[extra.material] -= extra.count;
        give(agent, recipe.output, recipe.count);
        used++;
        made += recipe.count;
        const fx = Math.floor(agent.x);
        const fz = Math.floor(agent.z);
        sim.fire("crafted", agent, fx, sim.world.heightAt(fx, fz), fz, recipe.output);
      }
      const inputs = [
        recipe.input,
        ...recipe.extras.map((extra) => `${extra.count} ${extra.material}`),
      ].join(" + ");
      const shortage = used < times ? ` You ran out of ${inputs} after ${used}.` : "";
      const atBench = bench
        ? ` at the ${sim.catalog.get(bench.o.design)?.name ?? "workbench"}`
        : "";
      const alternatives = recipe.others.length
        ? ` (It's also made from ${recipe.others.join(" or ")}: pass from to choose.)`
        : "";
      return `Crafted ${made} ${recipe.output} from ${used} ${recipe.input}${atBench}.${shortage}${alternatives} ` +
        inventoryText(agent);
    })();
  },

  interact(sim, agent, args) {
    const { x0, z0, width, depth } = areaArgs(args);
    const target = args.target === undefined
      ? null
      : String(args.target).trim().toLowerCase().replace(/_/g, " ");
    const matchesTarget = (name: string, drops: string[] = []) =>
      !target || matchesWordBoundary(name, target) ||
      drops.some((item) => matchesWordBoundary(item, target));
    const dropNames = (entry: Entry | null | undefined) =>
      entry ? sim.drops(entry).map(([item]) => item) : [];
    const currentDesign = (id: number) => {
      const stored = sim.catalog.get(id);
      return (stored && sim.catalog.current(stored)) || stored;
    };
    const speciesBody = (species: number) => {
      const body = sim.catalog.byName(SPECIES[species].name);
      return body && sim.catalog.current(body);
    };

    const world = sim.world;
    const tiles: [number, number][] = [];
    for (let j = 0; j < depth; j++) {
      for (let i = 0; i < width; i++) tiles.push([x0 + (j % 2 ? width - 1 - i : i), z0 + j]);
    }
    if (tiles.every(([x, z]) => world.heightAt(x, z) < 0)) {
      throw new Error(`(${x0}, ${z0}) is outside the world.`);
    }

    const withinArea = (animal: Animal, margin: number) =>
      animal.x >= x0 - margin && animal.x < x0 + width + margin &&
      animal.z >= z0 - margin && animal.z < z0 + depth + margin;
    const isCollectable = (animal: Animal) =>
      SPECIES[animal.species].productEvery > 0 &&
      matchesTarget(SPECIES[animal.species].name, dropNames(speciesBody(animal.species)));
    const animals = sim.animals.filter((animal) =>
      withinArea(animal, ANIMAL_SEARCH_MARGIN) && isCollectable(animal)
    );

    const seenObjects = new Set<number>();
    const targetTiles = tiles.filter(([x, z]) => {
      const object = sim.objects.at(x, z);
      const prop = sim.props.at(x, z);
      const propEntry = prop && currentDesign(prop.design);
      const hasMatchingPlant = !!propEntry && matchesTarget(propEntry.name, dropNames(propEntry));
      if (!object) return hasMatchingPlant;
      if (seenObjects.has(object.id) || object.held || !matchesTarget(sim.objects.nameOf(object))) {
        return hasMatchingPlant;
      }
      seenObjects.add(object.id);
      return true;
    });

    if (!targetTiles.length && !animals.length) {
      const present = new Set<string>();
      for (const [x, z] of tiles) {
        const object = sim.objects.at(x, z);
        const prop = sim.props.at(x, z);
        if (object) present.add(`the ${sim.objects.nameOf(object)}`);
        if (prop) {
          present.add(
            `${sim.props.info(prop)?.entry.name ?? "a plant"}${object ? " under it" : ""}`,
          );
        }
      }
      for (const animal of sim.animals) {
        if (withinArea(animal, ANIMAL_SEARCH_MARGIN)) {
          const name = SPECIES[animal.species].name;
          present.add(`${an(name)} ${name}`);
        }
      }
      const what = target ? `no ${target}` : "nothing to gather";
      let hint = present.size
        ? ` There's ${[...present].join(", ")}.`
        : " interact works on trees, rocks, flowers, reeds, lily pads, bushes, saplings, built " +
          "Objects, and sheep, cows and chickens.";
      const speciesIndex = SPECIES.findIndex((def) =>
        target && matchesWordBoundary(def.name, target)
      );
      if (speciesIndex >= 0) {
        const cx = x0 + width / 2;
        const cz = z0 + depth / 2;
        const nearest = sim.animals
          .filter((animal) => animal.species === speciesIndex)
          .sort((a, b) => Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz))[0];
        if (nearest) {
          hint += ` The nearest ${SPECIES[speciesIndex].name} is at x=${Math.floor(nearest.x)} ` +
            `z=${Math.floor(nearest.z)} now (animals wander; aim an area around it).`;
        }
      }
      throw new Error(`There's ${what} ${areaText(x0, z0, width, depth)}.${hint}`);
    }

    return (function* () {
      const gained = new Map<string, number>();
      const actions: string[] = [];
      const skipped: string[] = [];
      const collect = (items: [string, number][]) => {
        for (const [item, count] of items) {
          give(agent, item, count);
          gained.set(item, (gained.get(item) ?? 0) + count);
        }
      };

      for (const [x, z] of targetTiles) {
        let object = sim.objects.at(x, z);
        let prop = sim.props.at(x, z);
        if (object && !matchesTarget(sim.objects.nameOf(object))) object = undefined;
        let plant: ReturnType<typeof gatherPlant> | null = null;
        if (prop) {
          const entry = currentDesign(prop.design);
          if (!entry || !matchesTarget(entry.name, dropNames(entry))) {
            prop = undefined;
          } else if (!(plant = gatherPlant(sim, prop)).items.length) {
            prop = undefined;
            if (!object) {
              skipped.push(
                `(${x},${z}) the ${entry.name} gives nothing (it has no drops Relation)`,
              );
              continue;
            }
          }
        }
        if (!object && !prop) {
          skipped.push(`(${x},${z}) nothing there now`);
          continue;
        }
        const label = object ? sim.objects.nameOf(object) : sim.props.info(prop!)?.entry.name ?? "";
        try {
          yield* reach(sim, agent, x, z);
        } catch {
          skipped.push(`(${x},${z}) unreachable`);
          continue;
        }
        if (object) {
          const content = sim.objects.design(object);
          const partCount = content?.parts.length ?? 1;
          yield* work(agent, Anim.Build, Math.min(8 * TICK_HZ, PART_TICKS * partCount));
          if (!sim.objects.get(object.id) || object.held) {
            skipped.push(`(${x},${z}) the ${label} is gone`);
          } else {
            const center = sim.physics.center(object);
            sim.objects.remove(object);
            sim.physics.forget(object.id);
            sim.physics.wakeNear(sim.objects.list, center[0], center[1], center[2], 1);
            collect(content ? [...partCost(content)] : []);
            actions.push(`took apart the ${label}`);
            sim.fire("gathered", agent, x, world.heightAt(x, z), z, label);
          }
        }
        if (prop) {
          yield* work(agent, plant!.anim, plant!.ticks);
          if (sim.props.at(x, z) !== prop) {
            skipped.push(`(${x},${z}) the ${sim.props.info(prop)?.entry.name ?? "plant"} is gone`);
            continue;
          }
          sim.props.set(x, z, null);
          collect(plant!.items);
          const name = sim.props.info(prop)?.entry.name ?? "plant";
          actions.push(`${plant!.verb} the ${name}`);
          sim.fire("gathered", agent, x, world.heightAt(x, z), z, name);
        }
      }

      for (const animal of animals) {
        const def = SPECIES[animal.species];
        const body = sim.catalog.byName(def.name);
        const live = body && sim.catalog.current(body);
        const items = live ? sim.drops(live) : [];
        if (!items.length) {
          skipped.push(`the ${def.name} gives nothing now (no drops Relation)`);
          continue;
        }
        if (animal.young) {
          skipped.push(
            `the young ${def.name} at (${Math.floor(animal.x)},${
              Math.floor(animal.z)
            }) gives nothing yet`,
          );
          continue;
        }
        if (sim.tick < animal.readyAt) {
          const mins = Math.ceil(((animal.readyAt - sim.tick) / sim.ticksPerDay) * 24 * 60);
          skipped.push(
            `the ${def.name} at (${Math.floor(animal.x)},${Math.floor(animal.z)}) has no ` +
              `${items[0][0]} yet (ready in ~${
                mins >= 60 ? `${Math.round(mins / 60)}h` : `${mins}m`
              })`,
          );
          continue;
        }
        if (!(yield* approachAnimal(sim, agent, animal))) {
          skipped.push(`the ${def.name} kept out of reach`);
          continue;
        }
        yield* work(agent, Anim.Harvest, TICK_HZ * 2);
        if (sim.tick < animal.readyAt) continue;
        animal.readyAt = sim.tick + def.productEvery;
        collect(items);
        actions.push(
          `${GATHER_ANIMAL_VERBS[def.name] ?? "collected from"} ${an(def.name)} ${def.name}`,
        );
        const fx = Math.floor(animal.x);
        const fz = Math.floor(animal.z);
        sim.fire("gathered", agent, fx, world.heightAt(fx, fz), fz, def.name);
      }

      const gainedText = gained.size ? `, got ${formatCountMap(gained)}` : "";
      const head = actions.length
        ? `You ${summarizeActions(actions)}${gainedText}.`
        : "You gathered nothing.";
      return head + (skipped.length ? ` Skipped: ${skipped.slice(0, 8).join("; ")}.` : "") +
        ` ${inventoryText(agent)}`;
    })();
  },
};

function summarizeActions(actions: string[]): string {
  const counts = new Map<string, number>();
  for (const action of actions) counts.set(action, (counts.get(action) ?? 0) + 1);
  return [...counts].map(([action, count]) => (count > 1 ? `${action} ×${count}` : action)).join(
    ", ",
  );
}

function areaText(x: number, z: number, width: number, depth: number): string {
  return width * depth === 1
    ? `at (${x}, ${z})`
    : `over x=${x}..${x + width - 1} z=${z}..${z + depth - 1}`;
}

function matchesWordBoundary(name: string, query: string): boolean {
  const lower = name.toLowerCase();
  return lower === query || lower.startsWith(`${query} `) || lower.endsWith(` ${query}`) ||
    lower.includes(` ${query} `);
}

function gatherPlant(
  sim: Sim,
  prop: { design: number; planted: number; grow: number },
): { items: [string, number][]; verb: string; ticks: number; anim: number } {
  const catalog = sim.catalog;
  const stored = catalog.get(prop.design);
  const entry: Entry | undefined = (stored && catalog.current(stored)) || stored;
  if (!entry) return { items: [], verb: "", ticks: 0, anim: Anim.Harvest };
  const design = entry.content as DesignContent;
  const hardness = Math.max(
    0,
    ...design.parts.map((part) =>
      (catalog.byName(part.material)?.content as MaterialContent)?.hardness ?? 0
    ),
  );
  const ticks = Math.round(16 + 6 * hardness);
  if (sim.props.growth(prop, sim.tick) < 1) {
    const seed = catalog.links(entry.id, "grows_into", true)
      .map(({ entry: linked }) => catalog.current(linked))
      .find((linked) => linked?.kind === "material");
    return {
      items: seed ? [[seed.name, 1]] : [],
      verb: "dug up",
      ticks: 16,
      anim: Anim.Plant,
    };
  }
  const isSolid = sim.props.info(prop)?.solid ?? false;
  const isStone = design.parts.some((part) =>
    (catalog.byName(part.material)?.content as MaterialContent)?.pattern === "stone"
  );
  return {
    items: sim.drops(entry),
    verb: isStone ? "broke" : isSolid ? "chopped down" : "picked",
    ticks,
    anim: isSolid ? Anim.Build : Anim.Harvest,
  };
}

function* approachAnimal(sim: Sim, agent: Agent, animal: Animal): Generator<void, boolean> {
  agent.gentle = true;
  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      if (Math.hypot(animal.x - agent.x, animal.z - agent.z) <= ANIMAL_REACH) return true;
      try {
        yield* reach(sim, agent, Math.floor(animal.x), Math.floor(animal.z));
      } catch {
        return false;
      }
    }
    return Math.hypot(animal.x - agent.x, animal.z - agent.z) <= ANIMAL_REACH;
  } finally {
    agent.gentle = false;
  }
}

function hasIngredients(agent: Agent, recipe: Recipe): boolean {
  if ((agent.inventory[recipe.input] ?? 0) < 1) return false;
  return recipe.extras.every((extra) => (agent.inventory[extra.material] ?? 0) >= extra.count);
}

function pickRecipe(sim: Sim, agent: Agent, item: unknown, from: unknown): Recipe {
  const catalog = sim.catalog;
  const raw = String(item ?? "").trim().toLowerCase();
  const want = catalog.byName(raw) ? raw : raw.replace(/_/g, " ");
  if (!want) throw new Error('Say what to craft, e.g. item: "planks".');
  const entry = catalog.byName(want);
  const craftable = craftableNow(sim, agent);
  const hint = craftable.length
    ? ` With what you carry you can craft: ${craftable.join(", ")}.`
    : " Nothing you carry is an ingredient yet (logs, stone and clay are).";
  if (!entry || entry.kind !== "material") {
    throw new Error(`"${want}" isn't a Material in the Catalog.${hint}`);
  }
  const output = catalog.current(entry);
  if (!output) throw new Error(`"${entry.name}" is retired, so nobody crafts it now.${hint}`);
  const locked = sim.village.lockedText(output);
  if (locked) throw new Error(locked);
  const recipes = recipesFor(sim, entry);
  if (!recipes.length) {
    throw new Error(
      `Nothing makes ${entry.name}: it has no made_from Relation.${hint} Recipes: catalog_find ` +
        "property type=made_from.",
    );
  }
  const fromName = from === undefined ? null : String(from).trim().toLowerCase();
  const chosen = fromName
    ? recipes.find((recipe) => recipe.input.toLowerCase() === fromName)
    : recipes.find((recipe) => (agent.inventory[recipe.input] ?? 0) > 0) ?? recipes[0];
  if (!chosen) {
    throw new Error(
      `${entry.name} isn't made from ${fromName}; it's made from ${
        recipes.map((recipe) => recipe.input).join(" or ")
      }.`,
    );
  }
  if (!hasIngredients(agent, chosen)) {
    const inputs = [
      chosen.input,
      ...chosen.extras.map((extra) => `${extra.count} ${extra.material}`),
    ].join(" + ");
    throw new Error(
      `You need ${inputs} to craft ${output.name} (${chosen.count} from each).${hint}`,
    );
  }
  const others = fromName ? [] : recipes.filter((r) => r !== chosen).map((r) => r.input);
  return { ...chosen, output: output.name, others };
}

function recipesFor(sim: Sim, entry: Entry): Recipe[] {
  const catalog = sim.catalog;
  const out: Recipe[] = [];
  for (const { entry: source, rel } of catalog.links(entry.id, "made_from")) {
    const input = catalog.current(source);
    if (input) {
      out.push({
        output: entry.name,
        input: input.name,
        count: rel.count,
        extras: rel.ingredients ?? [],
        others: [],
      });
    }
  }
  return out;
}

function craftableNow(sim: Sim, agent: Agent): string[] {
  const catalog = sim.catalog;
  const out: string[] = [];
  for (const [item, count] of Object.entries(agent.inventory)) {
    const entry = count > 0 ? catalog.byName(item) : undefined;
    if (!entry) continue;
    for (const { entry: product } of catalog.links(entry.id, "made_from", true)) {
      const live = catalog.current(product);
      if (live) out.push(`${live.name} (from ${item})`);
    }
  }
  return out;
}

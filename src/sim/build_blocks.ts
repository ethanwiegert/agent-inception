import type { MaterialContent } from "./catalog_types.ts";
import {
  type Args,
  give,
  type Handler,
  inventoryText,
  num,
  reach,
  solidProp,
  work,
} from "./jobs.ts";
import type { Sim } from "./sim.ts";
import { type Agent, Anim } from "./sim_types.ts";
import { formatCountMap } from "./text.ts";
import { TICK_HZ } from "./time.ts";
import { LAND_CELLS, LAND_SIDE, MAX_CELLS, MAX_COLUMNS, MAX_LAYERS } from "./tooltypes.ts";
import { Block, NEIGHBOR6_OFFSETS, solid } from "./world.ts";

export { MAX_CELLS };
export const BUILD_BUDGET = 50 * TICK_HZ;
export const BUILD_TICKS = 12;

const PLACE_TICKS = 20;
const STACK_TICKS = 12;
const LAND_TICKS = 7;

export function unreachableReason(agent: Agent, x: number, z: number): string {
  const far = Math.max(Math.abs(Math.floor(agent.x) - x), Math.abs(Math.floor(agent.z) - z)) > 3;
  return far ? "no way there from here (walk_to somewhere near it first)" : "out of reach";
}

export function skippedText(skipped: string[]): string {
  if (!skipped.length) return "";
  const shown = skipped.slice(0, 8).join("; ");
  const reachHint = skipped.some((entry) => entry.includes("out of reach"))
    ? " (You work on blocks within 2 tiles of somewhere you can stand and 3 up or down from " +
      "your feet; walk closer, or cut a step.)"
    : "";
  return ` Skipped: ${shown}${skipped.length > 8 ? `; and ${skipped.length - 8} more` : ""}.` +
    reachHint;
}

function villagerOccupyingCell(
  sim: Sim,
  x: number,
  y: number,
  z: number,
  self: Agent,
): Agent | undefined {
  return sim.agents.find((agent) =>
    agent !== self && Math.floor(agent.x) === x && Math.floor(agent.z) === z &&
    (y === Math.floor(agent.y) || y === Math.floor(agent.y) + 1)
  );
}

export function placeRefusal(
  sim: Sim,
  builder: Agent,
  x: number,
  y: number,
  z: number,
  needsSupportNeighbor: boolean,
): string | void {
  const world = sim.world;
  const top = world.heightAt(x, z);
  if (top < 0) return "outside the world";
  if (y < 1) return "too low";
  if (y >= world.sizeY - 2) return "too high";
  const block = world.get(x, y, z);
  if (solid(block)) return `${sim.blocks.name(block)} is there`;
  if (y > top) {
    const prop = solidProp(sim, x, z);
    if (prop) return prop;
  }
  if (y >= top) {
    const object = sim.objects.at(x, z);
    if (object) return `the ${sim.objects.nameOf(object)} is in the way`;
  }
  const standing = villagerOccupyingCell(sim, x, y, z, builder);
  if (standing) return `${standing.name} is standing there`;
  if (needsSupportNeighbor) {
    const attached = NEIGHBOR6_OFFSETS.some(([dx, dy, dz]) =>
      solid(world.get(x + dx, y + dy, z + dz))
    );
    if (!attached) return "nothing to attach it to";
  }
}

export function digRefusal(sim: Sim, x: number, y: number, z: number): string | void {
  const world = sim.world;
  const top = world.heightAt(x, z);
  if (top < 0) return "outside the world";
  if (y <= 1) return "bedrock";
  if (!solid(world.get(x, y, z))) return "nothing there";
  if (y === top) {
    const prop = solidProp(sim, x, z);
    if (prop) return prop;
    const object = sim.objects.at(x, z);
    if (object) {
      return `the ${sim.objects.nameOf(object)} stands on it (interact takes it apart)`;
    }
  }
}

function heldBlock(
  sim: Sim,
  agent: Agent,
  value: unknown,
  allowEmpty = false,
): { id: number; name: string } {
  const raw = String(value ?? "").trim().toLowerCase();
  const want = sim.blocks.byName(raw) ? raw : raw.replace(/_/g, " ");
  if (!want) throw new Error('Say which block to place, e.g. block: "stone".');
  const def = sim.blocks.byName(want);
  const held = placeableHeld(sim, agent);
  const item = sim.catalog.byName(want);
  const hint = held.length
    ? ` You can place: ${held.join(", ")}.`
    : " Dig some with break_block (grass gives dirt; deeper down there's stone).";
  if (item?.kind === "material" && (item.content as MaterialContent).form === "item") {
    throw new Error(`"${item.name}" is an item, not a block: it goes into Designs' parts.${hint}`);
  }
  if (!def || def.id === 0 || !sim.holdable(def.name)) {
    throw new Error(`"${want}" isn't a block Material.${hint}`);
  }
  const locked = sim.village.lockedText(sim.catalog.byName(def.name)!);
  if (locked) throw new Error(locked);
  if (!allowEmpty && !agent.inventory[def.name]) {
    throw new Error(`You have no ${def.name}.${hint}`);
  }
  return { id: def.id, name: def.name };
}

function placeableHeld(sim: Sim, agent: Agent): string[] {
  return Object.entries(agent.inventory)
    .filter(([item, n]) => n > 0 && (sim.blocks.byName(item)?.id ?? 0) > 0 && sim.holdable(item))
    .map(([item, n]) => `${item} ${n}`);
}

function serpentineColumns(args: Args, max = MAX_COLUMNS, side = MAX_COLUMNS): [number, number][] {
  const x0 = num(args.x, "x");
  const z0 = num(args.z, "z");
  const width = num(args.width ?? 1, "width");
  const depth = num(args.depth ?? 1, "depth");
  if (width < 1 || depth < 1 || width > side || depth > side) {
    throw new Error(`width and depth are 1-${side}.`);
  }
  if (width * depth > max) throw new Error(`At most ${max} columns per call.`);
  const out: [number, number][] = [];
  for (let j = 0; j < depth; j++) {
    for (let i = 0; i < width; i++) out.push([x0 + (j % 2 ? width - 1 - i : i), z0 + j]);
  }
  return out;
}

function shapeColumns(
  cols: [number, number][],
  width: number,
  depth: number,
  shape: "circle" | "ring",
): [number, number][] {
  const xs = cols.map((c) => c[0]);
  const zs = cols.map((c) => c[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cz = (Math.min(...zs) + Math.max(...zs)) / 2;
  const rx = Math.max(0.5, width / 2);
  const rz = Math.max(0.5, depth / 2);
  const norm = ([x, z]: [number, number]) => ((x - cx) / rx) ** 2 + ((z - cz) / rz) ** 2;
  const inside = cols.filter((c) => norm(c) <= 1.12);
  if (shape === "circle") return inside.length ? inside : cols.slice(0, 1);
  const ring = inside.filter((c) => norm(c) >= 0.34);
  return ring.length ? ring : inside;
}

function interiorFirstDigOrder(cols: [number, number][]): [number, number][] {
  const xs = cols.map((c) => c[0]);
  const zs = cols.map((c) => c[1]);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const z0 = Math.min(...zs);
  const z1 = Math.max(...zs);
  const isEdge = ([x, z]: [number, number]) => x === x0 || x === x1 || z === z0 || z === z1;
  return [...cols.filter((c) => !isEdge(c)), ...cols.filter(isEdge)];
}

function layerCount(value: unknown, name: string): number {
  const n = value === undefined ? 1 : num(value, name);
  if (n < 1 || n > MAX_LAYERS) throw new Error(`"${name}" is 1-${MAX_LAYERS}.`);
  return n;
}

function checkCellLimit(count: number) {
  if (count > MAX_CELLS) {
    throw new Error(`That's ${count} blocks; at most ${MAX_CELLS} per call. Split it up.`);
  }
}

function areaLabel(cols: [number, number][]): string {
  const [x, z] = cols[0];
  if (cols.length === 1) return ` at x=${x} z=${z}`;
  const xs = cols.map((c) => c[0]);
  const zs = cols.map((c) => c[1]);
  return ` over x=${Math.min(...xs)}..${Math.max(...xs)} z=${Math.min(...zs)}..${Math.max(...zs)}`;
}

function carryOnText(partial: [number, number, number][], remaining: [number, number][]): string {
  const segments = partial.map(([x, z, layers]) => `x=${x} z=${z} (layers ${layers})`);
  const rows = new Map<number, number[]>();
  for (const [x, z] of remaining) {
    const xs = rows.get(z);
    if (xs) xs.push(x);
    else rows.set(z, [x]);
  }
  const rects: [number, number, number, number][] = [];
  for (const [z, xs] of [...rows].sort((a, b) => a[0] - b[0])) {
    xs.sort((a, b) => a - b);
    let start = 0;
    for (let k = 1; k <= xs.length; k++) {
      if (k < xs.length && xs[k] === xs[k - 1] + 1) continue;
      const last = rects[rects.length - 1];
      if (last && last[0] === xs[start] && last[1] === xs[k - 1] && last[3] === z - 1) {
        last[3] = z;
      } else {
        rects.push([xs[start], xs[k - 1], z, z]);
      }
      start = k;
    }
  }
  for (const [x0, x1, z0, z1] of rects) {
    segments.push(
      `x=${x0} z=${z0}` +
        (x1 > x0 ? ` width=${x1 - x0 + 1}` : "") +
        (z1 > z0 ? ` depth=${z1 - z0 + 1}` : ""),
    );
  }
  return segments.join("; then ");
}

export const BLOCK_BUILD_HANDLERS: Record<string, Handler> = {
  place_block(sim, agent, args) {
    const block = heldBlock(sim, agent, args.block);
    const cols = serpentineColumns(args);
    const stack = layerCount(args.layers, "layers");
    const y0 = args.y === undefined ? undefined : num(args.y, "y");
    checkCellLimit(cols.length * stack);
    return (function* () {
      const started = sim.tick;
      let placed = 0;
      let ranOut = false;
      let leftInColumn = stack;
      const skipped: string[] = [];
      let i = 0;
      for (; i < cols.length; i++) {
        if (ranOut || sim.tick - started > BUILD_BUDGET) break;
        const [x, z] = cols[i];
        leftInColumn = stack;
        for (let k = 0; k < stack && !ranOut; k++) {
          if (!agent.inventory[block.name]) {
            ranOut = true;
            break;
          }
          const y = y0 === undefined ? sim.world.heightAt(x, z) + 1 : y0 + k;
          const why = placeRefusal(sim, agent, x, y, z, y0 !== undefined);
          if (why) {
            skipped.push(`(${x},${y},${z}) ${why}`);
            if (y0 === undefined) break;
            continue;
          }
          try {
            yield* reach(sim, agent, x, z, y);
          } catch {
            skipped.push(`(${x},${y},${z}) ${unreachableReason(agent, x, z)}`);
            continue;
          }
          yield* work(agent, Anim.Build, k ? STACK_TICKS : PLACE_TICKS);
          const late = placeRefusal(sim, agent, x, y, z, y0 !== undefined);
          if (late) {
            skipped.push(`(${x},${y},${z}) ${late}`);
            continue;
          }
          agent.inventory[block.name]--;
          sim.setBlock(x, y, z, block.id);
          sim.fire("placed", agent, x, y, z, block.name);
          placed++;
          leftInColumn--;
        }
      }
      const carry = carryOnText(
        ranOut && leftInColumn && y0 === undefined
          ? [[cols[i - 1][0], cols[i - 1][1], leftInColumn]]
          : [],
        cols.slice(ranOut && y0 === undefined ? i : ranOut ? i - 1 : i),
      );
      const again = [
        block.name,
        y0 === undefined ? "" : `y ${y0}`,
        stack === 1 ? "" : `layers ${stack}`,
      ].filter(Boolean).join(", ");
      return `Placed ${placed} ${block.name}${areaLabel(cols)}.` +
        (carry ? ` To carry on, call place_block again with ${again} for ${carry}.` : "") +
        skippedText(skipped) +
        (ranOut ? ` Ran out of ${block.name}.` : "") + ` ${inventoryText(agent)}`;
    })();
  },

  break_block(sim, agent, args) {
    const cols = interiorFirstDigOrder(serpentineColumns(args));
    const stack = layerCount(args.layers, "layers");
    const y0 = args.y === undefined ? undefined : num(args.y, "y");
    checkCellLimit(cols.length * stack);
    const dugAt = new Set<number>();
    const minTop = Math.min(...cols.map(([x, z]) => sim.world.heightAt(x, z)));
    const inPit = (x: number, z: number) =>
      dugAt.has(z * sim.world.sizeX + x) || sim.world.heightAt(x, z) < minTop - 1;
    return (function* () {
      const started = sim.tick;
      let dug = 0;
      const got = new Map<string, number>();
      const skipped: string[] = [];
      const dugWhat = new Map<string, number>();
      let i = 0;
      for (; i < cols.length; i++) {
        if (sim.tick - started > BUILD_BUDGET) break;
        const [x, z] = cols[i];
        for (let k = 0; k < stack; k++) {
          const y = y0 === undefined ? sim.world.heightAt(x, z) : y0 + k;
          const why = digRefusal(sim, x, y, z);
          if (why) {
            skipped.push(`(${x},${y},${z}) ${why}`);
            if (y0 === undefined) break;
            continue;
          }
          try {
            yield* reach(sim, agent, x, z, y, inPit);
          } catch {
            skipped.push(`(${x},${y},${z}) ${unreachableReason(agent, x, z)}`);
            continue;
          }
          const block = sim.world.get(x, y, z);
          const entry = sim.catalog.get(sim.blocks.get(block)?.entry ?? 0);
          const hardness = (entry?.content as { hardness?: number } | undefined)?.hardness ?? 1;
          yield* work(agent, Anim.Build, Math.round(16 + hardness * 4));
          const late = digRefusal(sim, x, y, z);
          if (late) {
            skipped.push(`(${x},${y},${z}) ${late}`);
            continue;
          }
          const name = sim.blocks.name(sim.world.get(x, y, z));
          sim.setBlock(x, y, z, 0);
          dugAt.add(z * sim.world.sizeX + x);
          for (const [item, count] of entry ? sim.drops(entry) : []) {
            give(agent, item, count);
            got.set(item, (got.get(item) ?? 0) + count);
          }
          dugWhat.set(name, (dugWhat.get(name) ?? 0) + 1);
          sim.fire("broken", agent, x, y, z, name);
          dug++;
        }
      }
      const what = dug
        ? `Dug ${formatCountMap(dugWhat)}${areaLabel(cols)}`
        : `Dug nothing${areaLabel(cols)}`;
      const carry = carryOnText([], cols.slice(i));
      const again = [y0 === undefined ? "" : `y ${y0}`, stack === 1 ? "" : `layers ${stack}`]
        .filter(Boolean)
        .join(", ");
      return `${what}, got ${got.size ? formatCountMap(got) : "nothing"}.` +
        (carry
          ? ` To carry on, call break_block again${again ? ` with ${again}` : ""} for ${carry}.`
          : "") +
        skippedText(skipped) +
        ` ${inventoryText(agent)}`;
    })();
  },

  terraform(sim, agent, args) {
    const action = String(args.action ?? "").trim().toLowerCase();
    if (!["raise", "lower", "flatten"].includes(action)) {
      throw new Error('action is "raise", "lower" or "flatten".');
    }
    let cols = serpentineColumns(args, LAND_SIDE * LAND_SIDE, LAND_SIDE);
    const shape = String(args.shape ?? "rect").trim().toLowerCase();
    if (!["rect", "circle", "ring"].includes(shape)) {
      throw new Error('shape is "rect", "circle" or "ring".');
    }
    if (shape !== "rect") {
      cols = shapeColumns(
        cols,
        num(args.width ?? 1, "width"),
        num(args.depth ?? 1, "depth"),
        shape as "circle" | "ring",
      );
    }
    const world = sim.world;
    if (cols.every(([x, z]) => world.heightAt(x, z) < 0)) {
      throw new Error(`(${cols[0][0]}, ${cols[0][1]}) is outside the world.`);
    }
    const amount = action === "flatten" ? 0 : layerCount(args.amount, "amount");
    if (action === "flatten" && args.amount !== undefined) {
      throw new Error("flatten takes a height, not an amount.");
    }
    const ax = Math.floor(agent.x);
    const az = Math.floor(agent.z);
    const level = args.height === undefined ? world.heightAt(ax, az) : num(args.height, "height");
    if (action === "flatten" && (level < 2 || level > world.sizeY - 4)) {
      throw new Error(`height is 2-${world.sizeY - 4}.`);
    }
    const fill = action === "lower" ? null : heldBlock(sim, agent, args.block ?? "dirt", true);
    const targetHeight = new Map<number, number>();
    const outside = cols.filter(([x, z]) => world.heightAt(x, z) < 0).length;
    for (const [x, z] of cols) {
      const top = world.heightAt(x, z);
      if (top < 0) continue;
      targetHeight.set(
        z * world.sizeX + x,
        action === "flatten" ? level : top + (action === "raise" ? amount : -amount),
      );
    }
    const remainingBlocks = () => {
      let total = 0;
      for (const [key, desired] of targetHeight) {
        total += Math.abs(
          desired - world.heightAt(key % world.sizeX, Math.floor(key / world.sizeX)),
        );
      }
      return total;
    };
    const total = remainingBlocks();
    if (action !== "flatten" && total > LAND_CELLS) {
      throw new Error(
        `That's ${total} blocks; at most ${LAND_CELLS} a call. Use a smaller area, or flatten ` +
          "to a height (it carries on over several calls).",
      );
    }
    if (action === "raise" && (agent.inventory[fill!.name] ?? 0) < total) {
      throw new Error(
        `Raising that takes ${total} ${fill!.name}; you have ${
          agent.inventory[fill!.name] ?? 0
        }. ` +
          "Dig some (lower or break_block) or name another block.",
      );
    }
    if (!total) {
      return `The ground there is already ${action === "flatten" ? `at ${level}` : "done"}.`;
    }
    const inArea = (x: number, z: number) => targetHeight.has(z * world.sizeX + x);
    const dugAt = new Set<number>();
    const inPit = (x: number, z: number) => dugAt.has(z * world.sizeX + x);
    return (function* () {
      let moved = 0;
      let ranOut = false;
      let used = 0;
      const got = new Map<string, number>();
      const skipped: string[] = outside ? [`${outside} columns outside the world`] : [];
      const hasBudget = () => moved < LAND_CELLS;

      for (const [x, z] of interiorFirstDigOrder(cols)) {
        const key = z * world.sizeX + x;
        const desired = targetHeight.get(key);
        if (desired === undefined || world.heightAt(x, z) <= desired) continue;
        if (sim.crops.has(key)) {
          skipped.push(`(${x},${z}) a crop is planted there`);
          continue;
        }
        while (hasBudget() && world.heightAt(x, z) > desired) {
          const y = world.heightAt(x, z);
          const why = digRefusal(sim, x, y, z);
          if (why) {
            skipped.push(`(${x},${y},${z}) ${why}`);
            break;
          }
          try {
            yield* reach(sim, agent, x, z, y, inPit);
          } catch {
            skipped.push(`(${x},${y},${z}) ${unreachableReason(agent, x, z)}`);
            break;
          }
          const block = world.get(x, y, z);
          const entry = sim.catalog.get(sim.blocks.get(block)?.entry ?? 0);
          const hardness = (entry?.content as { hardness?: number } | undefined)?.hardness ?? 1;
          yield* work(agent, Anim.Build, Math.round(LAND_TICKS + hardness));
          if (digRefusal(sim, x, y, z) || world.get(x, y, z) !== block) continue;
          const name = sim.blocks.name(block);
          sim.setBlock(x, y, z, 0);
          dugAt.add(key);
          if (block === Block.Grass && world.get(x, y - 1, z) === Block.Dirt) {
            sim.setBlock(x, y - 1, z, block);
          }
          for (const [item, count] of entry ? sim.drops(entry) : []) {
            give(agent, item, count);
            got.set(item, (got.get(item) ?? 0) + count);
          }
          sim.fire("broken", agent, x, y, z, name);
          moved++;
        }
      }

      for (const [x, z] of cols) {
        const key = z * world.sizeX + x;
        const desired = targetHeight.get(key);
        if (
          !fill || desired === undefined || world.heightAt(x, z) >= desired || ranOut ||
          !hasBudget()
        ) {
          continue;
        }
        if (sim.crops.has(key)) {
          skipped.push(`(${x},${z}) a crop is planted there`);
          continue;
        }
        while (hasBudget() && world.heightAt(x, z) < desired) {
          if (!agent.inventory[fill.name]) {
            ranOut = true;
            break;
          }
          const y = world.heightAt(x, z) + 1;
          const why = placeRefusal(sim, agent, x, y, z, false);
          if (why) {
            skipped.push(`(${x},${y},${z}) ${why}`);
            break;
          }
          try {
            yield* reach(sim, agent, x, z, y, inArea);
          } catch {
            skipped.push(`(${x},${y},${z}) ${unreachableReason(agent, x, z)}`);
            break;
          }
          yield* work(agent, Anim.Build, LAND_TICKS);
          if (placeRefusal(sim, agent, x, y, z, false)) continue;
          const below = world.get(x, y - 1, z);
          agent.inventory[fill.name]--;
          used++;
          if (fill.id === Block.Dirt && below === Block.Grass) {
            sim.setBlock(x, y - 1, z, Block.Dirt);
            sim.setBlock(x, y, z, Block.Grass);
          } else {
            sim.setBlock(x, y, z, fill.id);
          }
          sim.fire("placed", agent, x, y, z, fill.name);
          moved++;
        }
      }

      const remaining = remainingBlocks();
      let text = `Moved ${moved} block${moved === 1 ? "" : "s"} of earth${areaLabel(cols)}` +
        (got.size ? `, got ${formatCountMap(got)}` : "") +
        (used ? `, used ${used} ${fill!.name}` : "") +
        ".";
      if (remaining && action === "flatten" && !ranOut && !hasBudget()) {
        text +=
          ` ${remaining} to go: call terraform flatten again with the same area and height=${level}.`;
      } else if (remaining) {
        text += ` ${remaining} left undone.`;
      }
      if (ranOut) text += ` Ran out of ${fill!.name}.`;
      return text + skippedText(skipped) + ` ${inventoryText(agent)}`;
    })();
  },
};

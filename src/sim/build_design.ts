import {
  BUILD_BUDGET,
  BUILD_TICKS,
  MAX_CELLS,
  placeRefusal,
  skippedText,
  unreachableReason,
} from "./build_blocks.ts";
import type { DesignContent, Entry } from "./catalog_types.ts";
import { type Handler, inventoryText, num, reach, route, solidProp, walk, work } from "./jobs.ts";
import {
  costText,
  designSpan,
  Objects,
  PART_TICKS,
  partCost,
  turnPoint,
  type WorldObject,
} from "./objects.ts";
import { octile } from "./path.ts";
import { ensurePieces } from "./physics_shapes.ts";
import type { Sim } from "./sim.ts";
import { type Agent, Anim } from "./sim_types.ts";
import { TICK_HZ } from "./time.ts";

interface Cell {
  dx: number;
  dy: number;
  dz: number;
  material: string;
  id: number;
}

function resolveBuildableDesign(sim: Sim, value: unknown): Entry {
  const catalog = sim.catalog;
  const want = String(value ?? "").trim();
  if (!want) throw new Error('Say which Design to build, e.g. design: "stone bench".');
  const entry = /^\d+$/.test(want) ? catalog.get(Number(want)) : catalog.byName(want);
  if (!entry) {
    throw new Error(`Nothing called "${want}" in the Catalog. Try catalog_find kind design.`);
  }
  if (entry.kind !== "design") throw new Error(`"${entry.name}" is a ${entry.kind}, not a Design.`);
  const live = catalog.current(entry);
  if (!live) throw new Error(`"${entry.name}" is retired, so nothing new is built from it.`);
  const locked = sim.village.lockedText(live);
  if (locked) throw new Error(locked);
  return live;
}

function quarterTurns(value: unknown): number {
  if (value === undefined || value === null) return 0;
  const degrees = Number(value);
  if (![0, 90, 180, 270, 360, -90].includes(degrees)) {
    throw new Error("turn is 0, 90, 180 or 270 degrees.");
  }
  return (((degrees / 90) % 4) + 4) % 4;
}

function designCells(
  sim: Sim,
  design: DesignContent,
  turn: number,
  span: [number, number],
): Cell[] {
  const cells: Cell[] = [];
  const blocks = design.blocks;
  if (!blocks) return cells;
  blocks.layers.forEach((layer, dy) => {
    const layerStart = cells.length;
    layer.forEach((row, dz) => {
      const chars = [...row];
      const xs = chars.map((_, i) => i);
      if (dz % 2) xs.reverse();
      for (const dx of xs) {
        const ch = chars[dx];
        if (ch === "." || ch === " ") continue;
        const material = blocks.palette[ch];
        const id = sim.blocks.byName(material)?.id ?? 0;
        const [tx, tz] = turnPoint(dx + 0.5, dz + 0.5, turn, span);
        if (id) cells.push({ dx: Math.floor(tx), dy, dz: Math.floor(tz), material, id });
      }
    });
    const layerCells = cells.splice(layerStart);
    const dxs = layerCells.map((c) => c.dx);
    const dzs = layerCells.map((c) => c.dz);
    const x0 = Math.min(...dxs);
    const x1 = Math.max(...dxs);
    const z0 = Math.min(...dzs);
    const z1 = Math.max(...dzs);
    const isEdge = (cell: Cell) =>
      cell.dx === x0 || cell.dx === x1 || cell.dz === z0 || cell.dz === z1;
    cells.push(...layerCells.filter((c) => !isEdge(c)), ...layerCells.filter(isEdge));
  });
  return cells;
}

function findBaseHeight(sim: Sim, cells: Cell[], x0: number, z0: number): number {
  const world = sim.world;
  let fresh = 0;
  let height = 0;
  for (const cell of cells) {
    fresh = Math.max(fresh, world.heightAt(x0 + cell.dx, z0 + cell.dz) + 1);
    height = Math.max(height, cell.dy + 1);
  }
  let best = fresh;
  let hits = 0;
  for (let base = fresh; base >= Math.max(1, fresh - height - 16); base--) {
    let matches = 0;
    for (const cell of cells) {
      const x = x0 + cell.dx;
      const y = base + cell.dy;
      const z = z0 + cell.dz;
      if (world.inBounds(x, y, z) && sim.edits.get(world.index(x, y, z)) === cell.id) matches++;
    }
    if (matches > hits) {
      best = base;
      hits = matches;
    }
  }
  return best;
}

function groundBaseHeight(sim: Sim, tiles: number[]): number {
  let top = 0;
  for (const key of tiles) {
    top = Math.max(
      top,
      sim.world.heightAt(key % sim.world.sizeX, Math.floor(key / sim.world.sizeX)),
    );
  }
  return top + 1;
}

function objectPlacementRefusal(sim: Sim, self: Agent, tiles: number[]): string | undefined {
  const world = sim.world;
  const sizeX = world.sizeX;
  for (const key of tiles) {
    const x = key % sizeX;
    const z = Math.floor(key / sizeX);
    const label = `(${x},${z})`;
    if (world.heightAt(x, z) < 0) return `${label} is outside the world`;
    const other = sim.objects.at(x, z);
    if (other) return `the ${sim.objects.nameOf(other)} at ${label} is in the way`;
    const prop = solidProp(sim, x, z);
    if (prop) return `${prop} at ${label}`;
    if (world.waterTop[key] >= 0) return `${label} is water (Objects stand on dry ground)`;
    if (sim.crops.has(key)) return `a crop is growing at ${label}`;
    const villager = sim.agents.find((agent) =>
      agent !== self && Math.floor(agent.x) === x && Math.floor(agent.z) === z
    );
    if (villager) return `${villager.name} is standing at ${label}`;
  }
}

function tallyCells(cells: Cell[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const cell of cells) counts.set(cell.material, (counts.get(cell.material) ?? 0) + 1);
  return counts;
}

function formatNeedBreakdown(needs: Map<string, number>, agent: Agent): string {
  return [...needs]
    .map(([material, count]) => `${count} ${material} (you have ${agent.inventory[material] ?? 0})`)
    .join(", ");
}

function* raiseDesignObject(
  sim: Sim,
  agent: Agent,
  designId: number,
  content: DesignContent,
  x: number,
  y: number,
  z: number,
  turn: number,
  tiles: number[],
  inFootprint: (x: number, z: number) => boolean = () => false,
): Generator<void, WorldObject | string> {
  const sizeX = sim.world.sizeX;
  const occupied = new Set(tiles);
  const onObjectTile = (cx: number, cz: number) => occupied.has(cz * sizeX + cx);
  const name = sim.catalog.get(designId)!.name;
  const beside = (cx: number, cz: number) => {
    if (onObjectTile(cx, cz)) return false;
    for (const key of tiles) {
      const tx = key % sizeX;
      const tz = Math.floor(key / sizeX);
      if (Math.max(Math.abs(tx - cx), Math.abs(tz - cz)) <= 2) return true;
    }
    return false;
  };
  const outside = (cx: number, cz: number) => beside(cx, cz) && !inFootprint(cx, cz);
  const ax = Math.floor(agent.x);
  const az = Math.floor(agent.z);
  if (!outside(ax, az) && route(sim, agent, outside, octile(x, z))) {
    yield* walk(sim, agent, outside, octile(x, z), "its side");
  } else if (!beside(ax, az)) {
    try {
      yield* walk(sim, agent, beside, octile(x, z), "its side");
    } catch {
      return `${name}: you can't get beside it to put its parts up`;
    }
  }
  if (onObjectTile(Math.floor(agent.x), Math.floor(agent.z))) {
    try {
      yield* walk(sim, agent, (cx, cz) => !onObjectTile(cx, cz), () => 0, "clear ground");
    } catch {
      return `${name}: you can't step off its tiles`;
    }
  }
  yield* work(agent, Anim.Build, Math.min(8 * TICK_HZ, PART_TICKS * content.parts.length));
  const cost = partCost(content);
  const refusal = objectPlacementRefusal(sim, agent, tiles) ??
    [...cost].filter(([material, count]) => (agent.inventory[material] ?? 0) < count).map((
      [material],
    ) => `out of ${material}`)[0];
  if (refusal) return `${name}: ${refusal}`;
  for (const [material, count] of cost) agent.inventory[material] -= count;
  for (const key of tiles) {
    const tx = key % sizeX;
    const tz = Math.floor(key / sizeX);
    if (sim.props.at(tx, tz)) sim.props.set(tx, tz, null);
  }
  const object: WorldObject = {
    id: sim.objects.nextId(),
    design: designId,
    x,
    y,
    z,
    turn,
    by: agent.name,
    ...Objects.buildPose(content, x, y, z, turn),
    vel: [0, 0, 0],
    spin: [0, 0, 0],
    asleep: false,
    mover: agent.name,
    quiet: true,
  };
  const assembly = sim.physics.assembly(designId);
  if (assembly) ensurePieces(object, assembly);
  if (content.parts.some((part) => part.part === "tether")) {
    object.anchor = sim.physics.center(object);
  }
  sim.objects.add(object);
  sim.fire("built", agent, x, y, z, name);
  return object;
}

export const DESIGN_BUILD_HANDLERS: Record<string, Handler> = {
  build(sim, agent, args) {
    const design = resolveBuildableDesign(sim, args.design);
    const content = design.content as DesignContent;
    const x0 = num(args.x, "x");
    const z0 = num(args.z, "z");
    const turn = quarterTurns(args.turn);
    const span = designSpan(content);
    const [width, depth] = turn & 1 ? [span[1], span[0]] : span;
    const cells = designCells(sim, content, turn, span);
    const partTiles = content.parts.length
      ? Objects.cover(sim.world, Objects.boxes(content, x0, 0, z0, turn))
      : [];
    const sizeX = sim.world.sizeX;
    const footprintKeys = [
      ...cells.map((cell) => (z0 + cell.dz) * sizeX + x0 + cell.dx),
      ...partTiles,
    ];
    if (
      footprintKeys.every((key) => sim.world.heightAt(key % sizeX, Math.floor(key / sizeX)) < 0) ||
      sim.world.heightAt(x0, z0) < 0
    ) {
      throw new Error(`(${x0}, ${z0}) is outside the world.`);
    }
    if (args.y !== undefined && !cells.length) {
      throw new Error(
        `"${design.name}" is only parts: its Object stands on the ground, so leave out y.`,
      );
    }
    const base = args.y !== undefined
      ? num(args.y, "y")
      : cells.length
      ? findBaseHeight(sim, cells, x0, z0)
      : groundBaseHeight(sim, partTiles);
    const layers = content.blocks?.layers.length ?? 0;
    if (base < 1 || base + layers > sim.world.sizeY - 2) {
      throw new Error(
        `y=${base} is out of range: 1-${sim.world.sizeY - 2 - layers} for this Design.`,
      );
    }
    const cellCoords = (cell: Cell) => [x0 + cell.dx, base + cell.dy, z0 + cell.dz] as const;
    const remainingCells = () =>
      cells.filter((cell) => sim.world.get(...cellCoords(cell)) !== cell.id);
    const quotedName = `"${design.name}"`;
    const location = `at x=${x0} y=${base} z=${z0}${turn ? ` turned ${turn * 90}°` : ""}`;
    const expectedPose = Objects.buildPose(content, x0, base, z0, turn);
    const existingObject = () =>
      sim.objects.list.find((object) =>
        object.design === design.id && object.x === x0 && object.z === z0 && object.turn === turn &&
        !object.held &&
        Math.hypot(object.pos[0] - expectedPose.pos[0], object.pos[2] - expectedPose.pos[2]) < 0.5
      );
    const partsRemaining = content.parts.length > 0 && !existingObject();
    const todo = remainingCells();
    if (!todo.length && !partsRemaining) return `${quotedName} is already complete ${location}.`;

    const needs = tallyCells(todo);
    if (partsRemaining) {
      for (const [material, count] of partCost(content)) {
        needs.set(material, (needs.get(material) ?? 0) + count);
      }
    }
    const shortage = new Map(
      [...needs].filter(([material, count]) => (agent.inventory[material] ?? 0) < count),
    );
    if (shortage.size) {
      throw new Error(
        `You're short of ` +
          `${
            [...shortage].map(([material, count]) =>
              `${count - (agent.inventory[material] ?? 0)} ${material}`
            ).join(", ")
          } ` +
          `for ${quotedName}, which still needs ${
            formatNeedBreakdown(needs, agent)
          }. Gather it all before you ` +
          "build (craft makes some Materials from others).",
      );
    }
    if (partsRemaining) {
      const refusal = objectPlacementRefusal(sim, agent, partTiles);
      if (refusal) throw new Error(`${quotedName} can't stand ${location}: ${refusal}.`);
    }

    const footprint = new Set(footprintKeys);
    const inFootprint = (x: number, z: number) => footprint.has(z * sizeX + x);
    const tooHighToStepDown = (x: number, z: number) =>
      inFootprint(x, z) && sim.world.heightAt(x, z) >= base + 2;
    const isShutIn = () => !route(sim, agent, (cx, cz) => !inFootprint(cx, cz), () => 0);
    const wouldShutIn = (x: number, y: number, z: number, blockId: number) =>
      sim.world.withTemporaryBlock(x, y, z, blockId, isShutIn);

    return (function* () {
      let built = 0;
      const skipped: string[] = [];
      const deferred: Cell[] = [];
      const started = sim.tick;
      const budgetSpent = () => built >= MAX_CELLS || sim.tick - started > BUILD_BUDGET;

      function* layCell(
        cell: Cell,
        avoid: (x: number, z: number) => boolean,
      ): Generator<void, boolean> {
        const [x, y, z] = cellCoords(cell);
        const why = placeRefusal(sim, agent, x, y, z, false);
        if (why) {
          skipped.push(`(${x},${y},${z}) ${why}`);
          return true;
        }
        try {
          yield* reach(sim, agent, x, z, y, avoid);
        } catch {
          skipped.push(`(${x},${y},${z}) ${unreachableReason(agent, x, z)}`);
          return true;
        }
        if (wouldShutIn(x, y, z, cell.id)) return false;
        yield* work(agent, Anim.Build, BUILD_TICKS);
        const late = placeRefusal(sim, agent, x, y, z, false);
        if (late) {
          skipped.push(`(${x},${y},${z}) ${late}`);
          return true;
        }
        agent.inventory[cell.material]--;
        sim.setBlock(x, y, z, cell.id);
        sim.fire("placed", agent, x, y, z, cell.material);
        built++;
        return true;
      }

      for (const cell of todo) {
        if (budgetSpent()) break;
        if (sim.world.get(...cellCoords(cell)) === cell.id || !agent.inventory[cell.material]) {
          continue;
        }
        if (!(yield* layCell(cell, tooHighToStepDown))) deferred.push(cell);
      }
      for (const cell of deferred) {
        if (budgetSpent()) break;
        if (sim.world.get(...cellCoords(cell)) === cell.id || !agent.inventory[cell.material]) {
          continue;
        }
        if (!(yield* layCell(cell, inFootprint))) {
          skipped.push(`(${cellCoords(cell).join(",")}) would shut you in`);
        }
      }

      const rest = remainingCells();
      let object: WorldObject | null = null;
      if (partsRemaining && !rest.length && !budgetSpent()) {
        const raised = yield* raiseDesignObject(
          sim,
          agent,
          design.id,
          content,
          x0,
          base,
          z0,
          turn,
          partTiles,
          (cx, cz) => cx >= x0 && cx < x0 + width && cz >= z0 && cz < z0 + depth,
        );
        if (typeof raised === "string") skipped.push(raised);
        else object = raised;
      }
      if (built && !rest.length && !content.parts.length) {
        sim.fire("built", agent, x0, base, z0, design.name);
      }
      const done = cells.length - rest.length;
      let text = cells.length
        ? `Built ${built} block${built === 1 ? "" : "s"} of ${quotedName} ${location}: ` +
          `${done} of ${cells.length} done.`
        : object
        ? `Built ${quotedName} ${location}.`
        : `Didn't build ${quotedName} ${location}.`;
      if (object) {
        const partCount = content.parts.length;
        text += ` Its ${partCount} part${partCount === 1 ? " stands" : "s stand"} as one Object (${
          costText(partCost(content))
        } used).`;
      }
      const unfinished = rest.length || (partsRemaining && !object);
      if (unfinished) {
        const stuck = new Set(skipped.map((entry) => entry.slice(0, entry.indexOf(")") + 1)));
        const open = rest.filter((cell) => !stuck.has(`(${cellCoords(cell).join(",")})`));
        text += open.length || (partsRemaining && !object && !skipped.length)
          ? ` To carry on, call build again with design ${quotedName}, x=${x0}, z=${z0}, y=${base}` +
            `${turn ? `, turn=${turn * 90}` : ""}.`
          : " The rest is blocked.";
      }
      if (isShutIn()) {
        const door = object && sim.physics.assembly(object.design)?.joints.find((j) => j.limits);
        text += door
          ? ` You're inside with its ${door.piece} shut: use opens it.`
          : " You're shut in by your own work: break_block a wall to get out.";
      }
      return text + skippedText(skipped) + ` ${inventoryText(agent)}`;
    })();
  },
};

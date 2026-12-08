import { SPECIES } from "./animals.ts";
import type { DesignContent } from "./catalog_types.ts";
import { catalogSummary } from "./catalogtools.ts";
import { fireText } from "./firetools.ts";
import { FISH } from "./fish.ts";
import { an, clock, inventoryText } from "./jobs.ts";
import { mechanismsText } from "./jointtools.ts";
import { daylight } from "./light.ts";
import { plantInfo } from "./props.ts";
import { villageText } from "./sessiontools.ts";
import type { Sim } from "./sim.ts";
import type { Agent } from "./sim_types.ts";
import { TICK_HZ, TICKS_PER_DAY } from "./time.ts";
import { CARRY_MAX, formatMassKg, PUSH_MAX } from "./tooltypes.ts";
import { Block } from "./world.ts";
import { biomeAt } from "./worldgen.ts";

const NATURAL_MARKS: Record<number, string> = {
  [Block.Grass]: ".",
  [Block.Dirt]: "d",
  [Block.Stone]: "#",
  [Block.Farmland]: ",",
  [Block.Sand]: ":",
  [Block.Gravel]: ":",
  [Block.Clay]: ":",
};

const FIXED_MARKS = "@.,swWd#:~≈ft+^";
const SPARE_MARKS = "$=!?;<>";

const BIOME_NAMES = {
  meadow: "Sunlit Meadow",
  birch: "Birch Glade",
  highland: "Pine Highlands",
  cove: "Sandy Coves",
  marsh: "Willow River Delta",
} as const;

const plantMarkCache = new WeakMap<Sim, { version: number; marks: string[] }>();

function reservedPlantMarks(sim: Sim): string[] {
  const hit = plantMarkCache.get(sim);
  if (hit?.version === sim.catalog.version) return hit.marks;
  const marks = new Set<string>();
  for (const entry of sim.catalog.entries) {
    if (entry?.kind === "design" && (entry.content as DesignContent).habitat) {
      const info = plantInfo(sim.catalog, entry.id);
      if (info) marks.add(info.mark);
    }
  }
  const cached = { version: sim.catalog.version, marks: [...marks] };
  plantMarkCache.set(sim, cached);
  return cached.marks;
}

function partOfDay(timeOfDay: number): string {
  const hour = timeOfDay * 24;
  if (hour < 5) return "night";
  if (hour < 8) return "dawn";
  if (hour < 12) return "morning";
  if (hour < 17) return "afternoon";
  if (hour < 20) return "evening";
  return "night";
}

function heightMark(delta: number): string {
  if (delta === 0) return "=";
  const clamped = Math.min(9, Math.abs(delta));
  return delta > 0 ? String(clamped) : String.fromCharCode(96 + clamped);
}

function gameDuration(ticks: number): string {
  const minutes = Math.round((ticks / TICKS_PER_DAY) * 24 * 60);
  const realSeconds = Math.round(ticks / TICK_HZ);
  const game = minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
  return `${game} game time (${
    realSeconds >= 60 ? `${Math.round(realSeconds / 60)} min` : `${realSeconds} s`
  } real)`;
}

function formatTilesAway(distance: number): string {
  return `${distance} tile${distance === 1 ? "" : "s"}`;
}

function nearestResourcesText(
  sim: Sim,
  agent: Agent,
  ax: number,
  az: number,
  radius: number,
): string | null {
  const world = sim.world;
  const found: string[] = [];
  const wantedBlocks = new Map<number, string>([
    [Block.Sand, "sand"],
    [Block.Clay, "clay"],
    [Block.Gravel, "gravel"],
    [Block.Stone, "stone"],
  ]);
  const dropsStone = new Map<number, boolean>();
  let foundWater = false;
  let foundRock = false;

  const inspectTile = (x: number, z: number, distance: number) => {
    const h = world.heightAt(x, z);
    if (h < 0) return;
    const prop = foundRock ? undefined : sim.props.at(x, z);
    if (prop) {
      let givesStone = dropsStone.get(prop.design);
      if (givesStone === undefined) {
        const entry = sim.catalog.get(prop.design);
        givesStone = !!entry && sim.drops(entry).some(([material]) => material === "stone");
        dropsStone.set(prop.design, givesStone);
      }
      if (givesStone) {
        foundRock = true;
        const name = sim.catalog.get(prop.design)!.name;
        found.push(
          `${an(name)} ${name} to break for stone at x=${x} z=${z} (${formatTilesAway(distance)})`,
        );
      }
    }
    if (world.waterTop[z * world.sizeX + x] >= 0) {
      if (!foundWater) {
        foundWater = true;
        found.push(`water at x=${x} z=${z} (${formatTilesAway(distance)})`);
      }
      return;
    }
    const block = world.get(x, h, z);
    const label = wantedBlocks.get(block);
    if (!label) return;
    wantedBlocks.delete(block);
    found.push(`${label} at x=${x} z=${z} (${formatTilesAway(distance)})`);
  };

  for (let d = 1; d <= 40 && (wantedBlocks.size || !foundWater || !foundRock); d++) {
    for (let i = -d; i <= d; i++) {
      inspectTile(ax + i, az - d, d);
      inspectTile(ax + i, az + d, d);
      if (i > -d && i < d) {
        inspectTile(ax - d, az + i, d);
        inspectTile(ax + d, az + i, d);
      }
    }
  }

  SPECIES.forEach((def, species) => {
    if (!def.productEvery) return;
    let best: (typeof sim.animals)[number] | null = null;
    let bestDistance = Infinity;
    for (const animal of sim.animals) {
      if (animal.species !== species) continue;
      const dist = Math.hypot(animal.x - agent.x, animal.z - agent.z);
      if (dist < bestDistance) {
        best = animal;
        bestDistance = dist;
      }
    }
    if (!best || bestDistance <= radius * 1.5 || bestDistance > 40) return;
    const productEntry = sim.catalog.byName(def.name);
    const gives = productEntry ? sim.drops(productEntry)[0]?.[0] : undefined;
    found.push(
      `${an(def.name)} ${def.name}${gives ? ` (${gives})` : ""} at x=${Math.floor(best.x)} z=${
        Math.floor(best.z)
      } (${formatTilesAway(Math.round(bestDistance))}, wandering)`,
    );
  });

  return found.length ? `Nearest within 40 tiles: ${found.join(", ")}.` : null;
}

function nearbyAnimalsLines(sim: Sim, agent: Agent, maxDistance: number): string[] {
  const seen = sim.animals
    .map((animal) => ({ animal, dist: Math.hypot(animal.x - agent.x, animal.z - agent.z) }))
    .filter(({ dist }) => dist <= maxDistance);
  if (!seen.length) return [];
  const lines = ["", "Animals nearby:"];
  SPECIES.forEach((def, species) => {
    const group = seen.filter(({ animal }) => animal.species === species).sort((a, b) =>
      a.dist - b.dist
    );
    if (!group.length) return;
    const nearest = group[0].animal;
    const body = sim.catalog.byName(def.name);
    const product = def.productEvery && body ? sim.drops(body)[0]?.[0] : undefined;
    const mature = group.filter(({ animal }) => sim.tick >= animal.readyAt);
    const ready = product
      ? `, ${mature.length} with ${product} ready` +
        (mature.length
          ? ` (the nearest of them at x=${Math.floor(mature[0].animal.x)} z=${
            Math.floor(mature[0].animal.z)
          })`
          : "")
      : "";
    lines.push(
      `  ${group.length} ${def.name}${
        group.length === 1 || def.name === "sheep" ? "" : "s"
      } — nearest at x=${Math.floor(nearest.x)} z=${Math.floor(nearest.z)} (${
        Math.round(group[0].dist)
      } tiles)${ready}`,
    );
  });
  lines.push(
    "  (Animals shy away from villagers walking right at them, and follow anyone carrying " +
      "their food: is_food_for in the Catalog. interact shears, milks or collects eggs when " +
      "theirs is ready.)",
  );
  return lines;
}

function movingObjectsLines(sim: Sim, agent: Agent, maxDistance: number): string[] {
  const movable = sim.objects.list
    .filter((object) => sim.physics.shape(object.design)?.fixed === false)
    .map((object) => {
      const center = sim.physics.center(object);
      return { object, center, dist: Math.hypot(center[0] - agent.x, center[2] - agent.z) };
    })
    .filter(({ dist }) => dist <= maxDistance)
    .sort((a, b) => a.dist - b.dist);
  if (!movable.length) return [];

  const lines = ["", "Things that move:"];
  for (const { object, center, dist } of movable.slice(0, 8)) {
    const mass = sim.physics.mass(object.design);
    const handling = object.held === agent.id
      ? "you carry it"
      : object.held
      ? `carried by ${sim.agents.find((a) => a.id === object.held)?.name ?? "someone"}`
      : mass <= CARRY_MAX
      ? "carry or push"
      : mass <= PUSH_MAX
      ? "push"
      : "too heavy to move";
    const motion = !object.asleep && !object.held && Math.hypot(...object.vel) > 0.3
      ? ", moving"
      : "";
    const support = object.held ? undefined : sim.objects.restsOn(object);
    lines.push(
      `  ${sim.objects.nameOf(object)} at x=${Math.floor(center[0])} z=${Math.floor(center[2])} (${
        Math.round(dist)
      } tiles, ${formatMassKg(mass)}: ${handling}${motion})${
        support ? `, on the ${sim.objects.nameOf(support)}` : ""
      }`,
    );
  }
  if (movable.length > 8) lines.push(`  …and ${movable.length - 8} more`);
  return lines;
}

function distantOwnedObjectsLine(sim: Sim, agent: Agent, minDistance: number): string | null {
  const yours = sim.objects.list
    .filter((object) =>
      (object.mover ?? object.by) === agent.name &&
      sim.physics.shape(object.design)?.fixed === false
    )
    .map((object) => {
      const center = sim.physics.center(object);
      return { object, center, dist: Math.hypot(center[0] - agent.x, center[2] - agent.z) };
    })
    .filter(({ dist }) => dist > minDistance)
    .sort((a, b) => a.dist - b.dist);
  if (!yours.length) return null;
  const listed = yours.slice(0, 5).map(({ object, center, dist }) =>
    `${sim.objects.nameOf(object)} at x=${Math.floor(center[0])} z=${Math.floor(center[2])} (${
      Math.round(dist)
    } tiles${!object.asleep && !object.held && Math.hypot(...object.vel) > 0.3 ? ", moving" : ""})`
  ).join(", ");
  return `Yours out of view: ${listed}${yours.length > 5 ? ` and ${yours.length - 5} more` : ""}.`;
}

export function describe(sim: Sim, agent: Agent, radius: number): string {
  const world = sim.world;
  const sizeX = world.sizeX;
  const ax = Math.floor(agent.x);
  const az = Math.floor(agent.z);
  const ah = world.heightAt(ax, az);
  const timeOfDay = sim.timeOfDay();

  const others = sim.agents
    .filter((other) => other !== agent)
    .sort((a, b) =>
      Math.hypot(a.x - agent.x, a.z - agent.z) - Math.hypot(b.x - agent.x, b.z - agent.z)
    );

  const taken = new Set([
    ...FIXED_MARKS,
    ...SPECIES.map((def) => def.mark),
    ...reservedPlantMarks(sim),
  ]);
  const covered = new Map<number, [number, number][]>();
  for (let z = az - radius; z <= az + radius; z++) {
    for (let x = ax - radius; x <= ax + radius; x++) {
      const prop = sim.props.at(x, z);
      const info = prop && sim.props.info(prop);
      if (info) taken.add(info.mark);
      const object = sim.objects.at(x, z);
      if (!object) continue;
      let objectTiles = covered.get(object.id);
      if (!objectTiles) {
        objectTiles = [];
        covered.set(object.id, objectTiles);
      }
      objectTiles.push([x, z]);
    }
  }

  const objectCenterTile = new Map<number, number>();
  for (const [id, objectTiles] of covered) {
    const object = sim.objects.get(id)!;
    const center = sim.physics.center(object);
    let best = objectTiles[0];
    let bestDistSq = Infinity;
    for (const tile of objectTiles) {
      const distSq = (tile[0] + 0.5 - center[0]) ** 2 + (tile[1] + 0.5 - center[2]) ** 2;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        best = tile;
      }
    }
    objectCenterTile.set(id, best[1] * sizeX + best[0]);
  }

  const fishTiles = new Set<number>();
  for (const school of sim.schools) {
    if (school.count <= 0) continue;
    const fx = Math.floor(school.x);
    const fz = Math.floor(school.z);
    if (Math.abs(fx - ax) <= radius && Math.abs(fz - az) <= radius) {
      fishTiles.add(fz * sizeX + fx);
    }
  }

  const animalMarkAtTile = new Map<number, string>();
  for (const animal of sim.animals) {
    const fx = Math.floor(animal.x);
    const fz = Math.floor(animal.z);
    if (Math.abs(fx - ax) <= radius && Math.abs(fz - az) <= radius) {
      const key = fz * sizeX + fx;
      if (!animalMarkAtTile.has(key)) animalMarkAtTile.set(key, SPECIES[animal.species].mark);
    }
  }

  const otherMarkAtTile = new Map<number, string>();
  others.forEach((other, index) => {
    const fx = Math.floor(other.x);
    const fz = Math.floor(other.z);
    if (Math.abs(fx - ax) <= radius && Math.abs(fz - az) <= radius) {
      const key = fz * sizeX + fx;
      if (!otherMarkAtTile.has(key)) {
        otherMarkAtTile.set(key, index < 9 ? String(index + 1) : "+");
      }
    }
  });

  const builtMarks = new Map<number, string>();
  const objectMarks = new Map<number, { mark: string; name: string; how: string }>();
  const plantLegend = new Map<string, Set<string>>();

  const pickFreeMark = (name: string) =>
    [...name.toUpperCase(), ...name.toLowerCase(), ...SPARE_MARKS].find((ch) =>
      /[^\s\d]/.test(ch) && !taken.has(ch)
    ) ?? "?";

  const objectMark = (x: number, z: number): string | null => {
    const object = sim.objects.at(x, z);
    if (!object) return null;
    let legend = objectMarks.get(object.design);
    if (!legend) {
      const entry = sim.catalog.get(object.design);
      const name = entry?.name ?? "Object";
      const customMark = (entry?.content as DesignContent | undefined)?.mark;
      const mark = customMark && !taken.has(customMark) ? customMark : pickFreeMark(name);
      taken.add(mark);
      legend = { mark, name, how: "" };
      objectMarks.set(object.design, legend);
    }
    const key = z * sizeX + x;
    const flat = sim.objects.topAt(x, z) < world.heightAt(x, z) + 1.5;
    const how = world.objSolid[key]
      ? "in the way"
      : world.objLift[key]
      ? "stand on"
      : flat
      ? "walk over"
      : "walk under";
    if (!legend.how.includes(how)) legend.how = legend.how ? `${legend.how}/${how}` : how;
    return legend.mark;
  };

  const blockMark = (block: number) => {
    let mark = NATURAL_MARKS[block] ?? builtMarks.get(block);
    if (mark) return mark;
    mark = pickFreeMark(sim.blocks.name(block));
    taken.add(mark);
    builtMarks.set(block, mark);
    return mark;
  };

  const tiles: string[] = [];
  const heights: string[] = [];
  let ripe = 0;
  let growing = 0;
  let soonest = Infinity;

  for (let z = az - radius; z <= az + radius; z++) {
    let row = "";
    let heightRow = "";
    for (let x = ax - radius; x <= ax + radius; x++) {
      const h = world.heightAt(x, z);
      if (h < 0) {
        row += " ";
        heightRow += " ";
        continue;
      }
      const key = z * sizeX + x;
      let mark = blockMark(world.get(x, h, z));
      if (world.waterTop[key] >= 0) mark = world.waterTop[key] - h > 1 ? "≈" : "~";
      const prop = sim.props.at(x, z);
      const info = prop && sim.props.info(prop);
      if (prop && info) {
        const young = sim.props.growth(prop, sim.tick) < 1;
        mark = young ? "t" : info.mark;
        const names = plantLegend.get(mark) ?? new Set();
        names.add(young ? `young ${info.entry.name}` : info.entry.name);
        plantLegend.set(mark, names);
      }
      const object = sim.objects.at(x, z);
      const om = object ? objectMark(x, z) : null;
      if (om && object && objectCenterTile.get(object.id) === key) mark = om;
      const crop = sim.crops.get(key);
      if (crop) {
        const growth = sim.cropGrowth(crop, key);
        mark = growth >= 1 ? "W" : growth >= 0.4 ? "w" : "s";
        if (growth >= 1) {
          ripe++;
        } else {
          growing++;
          soonest = Math.min(soonest, (1 - growth) * crop.grow);
        }
      }
      if (fishTiles.has(key)) mark = "f";
      const animalMark = animalMarkAtTile.get(key);
      if (animalMark) mark = animalMark;
      if (world.fire[key]) mark = "^";
      const otherMark = otherMarkAtTile.get(key);
      if (otherMark) mark = otherMark;
      if (x === ax && z === az) mark = "@";
      row += mark;
      heightRow += heightMark(h - ah);
    }
    tiles.push(`${String(z).padStart(4)} ${row}`);
    heights.push(heightRow);
  }

  const feet = Math.floor(agent.y + 0.05);
  const lightCellY = feet === ah ? ah + 1 : feet;
  const light = sim.lightAt(ax, lightCellY, az);
  const day = daylight(world, timeOfDay, sim.clouds(), ax, lightCellY, az);
  const lightSource = light < 0.08
    ? "dark"
    : light > day + 1e-6
    ? "lamplight"
    : day < 0.6 && world.heightAt(ax, az) >= lightCellY
    ? "under a roof"
    : "daylight";

  const lines = [
    `${agent.name} — Day ${sim.day()}, ${clock(timeOfDay)} (${partOfDay(timeOfDay)}). Light here: ${
      light.toFixed(2)
    } (${lightSource}).`,
    `${
      agent.riding
        ? `Riding: ${
          sim.catalog.get(sim.objects.get(agent.riding)?.design ?? 0)?.name ?? "vehicle"
        } (#${agent.riding}). `
        : ""
    }Weather: ${sim.weatherText()}. You stand at x=${ax} z=${az}, ground level ${ah}. Biome: ${
      BIOME_NAMES[biomeAt(ax, az, sim.seed, sizeX, world.sizeZ)]
    }. ${inventoryText(agent)}`,
    villageText(sim, agent),
    ...[sim.board.lookText(agent)].filter(Boolean),
    "",
    `Map: x ${ax - radius}..${
      ax + radius
    } left→right (east), z top→bottom (south). Height vs. you on the right.`,
    `Legend: @ you  . grass  , farmland  s seedling  w growing crop  W ripe crop  d dirt  # stone  ` +
    `: sand/gravel  ~ shallow water (wade)  ≈ deep water (swim, slow)  f fish school  ^ fire  ${
      SPECIES.map((def) => `${def.mark} ${def.name}`).join("  ")
    }  1-9 other villagers | height = same, 1-9 higher, a-i lower`,
    ...(builtMarks.size
      ? [`Blocks: ${[...builtMarks].map(([b, m]) => `${m} ${sim.blocks.name(b)}`).join("  ")}`]
      : []),
    ...(objectMarks.size
      ? [
        `Objects: ${
          [...objectMarks.values()].map((m) => `${m.mark} ${m.name} (${m.how})`).join("  ")
        } (interact takes one apart)`,
      ]
      : []),
    ...(plantLegend.size
      ? [
        `Plants: ${
          [...plantLegend].sort().map(([m, names]) => `${m} ${[...names].sort().join("/")}`).join(
            "  ",
          )
        } (trees and rocks block walking)`,
      ]
      : []),
    ...tiles.map((row, i) => `${row}   ${heights[i]}`),
  ];

  const viewRange = radius * 1.5;
  const nearestLine = nearestResourcesText(sim, agent, ax, az, radius);
  if (nearestLine) lines.push("", nearestLine);
  if (ripe || growing) {
    const soon = growing ? `; next ripens in ~${gameDuration(soonest)}` : "";
    lines.push("", `Crops in view: ${ripe} ripe, ${growing} growing${soon}.`);
  }
  lines.push(...nearbyAnimalsLines(sim, agent, viewRange));
  lines.push(...movingObjectsLines(sim, agent, viewRange));

  const mechanisms = mechanismsText(sim, agent.x, agent.z, viewRange);
  if (mechanisms.length) {
    lines.push(
      "",
      "Mechanisms:",
      ...mechanisms,
      "  (use swings a hinge with limits or a slider to its other end, switches motors, lamps " +
        'and flames, and flips levers; use with channel "name" tunes one.)',
    );
  }
  const fires = fireText(sim, agent.x, agent.z, viewRange);
  if (fires.length) {
    lines.push(
      "",
      `Fire! Burning within ${Math.round(viewRange)} tiles (^ marks it on the map):`,
      ...fires,
      "  (Fire spreads to touching things that burn; douse x z puts it out. Paths go round it.)",
    );
  }
  const distantOwned = distantOwnedObjectsLine(sim, agent, viewRange);
  if (distantOwned) lines.push("", distantOwned);

  const schools = sim.schools
    .map((school) => ({ school, dist: Math.hypot(school.x - agent.x, school.z - agent.z) }))
    .filter(({ school, dist }) => school.count > 0 && dist <= viewRange)
    .sort((a, b) => a.dist - b.dist);
  if (schools.length) {
    lines.push("", "Fish in view:");
    for (const { school, dist } of schools) {
      lines.push(
        `  a school of ${FISH[school.species].name} at x=${Math.floor(school.x)} z=${
          Math.floor(school.z)
        } (${Math.round(dist)} tiles, ${school.count} fish)`,
      );
    }
  }
  if (others.length) {
    lines.push("", "Other villagers:");
    for (const [index, other] of others.entries()) {
      const dist = Math.hypot(other.x - agent.x, other.z - agent.z);
      lines.push(
        `  ${index < 9 ? index + 1 : "+"} ${other.name} at x=${Math.floor(other.x)} z=${
          Math.floor(other.z)
        } (${Math.round(dist)} tile${Math.round(dist) === 1 ? "" : "s"} away)`,
      );
    }
  }
  lines.push("", catalogSummary(sim));
  return lines.join("\n");
}

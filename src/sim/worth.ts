import {
  type CatalogLookup,
  type DesignContent,
  type Entry,
  type LevelName,
  LEVELS,
  LIMITS,
  type MaterialContent,
  NATURE,
  type PartContent,
} from "./catalog_types.ts";

export const BENCH_FOOD = 1.5;

export interface DraftRecipe {
  from: number;
  to: number;
  count: number;
}

interface CatalogWorthCache {
  version: number;
  worth: Map<number, number>;
  food: Map<number, number>;
  unlock: Map<number, number>;
}

const cacheByCatalog = new WeakMap<CatalogLookup, CatalogWorthCache>();

function getCache(catalog: CatalogLookup): CatalogWorthCache {
  let cache = cacheByCatalog.get(catalog);
  if (!cache || cache.version !== catalog.version) {
    cache = {
      version: catalog.version,
      worth: new Map(),
      food: new Map(),
      unlock: new Map(),
    };
    cacheByCatalog.set(catalog, cache);
  }
  return cache;
}

interface RecipeInput {
  input: number;
  count: number;
  extras: { material: string; count: number }[];
}

function recipesFor(catalog: CatalogLookup, id: number, draft?: DraftRecipe): RecipeInput[] {
  const list = catalog.links(id, "made_from").map(({ entry, rel }) => ({
    input: entry.id,
    count: rel.count,
    extras: rel.ingredients ?? [],
  }));
  if (draft?.from === id) list.push({ input: draft.to, count: draft.count, extras: [] });
  return list;
}

function extrasWorth(
  catalog: CatalogLookup,
  extras: { material: string; count: number }[],
  seen: Map<number, number>,
  draft?: DraftRecipe,
): number {
  let sum = 0;
  for (const extra of extras) {
    const entry = catalog.byName(extra.material);
    if (entry) sum += rawWorth(catalog, entry.id, seen, draft) * extra.count;
  }
  return sum;
}

function rawWorth(
  catalog: CatalogLookup,
  id: number,
  seen: Map<number, number>,
  draft?: DraftRecipe,
): number {
  const cached = seen.get(id);
  if (cached !== undefined) return cached;
  seen.set(id, 1);
  const list = recipesFor(catalog, id, draft);
  let value = list.length ? Infinity : 1;
  for (const recipe of list) {
    const totalInputWorth = rawWorth(catalog, recipe.input, seen, draft) +
      extrasWorth(catalog, recipe.extras, seen, draft);
    value = Math.min(value, totalInputWorth / recipe.count);
  }
  seen.set(id, value);
  return value;
}

export function worth(catalog: CatalogLookup, entry: Entry): number {
  if (entry.kind !== "material") return 0;
  const cache = getCache(catalog);
  let value = cache.worth.get(entry.id);
  if (value === undefined) {
    value = Math.max(LIMITS.worthFloor, rawWorth(catalog, entry.id, new Map()));
    cache.worth.set(entry.id, value);
  }
  return value;
}

export function costWorth(catalog: CatalogLookup, cost: Map<string, number>): number {
  let sum = 0;
  for (const [materialName, count] of cost) {
    const entry = catalog.byName(materialName);
    sum += (entry ? worth(catalog, entry) : 1) * count;
  }
  return sum;
}

export function recipeRefusal(catalog: CatalogLookup, draft: DraftRecipe): string | void {
  const seen = new Map<number, number>();
  const pending = [draft.from];
  const visited = new Set<number>();
  while (pending.length) {
    const id = pending.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const value = rawWorth(catalog, id, seen, draft);
    if (value < LIMITS.worthFloor - 1e-9) {
      const input = catalog.get(draft.to)!;
      const product = catalog.get(draft.from)!;
      const inputWorth = rawWorth(catalog, draft.to, seen, draft);
      const maxCount = Math.floor(inputWorth / LIMITS.worthFloor + 1e-9);
      const subject = id === draft.from
        ? `each ${product.name}`
        : `each ${catalog.get(id)!.name} (made from it)`;
      return `${subject} would be worth ${fraction(value)}, and nothing is worth less than ` +
        `${fraction(LIMITS.worthFloor)} of a log. One ${input.name} is worth ` +
        `${fraction(inputWorth)}` +
        (id === draft.from
          ? `, so it makes at most ${Math.max(1, maxCount)} ${product.name}`
          : "") +
        ". Recipes pass worth along; they don't multiply it";
    }
    for (const { entry } of catalog.links(id, "made_from", true)) pending.push(entry.id);
  }
}

export function fraction(value: number): string {
  if (value >= 1 - 1e-9) return String(Math.round(value * 100) / 100);
  const reciprocal = 1 / value;
  return Math.abs(reciprocal - Math.round(reciprocal)) < 1e-6
    ? `1/${Math.round(reciprocal)}`
    : value.toFixed(3);
}

export function food(catalog: CatalogLookup, entry: Entry): number {
  if (entry.kind !== "material") return 0;
  const cache = getCache(catalog);
  let value = cache.food.get(entry.id);
  if (value !== undefined) return value;
  cache.food.set(entry.id, 0);
  const declared = Math.min(1, (entry.content as MaterialContent).food ?? 0);
  if (!declared || entry.author === NATURE) {
    value = declared;
  } else {
    const hasWorkbench = catalog.links(entry.id, "needs").length > 0;
    let derived = Infinity;
    for (const recipe of recipesFor(catalog, entry.id)) {
      const ingredient = catalog.get(recipe.input)!;
      const boost = hasWorkbench && ingredient.author === NATURE ? BENCH_FOOD : 1;
      let inputFood = food(catalog, ingredient) * boost;
      for (const extra of recipe.extras) {
        const extraEntry = catalog.byName(extra.material);
        if (extraEntry) inputFood += food(catalog, extraEntry) * extra.count * boost;
      }
      derived = Math.min(derived, inputFood / recipe.count);
    }
    value = Math.min(declared, derived === Infinity ? 0 : derived);
  }
  cache.food.set(entry.id, value);
  return value;
}

export function unlockLevel(catalog: CatalogLookup, entry: Entry): number {
  const cache = getCache(catalog);
  let level = cache.unlock.get(entry.id);
  if (level !== undefined) return level;
  cache.unlock.set(entry.id, 0);
  level = 0;
  const declaredLevel = (name: LevelName | undefined) =>
    Math.max(0, LEVELS.indexOf(name ?? "camp"));
  const levelOfName = (name: string) => {
    const target = catalog.byName(name);
    return target ? unlockLevel(catalog, target) : 0;
  };
  if (entry.kind === "part") {
    level = declaredLevel((entry.content as PartContent).unlock);
  } else if (entry.kind === "material") {
    const material = entry.content as MaterialContent;
    level = declaredLevel(material.unlock);
    if (entry.author !== NATURE) {
      if (material.glows > 0) level = Math.max(level, levelOfName("lamp"));
      const list = recipesFor(catalog, entry.id);
      if (list.length) {
        level = Math.max(
          level,
          Math.min(...list.map((r) => unlockLevel(catalog, catalog.get(r.input)!))),
        );
      }
    }
    for (const { entry: bench } of catalog.links(entry.id, "needs")) {
      level = Math.max(level, unlockLevel(catalog, bench));
    }
  } else if (entry.kind === "design") {
    const design = entry.content as DesignContent;
    for (const mat of Object.values(design.blocks?.palette ?? {})) {
      level = Math.max(level, levelOfName(mat));
    }
    for (const part of design.parts) {
      level = Math.max(level, levelOfName(part.part), levelOfName(part.material));
    }
  }
  cache.unlock.set(entry.id, level);
  return level;
}

export function lockedIn(catalog: CatalogLookup, entry: Entry, level: number): string[] {
  const locked = new Set<string>();
  const recordIfLocked = (name: string) => {
    const target = catalog.byName(name);
    if (target && unlockLevel(catalog, target) > level) locked.add(target.name);
  };
  if (entry.kind === "design") {
    const design = entry.content as DesignContent;
    for (const mat of Object.values(design.blocks?.palette ?? {})) recordIfLocked(mat);
    for (const part of design.parts) {
      recordIfLocked(part.part);
      recordIfLocked(part.material);
    }
  } else if (unlockLevel(catalog, entry) > level) {
    locked.add(entry.name);
  }
  return [...locked];
}

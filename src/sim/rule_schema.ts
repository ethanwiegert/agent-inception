import {
  type CatalogLookup,
  channelName,
  type DesignContent,
  type Entry,
  lookupMaterialByName,
  type MaterialContent,
  type Vec3,
} from "./catalog_types.ts";
import { isPlainObject, numberInRange, onlyAllowedKeys, plainText } from "./text.ts";

export { plainText };

export const RULE_EVENTS = [
  "joined",
  "said",
  "tilled",
  "planted",
  "harvested",
  "placed",
  "broken",
  "caught",
  "crafted",
  "gathered",
  "built",
  "pushed",
  "carried",
  "mounted",
  "dismounted",
  "landed",
  "used",
  "ignited",
  "burned",
  "signal",
  "ate",
  "slept",
] as const;
export type RuleEvent = (typeof RULE_EVENTS)[number];

export type Trigger = { event: RuleEvent; what?: string } | { every: number } | { daily: number };

export type Condition =
  | { chance: number }
  | { time: [number, number] }
  | { clouds_above: number }
  | { clouds_below: number }
  | { rain_above: number }
  | { rain_below: number }
  | { wind_above: number }
  | { has: { item: string; count: number } }
  | { block: { at: Vec3; is: string } }
  | { light_above: number }
  | { light_below: number }
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition };

export interface Impulse {
  what?: string;
  up: number;
  speed: number;
  toward?: string;
}

export type Effect =
  | { give: { item: string; count: number } }
  | { take: { item: string; count: number } }
  | { set_block: { at: Vec3; to: string } }
  | { say: string }
  | { weather: { clouds: number; hours: number } }
  | { spread: { what: string; count: number } }
  | { grow: { what: string; hours: number; light_above?: number } }
  | { impulse: Impulse }
  | { switch: { what: string; on: boolean } }
  | { ignite: { at: Vec3 } }
  | { douse: { what?: string } }
  | { signal: { channel: string; on: boolean } };

export const COMPASS: Record<string, [number, number]> = {
  north: [0, -1],
  south: [0, 1],
  east: [1, 0],
  west: [-1, 0],
  northeast: [Math.SQRT1_2, -Math.SQRT1_2],
  northwest: [-Math.SQRT1_2, -Math.SQRT1_2],
  southeast: [Math.SQRT1_2, Math.SQRT1_2],
  southwest: [-Math.SQRT1_2, Math.SQRT1_2],
};

export interface RuleContent {
  cooldown_minutes?: number;
  when: Trigger;
  if: Condition | null;
  do: Effect[];
}

export const RULE_LIMITS = {
  nodes: 24,
  depth: 5,
  effects: 8,
  reach: 4,
  give: 4,
  take: 16,
  spread: 4,
  crowd: 3,
  weatherHours: 12,
  growHours: 24,
  growHoursEverywhere: 1,
  impulse: 8,
  impulseEverywhere: 3,
  impulseBodies: 16,
  switchObjects: 16,
  firingsPerHour: 20,
  stepsPerTick: 400,
} as const;

const CONDITIONS = [
  "chance",
  "time",
  "clouds_above",
  "clouds_below",
  "rain_above",
  "rain_below",
  "wind_above",
  "has",
  "block",
  "light_above",
  "light_below",
  "all",
  "any",
  "not",
];

const EFFECTS = [
  "give",
  "take",
  "set_block",
  "say",
  "weather",
  "spread",
  "grow",
  "impulse",
  "switch",
  "ignite",
  "douse",
  "signal",
];

interface RuleCheckContext {
  catalog: CatalogLookup;
  nodes: number;
  hasEventPlace: boolean;
}

function singleKeyEntry(
  value: unknown,
  where: string,
  allowed: readonly string[],
): [string, unknown] {
  if (!isPlainObject(value) || Object.keys(value).length !== 1) {
    throw new Error(`${where} must be an object with one key: one of ${allowed.join(", ")}.`);
  }
  const [key, entryValue] = Object.entries(value)[0];
  if (!allowed.includes(key)) {
    throw new Error(`${where}: unknown "${key}". Use one of ${allowed.join(", ")}.`);
  }
  return [key, entryValue];
}

function requireFields(
  value: unknown,
  keys: readonly string[],
  where: string,
): Record<string, unknown> {
  if (!isPlainObject(value)) throw new Error(`${where} must be an object with ${keys.join(", ")}.`);
  onlyAllowedKeys(value, keys, where);
  return value;
}

function parseOffset(value: unknown, where: string): Vec3 {
  const reach = RULE_LIMITS.reach;
  if (!Array.isArray(value) || value.length !== 3) {
    throw new Error(
      `${where} is an offset [dx, dy, dz] from the event's block, each -${reach}..${reach}.`,
    );
  }
  return value.map((coord, i) =>
    Math.round(numberInRange(coord, -reach, reach, `${where}[${i}]`))
  ) as Vec3;
}

export function heldMaterial(catalog: CatalogLookup, value: unknown, where: string): Entry {
  const entry = lookupMaterialByName(catalog, String(value ?? ""));
  if (!entry || entry.kind !== "material" || (entry.content as MaterialContent).form === "liquid") {
    throw new Error(
      `${where}: "${value}" isn't something you can hold. Items are Materials, like "wheat", ` +
        '"wheat seeds", "stone" or "trout"; find more with catalog_find kind "material".',
    );
  }
  if (entry.retired) throw new Error(`${where}: "${entry.name}" is retired.`);
  return entry;
}

function parsePlantDesign(catalog: CatalogLookup, value: unknown, where: string): Entry {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${where} names a plant, like "poppies" or "wheat crop".`);
  }
  const entry = lookupMaterialByName(catalog, value);
  if (!entry || entry.kind !== "design" || !(entry.content as DesignContent).habitat) {
    throw new Error(
      `${where}: "${value}" isn't a plant: a Design with a habitat, like "poppies" or "wheat crop".`,
    );
  }
  if (entry.retired) throw new Error(`${where}: "${entry.name}" is retired.`);
  return entry;
}

function requireEventPlace(ctx: RuleCheckContext, where: string) {
  if (!ctx.hasEventPlace) {
    throw new Error(
      `${where} needs a villager and a place, so it only works with an event trigger.`,
    );
  }
}

function parseMatchName(value: unknown, message: string): string {
  if (typeof value !== "string" || !value.trim() || value.length > 40) {
    throw new Error(message);
  }
  return value.trim().toLowerCase();
}

function parseTrigger(value: unknown): Trigger {
  const where = "when";
  if (!isPlainObject(value)) {
    throw new Error('when must be {"event": ...}, {"every": minutes} or {"daily": hour}.');
  }
  if ("event" in value) {
    const obj = requireFields(value, ["event", "what"], where);
    if (!RULE_EVENTS.includes(obj.event as RuleEvent)) {
      throw new Error(`when.event must be one of ${RULE_EVENTS.join(", ")}.`);
    }
    if (obj.what === undefined) return { event: obj.event as RuleEvent };
    return {
      event: obj.event as RuleEvent,
      what: parseMatchName(
        obj.what,
        'when.what is a name to match (1-40 characters), e.g. "wheat" or "stone".',
      ),
    };
  }
  const [key, val] = singleKeyEntry(value, where, ["event", "every", "daily"]);
  if (key === "every") {
    return { every: Math.round(numberInRange(val, 10, 1440, "when.every (game minutes)")) };
  }
  return { daily: numberInRange(val, 0, 23.99, "when.daily (hour of day)") };
}

function parseCondition(
  value: unknown,
  ctx: RuleCheckContext,
  depth: number,
  where: string,
): Condition {
  if (++ctx.nodes > RULE_LIMITS.nodes) {
    throw new Error(`A rule has at most ${RULE_LIMITS.nodes} conditions and effects.`);
  }
  if (depth > RULE_LIMITS.depth) {
    throw new Error(`Conditions nest at most ${RULE_LIMITS.depth} deep.`);
  }
  const [key, val] = singleKeyEntry(value, where, CONDITIONS);
  const at = `${where}.${key}`;
  switch (key) {
    case "chance":
      return { chance: numberInRange(val, 0.001, 1, at) };
    case "time": {
      if (!Array.isArray(val) || val.length !== 2) {
        throw new Error(`${at} is [from hour, to hour].`);
      }
      return {
        time: [numberInRange(val[0], 0, 24, `${at}[0]`), numberInRange(val[1], 0, 24, `${at}[1]`)],
      };
    }
    case "clouds_above":
      return { clouds_above: numberInRange(val, 0, 1, at) };
    case "clouds_below":
      return { clouds_below: numberInRange(val, 0, 1, at) };
    case "rain_above":
      return { rain_above: numberInRange(val, 0, 1, at) };
    case "rain_below":
      return { rain_below: numberInRange(val, 0, 1, at) };
    case "wind_above":
      return { wind_above: numberInRange(val, 0, 2.5, at) };
    case "has": {
      requireEventPlace(ctx, at);
      const obj = requireFields(val, ["item", "count"], at);
      return {
        has: {
          item: heldMaterial(ctx.catalog, obj.item, at).name,
          count: Math.round(numberInRange(obj.count ?? 1, 1, 999, `${at}.count`)),
        },
      };
    }
    case "block": {
      requireEventPlace(ctx, at);
      const obj = requireFields(val, ["at", "is"], at);
      const blockName = String(obj.is ?? "").trim().toLowerCase();
      const known = blockName === "air" || ctx.catalog.byName(blockName)?.kind === "material";
      if (!known) throw new Error(`${at}.is must be "air" or a material, like "stone".`);
      return { block: { at: parseOffset(obj.at, `${at}.at`), is: blockName } };
    }
    case "light_above":
    case "light_below": {
      requireEventPlace(ctx, at);
      const threshold = numberInRange(val, 0, 1, at);
      return key === "light_above" ? { light_above: threshold } : { light_below: threshold };
    }
    case "all":
    case "any": {
      if (!Array.isArray(val) || !val.length || val.length > 8) {
        throw new Error(`${at} is a list of 1-8 conditions.`);
      }
      const list = val.map((child, i) => parseCondition(child, ctx, depth + 1, `${at}[${i}]`));
      return key === "all" ? { all: list } : { any: list };
    }
    default:
      return { not: parseCondition(val, ctx, depth + 1, at) };
  }
}

function parseEffect(value: unknown, ctx: RuleCheckContext, where: string): Effect {
  if (++ctx.nodes > RULE_LIMITS.nodes) {
    throw new Error(`A rule has at most ${RULE_LIMITS.nodes} conditions and effects.`);
  }
  const [key, val] = singleKeyEntry(value, where, EFFECTS);
  const at = `${where}.${key}`;
  switch (key) {
    case "give":
    case "take": {
      requireEventPlace(ctx, at);
      const obj = requireFields(val, ["item", "count"], at);
      const maxCount = key === "give" ? RULE_LIMITS.give : RULE_LIMITS.take;
      const itemEffect = {
        item: heldMaterial(ctx.catalog, obj.item, at).name,
        count: Math.round(numberInRange(obj.count ?? 1, 1, maxCount, `${at}.count`)),
      };
      return key === "give" ? { give: itemEffect } : { take: itemEffect };
    }
    case "set_block": {
      requireEventPlace(ctx, at);
      const obj = requireFields(val, ["at", "to"], at);
      const target = String(obj.to ?? "").trim().toLowerCase();
      if (target === "air") {
        return { set_block: { at: parseOffset(obj.at, `${at}.at`), to: target } };
      }
      const material = ctx.catalog.byName(target);
      if (
        material?.kind !== "material" || (material.content as MaterialContent).form !== "block"
      ) {
        throw new Error(`${at}.to must be "air" or a block material, like "cobble".`);
      }
      if (material.retired) throw new Error(`${at}.to: "${material.name}" is retired.`);
      return { set_block: { at: parseOffset(obj.at, `${at}.at`), to: material.name } };
    }
    case "say": {
      if (typeof val !== "string" || !val.trim() || val.length > 140) {
        throw new Error(`${at} is 1-140 characters of text.`);
      }
      return { say: plainText(val) };
    }
    case "spread": {
      const obj = requireFields(val, ["what", "count"], at);
      return {
        spread: {
          what: parsePlantDesign(ctx.catalog, obj.what, `${at}.what`).name,
          count: Math.round(numberInRange(obj.count ?? 1, 1, RULE_LIMITS.spread, `${at}.count`)),
        },
      };
    }
    case "grow": {
      const obj = requireFields(val, ["what", "hours", "light_above"], at);
      const maxHours = ctx.hasEventPlace ? RULE_LIMITS.growHours : RULE_LIMITS.growHoursEverywhere;
      const grow: { what: string; hours: number; light_above?: number } = {
        what: parsePlantDesign(ctx.catalog, obj.what, `${at}.what`).name,
        hours: numberInRange(obj.hours ?? 1, 0.1, maxHours, `${at}.hours`),
      };
      if (obj.light_above !== undefined) {
        grow.light_above = numberInRange(obj.light_above, 0, 1, `${at}.light_above`);
      }
      return { grow };
    }
    case "ignite": {
      requireEventPlace(ctx, at);
      const obj = requireFields(val, ["at"], at);
      return { ignite: { at: parseOffset(obj.at ?? [0, 0, 0], `${at}.at`) } };
    }
    case "douse": {
      const obj = requireFields(val ?? {}, ["what"], at);
      if (obj.what === undefined) return { douse: {} };
      return {
        douse: {
          what: parseMatchName(
            obj.what,
            `${at}.what is a name to match (1-40 characters), e.g. "oak".`,
          ),
        },
      };
    }
    case "signal": {
      const obj = requireFields(val, ["channel", "on"], at);
      if (typeof obj.on !== "boolean") throw new Error(`${at}.on is true (on) or false (off).`);
      return { signal: { channel: channelName(obj.channel, `${at}.channel`), on: obj.on } };
    }
    case "impulse": {
      const obj = requireFields(val, ["what", "up", "speed", "toward"], at);
      const maxSpeed = ctx.hasEventPlace ? RULE_LIMITS.impulse : RULE_LIMITS.impulseEverywhere;
      const impulse: Impulse = {
        up: numberInRange(obj.up ?? 0, 0, maxSpeed, `${at}.up`),
        speed: numberInRange(obj.speed ?? 0, 0, maxSpeed, `${at}.speed`),
      };
      if (!impulse.up && !impulse.speed) throw new Error(`${at} needs up or speed above 0.`);
      if (obj.what !== undefined) {
        impulse.what = parseMatchName(
          obj.what,
          `${at}.what is a name to match (1-40 characters), e.g. "ball".`,
        );
      }
      if (obj.toward !== undefined) {
        const direction = String(obj.toward).toLowerCase();
        if (direction !== "away" && !(direction in COMPASS)) {
          throw new Error(`${at}.toward is "away" or a compass direction like "east".`);
        }
        if (direction === "away" && !ctx.hasEventPlace) {
          throw new Error(`${at}.toward "away" needs an event trigger.`);
        }
        impulse.toward = direction;
      }
      if (impulse.speed && !impulse.toward && !ctx.hasEventPlace) {
        throw new Error(`${at} on a timer needs toward (a compass direction) for its speed.`);
      }
      return { impulse };
    }
    case "switch": {
      const obj = requireFields(val, ["what", "on"], at);
      const what = parseMatchName(
        obj.what,
        `${at}.what names the Objects whose motors it switches, e.g. "windmill".`,
      );
      if (typeof obj.on !== "boolean") throw new Error(`${at}.on is true (start) or false (stop).`);
      return { switch: { what, on: obj.on } };
    }
    default: {
      const obj = requireFields(val, ["clouds", "hours"], at);
      return {
        weather: {
          clouds: numberInRange(obj.clouds, 0, 1, `${at}.clouds`),
          hours: numberInRange(obj.hours ?? 2, 0.5, RULE_LIMITS.weatherHours, `${at}.hours`),
        },
      };
    }
  }
}

export function validateRule(raw: Record<string, unknown>, catalog: CatalogLookup): RuleContent {
  const unexpected = Object.keys(raw).find((key) =>
    !["when", "if", "do", "cooldown_minutes"].includes(key)
  );
  if (unexpected !== undefined) {
    throw new Error(`rule: unknown field "${unexpected}". A rule is {"when", "if", "do"}.`);
  }
  const when = parseTrigger(raw.when);
  const ctx: RuleCheckContext = { catalog, nodes: 0, hasEventPlace: "event" in when };
  const cond = raw.if === undefined || raw.if === null
    ? null
    : parseCondition(raw.if, ctx, 1, "if");
  if (!Array.isArray(raw.do) || !raw.do.length || raw.do.length > RULE_LIMITS.effects) {
    throw new Error(`do is a list of 1-${RULE_LIMITS.effects} effects.`);
  }
  const out: RuleContent = {
    when,
    if: cond,
    do: raw.do.map((item, i) => parseEffect(item, ctx, `do[${i}]`)),
  };
  if (raw.cooldown_minutes !== undefined) {
    const minutes = Number(raw.cooldown_minutes);
    if (!Number.isFinite(minutes) || minutes < 0 || minutes > 1440) {
      throw new Error("cooldown_minutes is 0-1440 game minutes.");
    }
    out.cooldown_minutes = minutes;
  }
  return out;
}

export function saysWords(text: string, words: string): boolean {
  const normalize = (value: string) =>
    ` ${value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  return normalize(text).includes(normalize(words));
}

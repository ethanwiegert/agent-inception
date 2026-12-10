import { TICK_HZ, TICKS_PER_DAY } from "./time.ts";

export interface ToolDef {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
  client?: boolean;
}

const TICKS_PER_HOUR = TICKS_PER_DAY / 24;

export const MAX_AREA = 16;
export const MAX_COLUMNS = 16;
export const MAX_LAYERS = 4;
export const MAX_CELLS = 48;
export const LAND_SIDE = 8;
export const LAND_CELLS = 64;
export const MAX_CRAFT_BATCHES = 16;
export const CAST_RANGE = 4;
export const CARRY_MAX = 0.3;
export const PUSH_MAX = 8;
export const MAX_PUSH_TILES = 8;
export const SIGNAL_RANGE = 16;
export const AUTHOR_LIMITS = { hour: 5, day: 50 } as const;
export const CATALOG_PAGE_SIZE = 25;
export const MAX_BITES = 8;
export const BED_RANGE = 16;
export const NIGHT: [number, number] = [19, 6];
export const BODY_SIZE = [1.2, 2.4, 1.2] as const;

export const FIRE_LIMITS = {
  burning: 64,
  perFire: 48,
  spreadTicks: TICK_HZ,
  spreadChance: 0.3,
  rain: 0.85,
  rainChance: 0.25,
} as const;

export const BOARD_LIMITS = {
  text: 140,
  open: 12,
  replies: 8,
  perVillager: 2,
  posted: TICKS_PER_DAY * 3,
  kept: TICKS_PER_DAY,
} as const;

export const NEEDS = {
  hunger: 1,
  tire: 0.5,
  work: 0.6,
  low: 0.25,
  slow: 0.7,
  bedHours: 4,
  groundHours: 8,
  away: TICKS_PER_HOUR,
} as const;

export const VILLAGE_LIMITS = {
  errands: 3,
  board: 6,
  held: 2,
  posted: TICKS_PER_DAY * 2,
  taken: TICKS_PER_DAY,
  gap: TICKS_PER_HOUR,
  bounty: 24,
  harvest: 0.25,
  firstBuild: 10,
  borrowed: 2,
} as const;

export const intParam = (description: string) => ({ type: "integer", description });

export const formatMassKg = (tonnes: number) =>
  tonnes >= 1 ? `${Math.round(tonnes * 10) / 10} t` : `${Math.round(tonnes * 100) * 10} kg`;

export function areaSchemaProperties(
  maxTiles = MAX_AREA,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    x: intParam("West edge of the area (x grows east)."),
    z: intParam("North edge of the area (z grows south)."),
    width: { ...intParam("Tiles along x, default 1."), minimum: 1, maximum: maxTiles },
    depth: { ...intParam("Tiles along z, default 1."), minimum: 1, maximum: maxTiles },
    ...extra,
  };
}

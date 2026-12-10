import { defaultFloatsee } from "./floatsee.ts";
import { hash32 } from "./rng.ts";
import type { SaveData } from "./sim.ts";

export const SAVE_VERSION = 8;
export const OLDEST_SAVE = 2;
export const FILE_FORMAT = "agent-inception world";

export class SaveError extends Error {
  constructor(readonly kind: "newer" | "older" | "broken", message: string) {
    super(message);
  }
}

type RawSave = Record<string, unknown>;

const MIGRATIONS: Record<number, (save: RawSave) => RawSave> = {
  2: (save) => ({ ...save, version: 3, name: worldName(Number(save.seed)) }),
  3: (save) => ({
    ...save,
    version: 4,
    agents: Array.isArray(save.agents)
      ? (save.agents as RawSave[]).map((agent, index) => ({
        ...agent,
        floatsee: agent.floatsee ??
          defaultFloatsee(typeof agent.color === "number" ? agent.color : index),
        expression: agent.expression ?? "happy",
      }))
      : save.agents,
  }),
  4: (save) => ({ ...save, version: 5, sizeX: 256, sizeY: 64, sizeZ: 256, genVersion: 1 }),
  5: (save) => ({ ...save, version: 6 }),
  6: (save) => ({ ...save, version: 7 }),
  7: (save) => ({ ...save, version: 8, moments: [] }),
};

export function migrateSave(raw: unknown): SaveData {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new SaveError("broken", "That isn't a saved world.");
  }
  let save = raw as RawSave;
  const version = save.version;
  if (typeof version !== "number" || !Number.isInteger(version)) {
    throw new SaveError("broken", "That save doesn't say its version.");
  }
  if (version > SAVE_VERSION) {
    throw new SaveError(
      "newer",
      `That world was saved by a newer agent-inception (save version ${version}; this one reads ` +
        `up to ${SAVE_VERSION}). Reload the page to get the latest version.`,
    );
  }
  if (version < OLDEST_SAVE) {
    throw new SaveError("older", `Save version ${version} is from before saves were kept.`);
  }
  for (let v = version; v < SAVE_VERSION; v++) save = MIGRATIONS[v](save);
  validateSaveShape(save);
  return save as unknown as SaveData;
}

function validateSaveShape(save: RawSave) {
  const fail = (field: string): never => {
    throw new SaveError("broken", `That save is damaged (${field}).`);
  };
  const isSafeInt = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value);
  if (!isSafeInt(save.seed)) fail("seed");
  if (!isSafeInt(save.sizeX) || !isSafeInt(save.sizeY) || !isSafeInt(save.sizeZ)) {
    fail("world size");
  }
  if (
    (save.sizeX as number) < 32 || (save.sizeX as number) > 1024 ||
    (save.sizeZ as number) < 32 || (save.sizeZ as number) > 1024 ||
    (save.sizeY as number) < 16 || (save.sizeY as number) > 128
  ) {
    fail("world size outside 32-1024 × 16-128");
  }
  if (!isSafeInt(save.genVersion)) fail("generator version");
  if (!isSafeInt(save.tick) || (save.tick as number) < 0) fail("tick");
  if (!isSafeInt(save.dayOffset)) fail("clock");
  if (typeof save.name !== "string") fail("name");
  if (!Array.isArray(save.edits) || save.edits.length % 2 || !save.edits.every(isSafeInt)) {
    fail("blocks");
  }
  if (
    !Array.isArray(save.crops) || !save.crops.every((c) => Array.isArray(c) && c.every(isSafeInt))
  ) {
    fail("crops");
  }
  if (!Array.isArray(save.agents) || save.agents.length > 1000) fail("villagers");
  for (const agent of save.agents as RawSave[]) {
    if (
      typeof agent !== "object" || agent === null ||
      !isSafeInt(agent.id) || typeof agent.name !== "string"
    ) {
      fail("a villager");
    }
    for (const axis of ["x", "y", "z"]) {
      if (!Number.isFinite(agent[axis])) fail(`${agent.name}'s place`);
    }
    if (typeof agent.inventory !== "object" || agent.inventory === null) {
      fail(`${agent.name}'s inventory`);
    }
    if (!Array.isArray(agent.journal)) fail(`${agent.name}'s journal`);
  }
  if (save.sessions !== undefined && !Array.isArray(save.sessions)) fail("sessions");
  if (!Array.isArray(save.moments)) fail("moments");
}

const WORLD_ADJECTIVES = [
  "Mossy",
  "Windy",
  "Sunny",
  "Quiet",
  "Clover",
  "Amber",
  "Misty",
  "Golden",
  "Bramble",
  "Willow",
  "Heather",
  "Tumble",
  "Pebble",
  "Honey",
  "Fern",
  "Maple",
];

const WORLD_LANDFORMS = [
  "Hollow",
  "Isle",
  "Meadow",
  "Reach",
  "Cove",
  "Downs",
  "Glen",
  "Haven",
  "Brook",
  "Knoll",
];

export function worldName(seed: number): string {
  const h = hash32(seed ^ 0x6e616d65);
  return `${WORLD_ADJECTIVES[h % WORLD_ADJECTIVES.length]} ${
    WORLD_LANDFORMS[(h >>> 8) % WORLD_LANDFORMS.length]
  }`;
}

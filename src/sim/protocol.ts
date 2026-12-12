import type { Wish } from "./board.ts";
import type { CatalogSave, Entry, Proposal } from "./catalog_types.ts";
import type { FloatseeAppearance } from "./floatsee.ts";
import type { WorldObject } from "./objects.ts";
import type { PropDiff } from "./props.ts";
import type { CallResult, SimEvent } from "./sim_types.ts";
import type { VillageStatus } from "./village.ts";
import type { WorldData } from "./world.ts";

export const AGENT_STRIDE = 11;
export const BODY_STRIDE = 8;
export const ANIMAL_STRIDE = 9;
export const ANIMAL_READY = 1;
export const ANIMAL_YOUNG = 2;
export const SCHOOL_STRIDE = 5;
export const CROP_STRIDE = 8;
export const FIRE_STRIDE = 8;
export const FIRE_KINDS = ["block", "plant", "crop", "object"] as const;

export interface AgentProfile {
  name: string;
  body: number | null;
  floatsee: FloatseeAppearance;
}

export interface CatalogDelta {
  entries: Entry[];
  status?: [number, boolean, number | null][];
  proposals: Proposal[];
}

export const SLOTS = 3;

export type SlotInfo =
  | { slot: number; empty: true }
  | {
    slot: number;
    empty?: false;
    name: string;
    seed: number;
    day: number;
    savedAt: number;
    villagers: string[];
  };

export type SlotOp =
  | { op: "list" }
  | { op: "save" }
  | { op: "delete"; slot: number }
  | { op: "export"; slot: number }
  | { op: "import"; data: ArrayBuffer };

export interface SlotsReply {
  type: "slots";
  req: number;
  slots: SlotInfo[];
  error?: string;
  file?: { name: string; bytes: Uint8Array<ArrayBuffer> };
  slot?: number;
}

export type ToWorker =
  | { type: "init"; seed?: number; slot: number; size?: number }
  | ({ type: "slots"; req: number } & SlotOp)
  | { type: "call"; callId: number; session: string; tool: string; args: Record<string, unknown> }
  | { type: "speed"; speed: number }
  | { type: "setTime"; timeOfDay: number }
  | { type: "villageLife"; on: boolean }
  | {
    type: "weather";
    clouds: number | null;
    preset?: "natural" | "clear" | "breezy" | "cloudy" | "rain" | "storm";
  }
  | { type: "wish"; text: string; for: string | null }
  | { type: "chat"; text: string; for: string | null }
  | { type: "unpin"; id: number }
  | { type: "hideReply"; wish: number; index: number; hidden: boolean }
  | { type: "forgetSessions" }
  | { type: "save" };

export interface ReadyMessage {
  type: "ready";
  seed: number;
  slot: number;
  name: string;
  notice?: string;
  world: WorldData;
  caughtUp: number;
  props: { generated: Int32Array<ArrayBuffer>; diff: PropDiff };
  objects: WorldObject[];
  catalog: CatalogSave;
}

export interface TickMessage {
  type: "tick";
  tick: number;
  day: number;
  timeOfDay: number;
  speed: number;
  clouds: number;
  weather2?: [number, number, number, number, number];
  heldClouds: number | null;
  agents: Float32Array<ArrayBuffer>;
  animals: Float32Array<ArrayBuffer>;
  schools: Float32Array<ArrayBuffer>;
  profiles?: AgentProfile[];
  edits: Int32Array<ArrayBuffer>;
  props?: PropDiff;
  objects?: WorldObject[];
  bodies?: Float32Array<ArrayBuffer>;
  catalog?: CatalogDelta;
  village?: VillageStatus;
  board?: Wish[];
  crops?: Float32Array<ArrayBuffer>;
  fires?: Float32Array<ArrayBuffer>;
  events: SimEvent[];
  results: CallResult[];
}

export interface ResultsMessage {
  type: "results";
  results: CallResult[];
}

export type FromWorker = ReadyMessage | TickMessage | ResultsMessage | SlotsReply;

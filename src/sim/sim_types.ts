import type { Expression, FloatseeAppearance } from "./floatsee.ts";

export const Anim = {
  Idle: 0,
  Walk: 1,
  Till: 2,
  Plant: 3,
  Harvest: 4,
  Build: 5,
  Fish: 6,
  Fall: 7,
  Sleep: 8,
  Eat: 9,
  Wade: 10,
  Swim: 11,
  Ride: 12,
  Row: 13,
} as const;

export const KNOCK_SPEED = 1.5;
export const KNOCK_MOMENTUM = 0.12;
export const DOWN_TICKS = 40;
export const GRACE_TICKS = 200;
export const STEADY_MASS = 0.6;

export type Job = Generator<void, string, void>;

export interface QueuedJob {
  callId: number;
  job: Job;
  startX?: number;
  startZ?: number;
}

export interface Agent {
  id: number;
  name: string;
  color: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  anim: number;
  stride: number;
  inventory: Record<string, number>;
  journal: string[];
  body: number | null;
  floatsee: FloatseeAppearance;
  expression: Expression;
  baseExpression?: Expression;
  expressionUntil?: number;
  lastActive: number;
  authored: number[];
  key?: string;
  gentle?: boolean;
  notes: string[];
  chatPending?: boolean;
  downUntil?: number;
  graceUntil?: number;
  resume?: number;
  knock?: [number, number];
  pushing?: number;
  fed: number;
  rested: number;
  pace?: number;
  sleeping?: number;
  riding?: number;
  queue: QueuedJob[];
}

export interface Crop {
  design: number;
  planted: number;
  grow: number;
  ripe?: true;
}

export type SimEvent =
  | { type: "say"; agent: number; text: string }
  | { type: "chat"; agent: 0; text: string; to?: string }
  | { type: "joined"; agent: number }
  | { type: "moment"; kind: string; text: string; x: number; y: number; z: number }
  | { type: "catch"; agent: number; fish: string }
  | { type: "rule"; agent: number; rule: string; text: string }
  | { type: "catalog"; agent: number; text: string }
  | { type: "physics"; agent: number; text: string }
  | { type: "village"; agent: number; text: string }
  | { type: "board"; agent: number; wish: number; text: string }
  | { type: "signal"; from: [number, number, number]; to: number[]; on: boolean };

export interface CallResult {
  callId: number;
  text: string;
  isError: boolean;
}

export interface SimWorldOptions {
  sizeX?: number;
  sizeY?: number;
  sizeZ?: number;
  genVersion?: number;
}

export function inventoryOf(items: Record<string, number>): Record<string, number> {
  return Object.assign(Object.create(null), items);
}

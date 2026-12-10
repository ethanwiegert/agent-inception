import { idbDone, idbRequest, openDbPool } from "./idb.ts";
import { sanitizePostcardText } from "./postcard.ts";

export interface ChronicleFrame {
  id?: number;
  at: number;
  label: string;
  jpeg: string;
  slot?: number;
  seed?: number;
  day?: number;
  kind?: string;
}

export const CHRONICLE_CAP = 120;

export const MILESTONE_KINDS = new Set([
  "first_join",
  "village_level",
  "big_build",
  "first_harvest",
  "boat_launch",
  "proposal_passed",
  "wish_done",
]);

const DB_NAME = "agent-inception-chronicle";
const DB_VERSION = 1;
const STORE_NAME = "frames";

const openChronicleDb = openDbPool(DB_NAME, DB_VERSION, (db) => {
  if (!db.objectStoreNames.contains(STORE_NAME)) {
    db.createObjectStore(STORE_NAME, { keyPath: "id", autoIncrement: true });
  }
});

export function pickEvictions(frames: ChronicleFrame[], cap: number): number[] {
  const excess = frames.length - cap;
  if (excess <= 0) return [];
  const sorted = [...frames].sort((a, b) => a.at - b.at);
  const routine = sorted.filter((f) => !f.kind || !MILESTONE_KINDS.has(f.kind));
  const milestones = sorted.filter((f) => f.kind && MILESTONE_KINDS.has(f.kind));
  const drop: number[] = [];
  for (const frame of [...routine, ...milestones]) {
    if (drop.length >= excess) break;
    if (frame.id !== undefined) drop.push(frame.id);
  }
  return drop;
}

function belongsToWorld(frame: ChronicleFrame, slot: number, seed: number): boolean {
  if (frame.slot !== undefined && frame.slot !== slot) return false;
  if (frame.seed !== undefined && seed > 0 && frame.seed !== seed) return false;
  return true;
}

export async function chronicleDeleteMany(ids: readonly number[]): Promise<void> {
  if (!ids.length) return;
  const db = await openChronicleDb();
  const tx = db.transaction(STORE_NAME, "readwrite");
  const store = tx.objectStore(STORE_NAME);
  for (const id of ids) store.delete(id);
  await idbDone(tx);
}

export async function chronicleAdd(
  jpeg: string,
  label: string,
  meta?: { slot?: number; seed?: number; day?: number; kind?: string },
): Promise<ChronicleFrame> {
  const entry: ChronicleFrame = {
    at: Date.now(),
    label: sanitizePostcardText(label, 80) || "Island moment",
    jpeg,
    slot: meta?.slot,
    seed: meta?.seed,
    day: meta?.day,
    kind: meta?.kind,
  };
  const db = await openChronicleDb();
  const tx = db.transaction(STORE_NAME, "readwrite");
  const store = tx.objectStore(STORE_NAME);
  entry.id = await idbRequest(store.add(entry) as IDBRequest<number>);
  const all = await idbRequest(store.getAll() as IDBRequest<ChronicleFrame[]>);
  const scoped = meta?.slot !== undefined
    ? all.filter((f) => f.slot === undefined || f.slot === meta.slot)
    : all;
  for (const dropId of pickEvictions(scoped, CHRONICLE_CAP)) store.delete(dropId);
  await idbDone(tx);
  return entry;
}

export async function chronicleList(slot?: number, seed?: number): Promise<ChronicleFrame[]> {
  const db = await openChronicleDb();
  const tx = db.transaction(STORE_NAME, "readonly");
  const all = await idbRequest(tx.objectStore(STORE_NAME).getAll() as IDBRequest<ChronicleFrame[]>);
  const filtered = slot !== undefined ? all.filter((f) => belongsToWorld(f, slot, seed ?? 0)) : all;
  return filtered.sort((a, b) => a.at - b.at);
}

export async function chronicleClearSlot(slot: number): Promise<void> {
  try {
    const db = await openChronicleDb();
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const all = await idbRequest(store.getAll() as IDBRequest<ChronicleFrame[]>);
    for (const frame of all) {
      if (frame.slot === slot && frame.id !== undefined) store.delete(frame.id);
    }
    await idbDone(tx);
  } catch {
    void 0;
  }
}

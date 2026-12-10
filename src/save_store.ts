import { idbDone, idbRequest, openDbPool } from "./idb.ts";
import { type SlotInfo, SLOTS } from "./sim/protocol.ts";
import { FILE_FORMAT, migrateSave } from "./sim/save.ts";
import { type SaveData, Sim, TICKS_PER_DAY } from "./sim/sim.ts";

const DB_NAME = "agent-inception";
const DB_VERSION = 2;
const MAX_UNPACKED_FILE_BYTES = 64 << 20;
const GZIP_MAGIC_0 = 0x1f;
const GZIP_MAGIC_1 = 0x8b;

const slotKey = (slotIndex: number) => `slot${slotIndex}`;

const openSaveDb = openDbPool(DB_NAME, DB_VERSION, (db, tx, oldVersion) => {
  if (oldVersion < 1) db.createObjectStore("saves");
  if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
  const saves = tx.objectStore("saves");
  const legacyWorld = saves.get("world");
  legacyWorld.onsuccess = () => {
    if (!legacyWorld.result) return;
    saves.put(legacyWorld.result, slotKey(0));
    saves.delete("world");
  };
});

export function slotSummary(slotIndex: number, data: SaveData): SlotInfo {
  return {
    slot: slotIndex,
    name: data.name,
    seed: data.seed,
    day: Math.floor((data.tick + data.dayOffset) / TICKS_PER_DAY) + 1,
    savedAt: data.savedAt,
    villagers: data.agents.map((a) => a.name),
  };
}

export async function readSlot(slotIndex: number): Promise<Record<string, unknown> | undefined> {
  try {
    const db = await openSaveDb();
    return await idbRequest(db.transaction("saves").objectStore("saves").get(slotKey(slotIndex)));
  } catch {
    return undefined;
  }
}

export async function findFreeSlot(): Promise<number | null> {
  const db = await openSaveDb();
  const keys = await idbRequest(db.transaction("saves").objectStore("saves").getAllKeys());
  for (let n = 0; n < SLOTS; n++) if (!keys.includes(slotKey(n))) return n;
  return null;
}

export async function writeSlot(slotIndex: number, data: SaveData): Promise<void> {
  const db = await openSaveDb();
  const tx = db.transaction(["saves", "meta"], "readwrite");
  tx.objectStore("saves").put(data, slotKey(slotIndex));
  tx.objectStore("meta").put(slotSummary(slotIndex, data), slotKey(slotIndex));
  await idbDone(tx);
}

export async function deleteSlot(slotIndex: number): Promise<void> {
  const db = await openSaveDb();
  const tx = db.transaction(["saves", "meta"], "readwrite");
  tx.objectStore("saves").delete(slotKey(slotIndex));
  tx.objectStore("meta").delete(slotKey(slotIndex));
  await idbDone(tx);
}

export async function listSlots(): Promise<SlotInfo[]> {
  const db = await openSaveDb();
  const tx = db.transaction(["saves", "meta"]);
  const keys = await idbRequest(tx.objectStore("saves").getAllKeys());
  const out: SlotInfo[] = [];
  for (let n = 0; n < SLOTS; n++) {
    if (!keys.includes(slotKey(n))) {
      out.push({ slot: n, empty: true });
      continue;
    }
    let meta = await idbRequest(
      db.transaction("meta").objectStore("meta").get(slotKey(n)),
    ) as SlotInfo | undefined;
    if (!meta) {
      const raw = await readSlot(n);
      meta = {
        slot: n,
        name: typeof raw?.name === "string" ? raw.name : "an older world",
        seed: Number(raw?.seed ?? 0),
        day: 0,
        savedAt: Number(raw?.savedAt ?? 0),
        villagers: [],
      };
    }
    out.push(meta);
  }
  return out;
}

export async function packWorldExport(
  raw: SaveData | Record<string, unknown>,
): Promise<{ name: string; bytes: Uint8Array<ArrayBuffer> }> {
  const fields = raw as Record<string, unknown>;
  const text = JSON.stringify({ format: FILE_FORMAT, ...fields });
  const bytes = await pipeBytes(new TextEncoder().encode(text), new CompressionStream("gzip"));
  const name = String(fields.name ?? "world").replace(/[^\w -]+/g, "").trim() || "world";
  const day = Math.floor((Number(fields.tick) + Number(fields.dayOffset)) / TICKS_PER_DAY) + 1;
  return { name: `${name} day ${day}.world.gz`, bytes };
}

export async function unpackWorldImport(
  buffer: ArrayBuffer,
): Promise<{ data?: SaveData; error?: string }> {
  let bytes = new Uint8Array(buffer);
  if (bytes.length > MAX_UNPACKED_FILE_BYTES) return { error: "That file is too big." };
  if (bytes[0] === GZIP_MAGIC_0 && bytes[1] === GZIP_MAGIC_1) {
    try {
      bytes = await pipeBytes(bytes, new DecompressionStream("gzip"), MAX_UNPACKED_FILE_BYTES);
    } catch (e) {
      const tooBig = e instanceof Error && /too big/.test(e.message);
      return {
        error: tooBig ? e.message : "That file isn't a world (it couldn't be unpacked).",
      };
    }
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return { error: "That file isn't a world (not JSON)." };
  }
  if ((parsed as Record<string, unknown>)?.format !== FILE_FORMAT) {
    return { error: "That file isn't an agent-inception world." };
  }
  const { format: _ignoredFormat, ...save } = parsed as Record<string, unknown>;
  const data = migrateSave(save);
  Sim.load(structuredClone(data));
  return { data: { ...data, savedAt: Date.now() } };
}

async function pipeBytes(
  bytes: Uint8Array,
  stream: CompressionStream | DecompressionStream,
  limit = Infinity,
): Promise<Uint8Array<ArrayBuffer>> {
  const reader = new Blob([bytes as BlobPart]).stream().pipeThrough(stream).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new Error("That file is too big unpacked.");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

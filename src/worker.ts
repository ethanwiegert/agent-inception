/// <reference lib="webworker" />
import {
  deleteSlot,
  findFreeSlot,
  listSlots,
  packWorldExport,
  readSlot,
  unpackWorldImport,
  writeSlot,
} from "./save_store.ts";
import {
  AGENT_STRIDE,
  type AgentProfile,
  ANIMAL_READY,
  ANIMAL_STRIDE,
  ANIMAL_YOUNG,
  BODY_STRIDE,
  type CatalogDelta,
  CROP_STRIDE,
  FIRE_KINDS,
  FIRE_STRIDE,
  type FromWorker,
  SCHOOL_STRIDE,
  type SlotOp,
  SLOTS,
  type SlotsReply,
  type ToWorker,
} from "./sim/protocol.ts";
import { expressionIndex } from "./sim/floatsee.ts";
import { migrateSave, SaveError } from "./sim/save.ts";
import { Sim, TICK_HZ, TICKS_PER_DAY } from "./sim/sim.ts";
import { callTool } from "./sim/tools.ts";

const scope = self as unknown as DedicatedWorkerGlobalScope;
const DEFAULT_SEED = 1337;
const MAX_CATCH_UP_TICKS = TICKS_PER_DAY * 3;
const MAX_STEPS_PER_INTERVAL = 4000;
const AUTO_SAVE_INTERVAL_MS = 5000;

let sim: Sim | null = null;
let slot = 0;
let readOnly = false;
let savedAt = 0;
let speed = 1;
let lastStep = performance.now();
let budget = 0;
let lastSave = 0;
let stateDirty = false;
let saveDirty = false;
let sentAgentsVersion = -1;
let sentCropsVersion = -1;
let sentCropsCatalog = -1;
let sentPropsVersion = -1;
let sentObjectsVersion = -1;
let sentPosesVersion = -1;
let sentCatalogVersion = -1;
let sentStatusVersion = -1;
let sentEntries = 0;
let sentFireVersion = -1;
let sentVillage = -1;
let sentBoard = -1;

const post = (msg: FromWorker, transfer: Transferable[] = []) => scope.postMessage(msg, transfer);

let ready: Promise<void> = Promise.resolve();

scope.onmessage = (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  if (msg.type === "init") ready = handle(msg);
  else ready = ready.then(() => handle(msg));
};

async function handle(msg: ToWorker) {
  switch (msg.type) {
    case "init": {
      const { notice } = await openWorldSlot(msg.slot, msg.seed, msg.size);
      const s = sim!;
      s.village.life = false;
      const awayTicks = s.tick
        ? Math.min(MAX_CATCH_UP_TICKS, ((Date.now() - savedAt) / 1000) * TICK_HZ)
        : 0;
      const caughtUp = Math.floor(awayTicks);
      s.tick += caughtUp;
      startWorld(caughtUp, notice);
      if (!readOnly) await persist();
      break;
    }
    case "slots":
      post(await handleSlotOp(msg.req, msg));
      break;
    case "call":
      if (!sim) break;
      callTool(sim, msg.session, msg.tool, msg.args, msg.callId);
      stateDirty = true;
      saveDirty = true;
      if (sim.results.length) post({ type: "results", results: sim.results.splice(0) });
      break;
    case "speed":
      speed = Math.max(0, Math.min(120, msg.speed));
      stateDirty = true;
      break;
    case "setTime":
      sim?.setTimeOfDay(msg.timeOfDay);
      stateDirty = true;
      saveDirty = true;
      break;
    case "villageLife":
      sim?.village.setLife(false);
      stateDirty = true;
      saveDirty = true;
      break;
    case "weather":
      sim?.setWeather(msg.clouds, msg.preset ?? null);
      stateDirty = true;
      saveDirty = true;
      break;
    case "wish":
      if (!sim) break;
      try {
        sim.board.pin(msg.text, msg.for);
      } catch (e) {
        const text = `couldn't pin the Wish: ${e instanceof Error ? e.message : e}`;
        sim.events.push({ type: "board", agent: 0, wish: 0, text });
      }
      stateDirty = true;
      saveDirty = true;
      break;
    case "chat":
      if (!sim) break;
      try {
        sim.board.chat(msg.text, msg.for);
      } catch (e) {
        const text = `couldn't send message: ${e instanceof Error ? e.message : e}`;
        sim.events.push({ type: "board", agent: 0, wish: 0, text });
      }
      stateDirty = true;
      break;
    case "forgetSessions":
      sim?.forgetSessions();
      stateDirty = true;
      saveDirty = true;
      break;
    case "unpin":
      sim?.board.unpin(msg.id);
      stateDirty = true;
      saveDirty = true;
      break;
    case "hideReply":
      sim?.board.hideReply(msg.wish, msg.index, msg.hidden);
      stateDirty = true;
      saveDirty = true;
      break;
    case "save":
      await persist();
      break;
  }
}

function startWorld(caughtUp: number, notice?: string) {
  const s = sim!;
  s.pendingEdits = [];
  sentAgentsVersion = sentCropsVersion = sentCropsCatalog = -1;
  sentPropsVersion = s.props.version;
  sentObjectsVersion = s.objects.version;
  sentPosesVersion = -1;
  sentFireVersion = -1;
  sentVillage = -1;
  sentBoard = -1;
  sentCatalogVersion = s.catalog.version;
  sentStatusVersion = s.catalog.statusVersion;
  sentEntries = s.catalog.entries.length;
  stateDirty = true;
  saveDirty = false;
  const world = s.world.data();
  const generated = s.props.packGenerated();
  post({
    type: "ready",
    seed: s.seed,
    slot,
    name: s.name,
    notice,
    world,
    caughtUp,
    props: { generated, diff: s.props.diff() },
    objects: structuredClone(s.objects.list),
    catalog: s.catalog.save(),
  }, [world.blocks.buffer, world.top.buffer, world.waterTop.buffer, generated.buffer]);
  lastStep = performance.now();
  budget = 0;
}

setInterval(() => {
  const now = performance.now();
  budget += ((now - lastStep) / 1000) * TICK_HZ * speed;
  lastStep = now;
  if (!sim) return;
  const steps = Math.min(Math.floor(budget), MAX_STEPS_PER_INTERVAL);
  budget -= steps;
  if (budget > MAX_STEPS_PER_INTERVAL) budget = 0;
  for (let i = 0; i < steps; i++) sim.step();
  if (steps > 0) {
    stateDirty = true;
    saveDirty = true;
  }
  if (stateDirty || sim.pendingEdits.length || sim.events.length || sim.results.length) {
    stateDirty = false;
    sendTick();
  }
  if (saveDirty && now - lastSave > AUTO_SAVE_INTERVAL_MS) {
    lastSave = now;
    void persist();
  }
}, 1000 / TICK_HZ);

function sendTick() {
  const s = sim!;
  const agents = new Float32Array(s.agents.length * AGENT_STRIDE);
  for (let i = 0; i < s.agents.length; i++) {
    const a = s.agents[i];
    const base = i * AGENT_STRIDE;
    agents[base] = a.id;
    agents[base + 1] = a.x;
    agents[base + 2] = a.y;
    agents[base + 3] = a.z;
    agents[base + 4] = a.yaw;
    agents[base + 5] = a.anim;
    agents[base + 6] = a.stride;
    agents[base + 7] = a.color;
    agents[base + 8] = s.carried(a) ? 1 : 0;
    agents[base + 9] = Math.max(0, (a.downUntil ?? 0) - s.tick);
    agents[base + 10] = expressionIndex(s.effectiveExpression(a));
  }

  const animals = new Float32Array(s.animals.length * ANIMAL_STRIDE);
  for (let i = 0; i < s.animals.length; i++) {
    const a = s.animals[i];
    const base = i * ANIMAL_STRIDE;
    animals[base] = a.id;
    animals[base + 1] = a.species;
    animals[base + 2] = a.x;
    animals[base + 3] = a.y;
    animals[base + 4] = a.z;
    animals[base + 5] = a.yaw;
    animals[base + 6] = a.anim;
    animals[base + 7] = a.stride;
    animals[base + 8] = (s.tick >= a.readyAt && !a.young ? ANIMAL_READY : 0) |
      (a.young ? ANIMAL_YOUNG : 0);
  }

  const schools = new Float32Array(s.schools.length * SCHOOL_STRIDE);
  for (let i = 0; i < s.schools.length; i++) {
    const f = s.schools[i];
    const base = i * SCHOOL_STRIDE;
    schools[base] = f.id;
    schools[base + 1] = f.species;
    schools[base + 2] = f.x;
    schools[base + 3] = f.z;
    schools[base + 4] = f.count;
  }

  let crops: Float32Array<ArrayBuffer> | undefined;
  if (s.cropsVersion !== sentCropsVersion || s.catalog.version !== sentCropsCatalog) {
    sentCropsVersion = s.cropsVersion;
    sentCropsCatalog = s.catalog.version;
    crops = new Float32Array(s.crops.size * CROP_STRIDE);
    let offset = 0;
    for (const [key, crop] of s.crops) {
      const x = key % s.world.sizeX;
      const z = Math.floor(key / s.world.sizeX);
      const [stalk, ripe] = s.cropColors(crop.design);
      const stored = s.catalog.get(crop.design);
      const look = (stored && s.catalog.current(stored))?.id ?? crop.design;
      crops[offset] = x;
      crops[offset + 1] = s.world.heightAt(x, z) + 1;
      crops[offset + 2] = z;
      crops[offset + 3] = crop.planted - s.tick;
      crops[offset + 4] = stalk;
      crops[offset + 5] = ripe;
      crops[offset + 6] = crop.grow;
      crops[offset + 7] = look;
      offset += CROP_STRIDE;
    }
  }

  let profiles: AgentProfile[] | undefined;
  if (s.agentsVersion !== sentAgentsVersion) {
    sentAgentsVersion = s.agentsVersion;
    profiles = s.agents.map((a) => ({
      name: a.name,
      body: a.body,
      floatsee: structuredClone(a.floatsee),
    }));
  }

  let catalog: CatalogDelta | undefined;
  if (s.catalog.version !== sentCatalogVersion) {
    const c = s.catalog;
    sentCatalogVersion = c.version;
    catalog = { entries: c.entries.slice(sentEntries), proposals: c.proposals.slice(-50) };
    sentEntries = c.entries.length;
    if (c.statusVersion !== sentStatusVersion) {
      sentStatusVersion = c.statusVersion;
      catalog.status = c.statuses();
    }
  }

  let bodies: Float32Array<ArrayBuffer> | undefined;
  if (s.posesVersion !== sentPosesVersion || s.objects.version !== sentObjectsVersion) {
    sentPosesVersion = s.posesVersion;
    let count = 0;
    for (const o of s.objects.list) count += 1 + (o.pieces?.length ?? 0);
    bodies = new Float32Array(count * BODY_STRIDE);
    let offset = 0;
    for (const o of s.objects.list) {
      writeBodySlot(bodies, offset, o.id * 16, o.pos, o.rot);
      offset += BODY_STRIDE;
      if (o.pieces) {
        for (let k = 0; k < o.pieces.length; k++) {
          const piece = o.pieces[k];
          writeBodySlot(bodies, offset, o.id * 16 + k + 1, piece.pos, piece.rot);
          offset += BODY_STRIDE;
        }
      }
    }
  }

  let fires: Float32Array<ArrayBuffer> | undefined;
  if (s.wildfire.version !== sentFireVersion) {
    sentFireVersion = s.wildfire.version;
    const fire = s.wildfire;
    fires = new Float32Array(fire.burning.size * FIRE_STRIDE);
    let offset = 0;
    for (const b of fire.burning.values()) {
      const box = fire.box(b);
      fires[offset] = box[0];
      fires[offset + 1] = box[1];
      fires[offset + 2] = box[2];
      fires[offset + 3] = box[3];
      fires[offset + 4] = box[4];
      fires[offset + 5] = box[5];
      fires[offset + 6] = FIRE_KINDS.indexOf(b.kind);
      fires[offset + 7] = b.ref % 997;
      offset += FIRE_STRIDE;
    }
  }

  const villageKey = s.village.version * 1e6 + Math.floor(s.tick / TICK_HZ);
  const village = villageKey !== sentVillage
    ? (sentVillage = villageKey, s.village.status())
    : undefined;

  const weather = s.weather();
  const edits = Int32Array.from(s.pendingEdits);
  s.pendingEdits = [];
  const transfer: Transferable[] = [agents.buffer, animals.buffer, schools.buffer, edits.buffer];
  if (crops) transfer.push(crops.buffer);
  if (bodies) transfer.push(bodies.buffer);
  if (fires) transfer.push(fires.buffer);

  post({
    type: "tick",
    tick: s.tick,
    day: s.day(),
    timeOfDay: s.timeOfDay(),
    speed,
    clouds: s.clouds(),
    weather2: [weather.rain, weather.wetness, weather.windAngle, weather.windSpeed, weather.mist],
    heldClouds: s.spectatorClouds,
    board: s.board.version !== sentBoard
      ? (sentBoard = s.board.version, structuredClone(s.board.wishes))
      : undefined,
    props: s.props.version !== sentPropsVersion
      ? (sentPropsVersion = s.props.version, s.props.diff())
      : undefined,
    objects: s.objects.version !== sentObjectsVersion
      ? (sentObjectsVersion = s.objects.version, structuredClone(s.objects.list))
      : undefined,
    agents,
    animals,
    schools,
    profiles,
    catalog,
    village,
    edits,
    crops,
    bodies,
    fires,
    events: s.events.splice(0),
    results: s.results.splice(0),
  }, transfer);
}

function writeBodySlot(
  out: Float32Array,
  offset: number,
  bodyId: number,
  pos: readonly [number, number, number],
  rot: readonly [number, number, number, number],
) {
  out[offset] = bodyId;
  out[offset + 1] = pos[0];
  out[offset + 2] = pos[1];
  out[offset + 3] = pos[2];
  out[offset + 4] = rot[0];
  out[offset + 5] = rot[1];
  out[offset + 6] = rot[2];
  out[offset + 7] = rot[3];
}

async function openWorldSlot(
  want: number,
  seed?: number,
  size?: number,
): Promise<{ notice?: string }> {
  slot = Number.isInteger(want) && want >= 0 && want < SLOTS ? want : 0;
  readOnly = false;
  savedAt = Date.now();
  const raw = await readSlot(slot);
  if (seed !== undefined && raw && raw.seed !== seed) {
    const free = await findFreeSlot();
    if (free === null) {
      const loaded = loadSavedWorld(raw);
      return {
        notice: `All ${SLOTS} world slots are full, so seed ${seed} didn't start a new world. ` +
          "Delete one under worlds, then try again." + (loaded.notice ? " " + loaded.notice : ""),
      };
    }
    slot = free;
    sim = new Sim(seed, size === 256 ? { sizeX: 256, sizeZ: 256 } : {});
    return {};
  }
  if (!raw) {
    sim = new Sim(seed ?? DEFAULT_SEED, size === 256 ? { sizeX: 256, sizeZ: 256 } : {});
    return {};
  }
  return loadSavedWorld(raw);
}

function loadSavedWorld(raw: Record<string, unknown>): { notice?: string } {
  try {
    const data = migrateSave(raw);
    sim = Sim.load(data);
    savedAt = data.savedAt;
    return {};
  } catch (e) {
    sim = new Sim(Number.isSafeInteger(raw.seed) ? raw.seed as number : DEFAULT_SEED);
    if (e instanceof SaveError && e.kind === "older") {
      return {
        notice: "This world was saved before saves were kept, so its island starts afresh.",
      };
    }
    readOnly = true;
    const why = e instanceof SaveError ? e.message : `It couldn't be loaded (${e}).`;
    return { notice: `World slot ${slot + 1} wasn't opened: ${why} This island won't be saved.` };
  }
}

async function persist() {
  if (!sim || readOnly) return;
  saveDirty = false;
  await writeSlot(slot, sim.save(Date.now()));
}

async function handleSlotOp(req: number, op: SlotOp): Promise<SlotsReply> {
  const reply = async (extra: Partial<SlotsReply> = {}): Promise<SlotsReply> => ({
    type: "slots",
    req,
    slots: await listSlots(),
    ...extra,
  });
  try {
    switch (op.op) {
      case "list":
        return await reply();
      case "save":
        await persist();
        return await reply();
      case "delete":
        if (op.slot === slot) return await reply({ error: "That's the world you're watching." });
        await deleteSlot(op.slot);
        return await reply();
      case "export": {
        if (op.slot === slot) await persist();
        const raw = op.slot === slot && sim ? sim.save(Date.now()) : await readSlot(op.slot);
        if (!raw) return await reply({ error: "That slot is empty." });
        return await reply({ file: await packWorldExport(raw) });
      }
      case "import": {
        const free = await findFreeSlot();
        if (free === null) {
          return await reply({ error: `All ${SLOTS} slots are full. Delete one first.` });
        }
        const unpacked = await unpackWorldImport(op.data);
        if (unpacked.error || !unpacked.data) return await reply({ error: unpacked.error });
        if (unpacked.data.village) unpacked.data.village.life = false;
        await writeSlot(free, unpacked.data);
        return await reply({ slot: free });
      }
    }
  } catch (e) {
    return await reply({ error: e instanceof Error ? e.message : String(e) });
  }
}

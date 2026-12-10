import {
  AGENT_STRIDE,
  type AgentProfile,
  ANIMAL_STRIDE,
  BODY_STRIDE,
  FIRE_STRIDE,
  type FromWorker,
  type SlotOp,
  type SlotsReply,
  type TickMessage,
  type ToWorker,
} from "./sim/protocol.ts";
import { BlockRegistry } from "./sim/blocks.ts";
import { designEmitsLight, glowingBlocks, LightField, lightSources } from "./sim/light.ts";
import { CatalogMirror } from "./sim/catalog_store.ts";
import type { DesignContent } from "./sim/catalog_types.ts";
import { Objects } from "./sim/objects.ts";
import { Props } from "./sim/props.ts";
import type { Wish } from "./sim/board.ts";
import type { SimEvent } from "./sim/sim_types.ts";
import type { VillageStatus } from "./sim/village.ts";
import {
  defaultFloatsee,
  type Expression,
  expressionFromIndex,
  type FloatseeAppearance,
} from "./sim/floatsee.ts";
import { World } from "./sim/world.ts";
import { WaterFlow } from "./sim/waterflow.ts";

export interface AgentView {
  id: number;
  name: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  anim: number;
  stride: number;
  color: number;
  body: number | null;
  floatsee: FloatseeAppearance;
  expression: Expression;
  carrying: boolean;
  down: number;
}

export interface BodyPose {
  pos: [number, number, number];
  rot: [number, number, number, number];
  frame: number;
}

export interface AnimalView {
  id: number;
  species: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  anim: number;
  stride: number;
  flags: number;
}

export interface ToolResult {
  text: string;
  isError: boolean;
}

interface FireLightPoint {
  key: string;
  x: number;
  y: number;
  z: number;
}

interface AgentLightPose {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  body: number | null;
}

type ReadyHandler = (world: World, caughtUp: number, notice?: string) => void;

export class SimClient {
  world: World | null = null;
  flow: WaterFlow | null = null;
  seed = 0;
  slot = 0;
  name = "";
  tick = 0;
  day = 1;
  timeOfDay = 0;
  hasClock = false;
  village: VillageStatus | null = null;
  speed = 1;
  clouds = 0.35;
  weather2: [number, number, number, number, number] = [0, 0, 0, 0.4, 0];
  heldClouds: number | null = null;
  board: Wish[] = [];
  boardVersion = 0;
  private registry = new BlockRegistry();
  props: Props | null = null;
  objects: Objects | null = null;
  catalog = new CatalogMirror();
  crops: Float32Array<ArrayBuffer> = new Float32Array(0);
  cropsVersion = 0;
  cropsTick = 0;
  profiles: AgentProfile[] = [];
  fires: Float32Array<ArrayBuffer> = new Float32Array(0);
  firesVersion = 0;
  light: LightField | null = null;
  private glowing = new Set<number>();
  private lightStale = false;
  private agentsHaveEmissiveBody = false;
  private readyHandler: ReadyHandler | null = null;
  private pendingReady: Parameters<ReadyHandler> | null = null;

  set onReady(handler: ReadyHandler) {
    this.readyHandler = handler;
    const pending = this.pendingReady;
    this.pendingReady = null;
    if (pending) handler(...pending);
  }

  get blocks(): BlockRegistry {
    return this.registry.sync(this.catalog);
  }
  onEvent: (event: SimEvent) => void = () => {};

  private worker: Worker;
  private prev: Float32Array<ArrayBuffer> = new Float32Array(0);
  private curr: Float32Array<ArrayBuffer> = new Float32Array(0);
  private prevAnimals: Float32Array<ArrayBuffer> = new Float32Array(0);
  private currAnimals: Float32Array<ArrayBuffer> = new Float32Array(0);
  private animalViews: AnimalView[] = [];
  private agentViews: AgentView[] = [];
  schools: Float32Array<ArrayBuffer> = new Float32Array(0);
  private currAt = 0;
  private prevBodies: Float32Array<ArrayBuffer> = new Float32Array(0);
  private currBodies: Float32Array<ArrayBuffer> = new Float32Array(0);
  private bodiesAt = 0;
  private prevIndex = new Map<number, number>();
  private bodyViews = new Map<number, BodyPose>();
  private lightPoseIndex = new Map<number, number>();
  private lightFiresScratch: FireLightPoint[] = [];
  private lightAgentsScratch: AgentLightPose[] = [];
  private frame = 0;
  private interval = 50;
  private pending = new Map<number, (r: ToolResult) => void>();
  private nextCall = 1;
  private slotReplies = new Map<number, (r: SlotsReply) => void>();
  private nextReq = 1;

  constructor(seed: number | undefined, slot: number, size?: number) {
    this.worker = new Worker(new URL("worker.js", import.meta.url), { type: "module" });
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.receive(e.data);
    this.send({ type: "init", seed, slot, size });
  }

  slots(op: SlotOp): Promise<SlotsReply> {
    const req = this.nextReq++;
    this.send({ type: "slots", req, ...op } as ToWorker);
    return new Promise((resolve) => this.slotReplies.set(req, resolve));
  }

  send(msg: ToWorker) {
    this.worker.postMessage(msg);
  }

  call(session: string, tool: string, args: Record<string, unknown>): Promise<ToolResult> {
    const callId = this.nextCall++;
    this.send({ type: "call", callId, session, tool, args });
    return new Promise((resolve) => this.pending.set(callId, resolve));
  }

  agents(now: number): AgentView[] {
    const t = Math.min(1, Math.max(0, (now - this.currAt) / this.interval));
    const c = this.curr, n = c.length / AGENT_STRIDE;
    const views = this.agentViews;
    views.length = n;
    for (let j = 0; j < n; j++) {
      const i = j * AGENT_STRIDE;
      const p = this.prev.length > i && this.prev[i] === c[i] ? this.prev : c;
      const dyaw = Math.atan2(Math.sin(c[i + 4] - p[i + 4]), Math.cos(c[i + 4] - p[i + 4]));
      const v = views[j] ??= {
        id: 0,
        name: "",
        x: 0,
        y: 0,
        z: 0,
        yaw: 0,
        anim: 0,
        stride: 0,
        color: 0,
        body: null,
        floatsee: defaultFloatsee(j),
        expression: "happy",
        carrying: false,
        down: 0,
      };
      v.id = c[i];
      v.name = this.profiles[j]?.name ?? "?";
      v.body = this.profiles[j]?.body ?? null;
      v.floatsee = this.profiles[j]?.floatsee ?? defaultFloatsee(c[i + 7]);
      v.x = mix(p, c, i + 1, t);
      v.y = mix(p, c, i + 2, t);
      v.z = mix(p, c, i + 3, t);
      v.yaw = p[i + 4] + dyaw * t;
      v.anim = c[i + 5];
      v.stride = mix(p, c, i + 6, t);
      v.color = c[i + 7];
      v.carrying = c[i + 8] > 0;
      v.down = mix(p, c, i + 9, t);
      v.expression = expressionFromIndex(c[i + 10]);
    }
    return views;
  }

  bodies(now: number): Map<number, BodyPose> {
    const t = Math.min(1, Math.max(0, (now - this.bodiesAt) / this.interval));
    const c = this.currBodies, p = this.prevBodies, out = this.bodyViews;
    const prevAt = this.prevIndex;
    prevAt.clear();
    for (let i = 0; i < p.length; i += BODY_STRIDE) prevAt.set(p[i], i);
    const frame = ++this.frame;
    for (let i = 0; i < c.length; i += BODY_STRIDE) {
      const id = c[i], j = prevAt.get(id) ?? i, src = prevAt.has(id) ? p : c;
      let v = out.get(id);
      if (!v) out.set(id, v = { pos: [0, 0, 0], rot: [0, 0, 0, 1], frame });
      v.frame = frame;
      for (let k = 0; k < 3; k++) v.pos[k] = src[j + 1 + k] + (c[i + 1 + k] - src[j + 1 + k]) * t;
      let dot = 0;
      for (let k = 0; k < 4; k++) dot += src[j + 4 + k] * c[i + 4 + k];
      const sgn = dot < 0 ? -1 : 1;
      let lenSq = 0;
      for (let k = 0; k < 4; k++) {
        v.rot[k] = src[j + 4 + k] * sgn + (c[i + 4 + k] - src[j + 4 + k] * sgn) * t;
        lenSq += v.rot[k] * v.rot[k];
      }
      const len = Math.sqrt(lenSq) || 1;
      for (let k = 0; k < 4; k++) v.rot[k] /= len;
    }
    for (const [id, v] of out) if (v.frame !== frame) out.delete(id);
    return out;
  }

  animals(now: number): AnimalView[] {
    const t = Math.min(1, Math.max(0, (now - this.currAt) / this.interval));
    const c = this.currAnimals, n = c.length / ANIMAL_STRIDE;
    const views = this.animalViews;
    views.length = n;
    for (let j = 0; j < n; j++) {
      const i = j * ANIMAL_STRIDE;
      const p = this.prevAnimals.length > i && this.prevAnimals[i] === c[i] ? this.prevAnimals : c;
      const dyaw = Math.atan2(Math.sin(c[i + 5] - p[i + 5]), Math.cos(c[i + 5] - p[i + 5]));
      const v = views[j] ??= {
        id: 0,
        species: 0,
        x: 0,
        y: 0,
        z: 0,
        yaw: 0,
        anim: 0,
        stride: 0,
        flags: 0,
      };
      v.id = c[i];
      v.species = c[i + 1];
      v.x = mix(p, c, i + 2, t);
      v.y = mix(p, c, i + 3, t);
      v.z = mix(p, c, i + 4, t);
      v.yaw = p[i + 5] + dyaw * t;
      v.anim = c[i + 6];
      v.stride = mix(p, c, i + 7, t);
      v.flags = c[i + 8];
    }
    return views;
  }

  private receive(msg: FromWorker) {
    if (msg.type === "slots") {
      this.slotReplies.get(msg.req)?.(msg);
      this.slotReplies.delete(msg.req);
      return;
    }
    if (msg.type === "ready") {
      this.seed = msg.seed;
      this.slot = msg.slot;
      this.name = msg.name;
      this.tick = 0;
      this.hasClock = false;
      this.catalog = CatalogMirror.fromSave(msg.catalog);
      const world = World.fromData(msg.world);
      this.props = new Props(world, msg.props.generated, this.catalog);
      this.props.applyDiff(msg.props.diff);
      this.objects = new Objects(world, this.catalog);
      this.objects.reset(msg.objects);
      this.world = world;
      this.flow = new WaterFlow(world);
      this.light = new LightField(world);
      this.glowing = glowingBlocks(world, this.blocks);
      this.fires = new Float32Array(0);
      this.firesVersion++;
      this.profiles = [];
      this.agentsHaveEmissiveBody = false;
      this.lightStale = true;
      this.prev = this.curr = new Float32Array(0);
      this.prevAnimals = this.currAnimals = new Float32Array(0);
      this.prevBodies = this.currBodies = new Float32Array(0);
      this.crops = new Float32Array(0);
      this.cropsVersion++;
      if (this.readyHandler) this.readyHandler(world, msg.caughtUp, msg.notice);
      else this.pendingReady = [world, msg.caughtUp, msg.notice];
      return;
    }
    if (msg.type === "results") return this.resolve(msg.results);
    this.tickMessage(msg);
  }

  private resolve(results: { callId: number; text: string; isError: boolean }[]) {
    for (const r of results) {
      this.pending.get(r.callId)?.({ text: r.text, isError: r.isError });
      this.pending.delete(r.callId);
    }
  }

  private refreshEmissiveBodies() {
    this.agentsHaveEmissiveBody = false;
    const farmer = this.catalog.byName("farmer");
    const fallback = farmer && this.catalog.current(farmer);
    const fallbackEmits = fallback?.kind === "design" &&
      designEmitsLight(this.catalog, fallback.content as DesignContent);
    for (const profile of this.profiles) {
      if (profile.body === null) {
        if (fallbackEmits) {
          this.agentsHaveEmissiveBody = true;
          return;
        }
        continue;
      }
      const chosen = this.catalog.get(profile.body);
      const current = chosen && this.catalog.current(chosen);
      const isBodyDesign = current?.kind === "design" &&
        (current.content as DesignContent).parts.some((p) => p.role === "body");
      if (isBodyDesign) {
        if (designEmitsLight(this.catalog, current.content as DesignContent)) {
          this.agentsHaveEmissiveBody = true;
          return;
        }
      } else if (fallbackEmits) {
        this.agentsHaveEmissiveBody = true;
        return;
      }
    }
  }

  private tickMessage(msg: TickMessage) {
    const now = performance.now();
    if (this.currAt) this.interval = Math.min(200, Math.max(16, now - this.currAt));
    this.prev = this.curr;
    this.curr = msg.agents;
    this.prevAnimals = this.currAnimals;
    this.currAnimals = msg.animals;
    this.schools = msg.schools;
    this.currAt = now;
    this.tick = msg.tick;
    this.day = msg.day;
    this.timeOfDay = msg.timeOfDay;
    this.hasClock = true;
    this.speed = msg.speed;
    this.clouds = msg.clouds;
    if (msg.weather2) this.weather2 = msg.weather2;
    this.heldClouds = msg.heldClouds;
    if (msg.board) {
      this.board = msg.board;
      this.boardVersion++;
    }
    if (msg.profiles) this.profiles = msg.profiles;
    if (msg.village) this.village = msg.village;
    if (msg.catalog) {
      const d = msg.catalog;
      this.catalog.mirror(d.entries, d.status ?? [], d.proposals);
    }
    if (msg.profiles || msg.catalog) this.refreshEmissiveBodies();
    if (msg.props && this.props) this.props.reset(msg.props);
    if (msg.crops) {
      this.crops = msg.crops;
      this.cropsTick = msg.tick;
      this.cropsVersion++;
    }
    if (this.world) this.applyEdits(this.world, msg.edits);
    if (msg.objects && this.objects) this.objects.reset(msg.objects);
    if (msg.fires) {
      this.fires = msg.fires;
      this.firesVersion++;
    }
    if (
      msg.objects || msg.bodies || msg.fires || msg.catalog || msg.profiles ||
      msg.edits.length > 0 || (this.agentsHaveEmissiveBody && msg.agents.length > 0)
    ) {
      this.lightStale = true;
    }
    if (msg.bodies) {
      this.prevBodies = this.currBodies.length ? this.currBodies : msg.bodies;
      this.currBodies = msg.bodies;
      this.bodiesAt = now;
    } else if (this.currBodies !== this.prevBodies) {
      this.prevBodies = this.currBodies;
    }
    for (const event of msg.events) this.onEvent(event);
    this.resolve(msg.results);
  }

  private applyEdits(world: World, edits: Int32Array) {
    const blocks = this.blocks;
    for (let i = 0; i < edits.length; i += 4) {
      const x = edits[i], y = edits[i + 1], z = edits[i + 2], b = edits[i + 3];
      world.set(x, y, z, b);
      const index = world.index(x, y, z);
      if (blocks.get(b)?.glows) this.glowing.add(index);
      else this.glowing.delete(index);
      this.light?.blockChanged(x, y, z);
    }
  }

  updateLight(): boolean {
    if (!this.lightStale || !this.light || !this.world || !this.objects) return false;
    this.lightStale = false;
    const poses = this.lightPoseIndex;
    poses.clear();
    const c = this.currBodies;
    for (let i = 0; i < c.length; i += BODY_STRIDE) poses.set(c[i], i);

    const fires = this.lightFiresScratch;
    fires.length = 0;
    const fireData = this.fires;
    for (let i = 0; i < fireData.length; i += FIRE_STRIDE) {
      fires.push({
        key: `${fireData[i + 6]}:${fireData[i]}:${fireData[i + 2]}:${fireData[i + 4]}:${
          fireData[i + 7]
        }`,
        x: (fireData[i] + fireData[i + 1]) / 2,
        y: fireData[i + 2] + (fireData[i + 3] - fireData[i + 2]) * 0.6,
        z: (fireData[i + 4] + fireData[i + 5]) / 2,
      });
    }

    const agents = this.lightAgentsScratch;
    agents.length = 0;
    if (this.agentsHaveEmissiveBody) {
      const a = this.curr;
      for (let j = 0; j < this.profiles.length; j++) {
        const base = j * AGENT_STRIDE;
        agents.push({
          id: a[base],
          x: a[base + 1],
          y: a[base + 2],
          z: a[base + 3],
          yaw: a[base + 4],
          body: this.profiles[j].body,
        });
      }
    }

    return this.light.update(lightSources({
      catalog: this.catalog,
      objects: this.objects.list,
      agents,
      pose: (o, piece) => {
        const at = poses.get(o.id * 16 + piece);
        if (at === undefined) return null;
        return {
          pos: [c[at + 1], c[at + 2], c[at + 3]],
          rot: [c[at + 4], c[at + 5], c[at + 6], c[at + 7]],
        };
      },
      world: this.world,
      blocks: this.blocks,
      glowing: this.glowing,
      fires,
    }));
  }
}

const mix = (p: Float32Array, c: Float32Array, i: number, t: number) => p[i] + (c[i] - p[i]) * t;

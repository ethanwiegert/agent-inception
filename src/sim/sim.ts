import {
  type Animal,
  AnimalMode,
  type Farmer,
  spawnAnimals,
  SPECIES,
  stepAnimals,
} from "./animals.ts";
import { BlockRegistry } from "./blocks.ts";
import { Board, type BoardSave } from "./board.ts";
import { Catalog, type CatalogSave, natureCatalog } from "./catalog.ts";
import type { DesignContent, Entry, MaterialContent, Vec3 } from "./catalog_types.ts";
import { Fire, type FireSave } from "./fire.ts";
import { type School, schoolFits, spawnSchools, stepSchools } from "./fish.ts";
import { defaultFloatsee, type Expression, sanitizeFloatsee } from "./floatsee.ts";
import { daylight, LightField, lightSources } from "./light.ts";
import { addMoment, type WorldMoment } from "./moments.ts";
import { Objects, type WorldObject } from "./objects.ts";
import { levelAt, standY, step as stepTo } from "./path.ts";
import { Physics } from "./physics.ts";
import { quatMul, yawQuat as yawQuatOf } from "./physics_math.ts";
import { type BodyState, foldPieces, type Mover } from "./physics_shapes.ts";
import { type PropDiff, Props } from "./props.ts";
import { generateProps } from "./props_gen.ts";
import { Rng } from "./rng.ts";
import { type RuleCtx, type RuleEvent, Rules, type RuleStat } from "./rules.ts";
import { SAVE_VERSION, worldName } from "./save.ts";
import { Signals } from "./signals.ts";
import {
  type Agent,
  Anim,
  type CallResult,
  type Crop,
  DOWN_TICKS,
  GRACE_TICKS,
  inventoryOf,
  type Job,
  KNOCK_MOMENTUM,
  KNOCK_SPEED,
  type SimEvent,
  type SimWorldOptions,
  STEADY_MASS,
} from "./sim_types.ts";
import { articleFor } from "./text.ts";
import { TICK_HZ, TICKS_PER_DAY } from "./time.ts";
import { VehicleCoupling } from "./vehicles.ts";
import { Village, type VillageSave } from "./village.ts";
import {
  applyWeatherPreset,
  cloudsAt,
  describeWeather,
  weatherAt,
  type WeatherOverride,
  type WeatherPreset,
  type WeatherState,
} from "./weather.ts";
import { Block, CARDINAL_OFFSETS, World } from "./world.ts";
import { generateWorld } from "./worldgen.ts";

export { gameHours, TICK_HZ, TICKS_PER_DAY } from "./time.ts";
export {
  type Agent,
  Anim,
  type CallResult,
  type Crop,
  DOWN_TICKS,
  GRACE_TICKS,
  inventoryOf,
  type Job,
  KNOCK_MOMENTUM,
  KNOCK_SPEED,
  type SimEvent,
  type SimWorldOptions,
  STEADY_MASS,
} from "./sim_types.ts";

const BEE_SPECIES_INDEX = SPECIES.findIndex((s) => s.name === "bee");
const BEE_POLLINATION_RANGE = 6;
const BEE_POLLINATION_BOOST = 1.2;
const RAIN_CROP_BOOST = 1.35;
const STARTER_KIT_ITEMS: readonly [string, number][] = [
  ["wheat seeds", 16],
  ["turnip seeds", 8],
  ["oak sapling", 1],
  ["birch sapling", 1],
  ["pine sapling", 1],
];

export interface SaveData {
  version: typeof SAVE_VERSION;
  seed: number;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  genVersion: number;
  name: string;
  tick: number;
  dayOffset: number;
  savedAt: number;
  edits: number[];
  crops: number[][];
  agents: Omit<Agent, "queue" | "anim" | "stride" | "notes" | "pace" | "sleeping">[];
  props?: PropDiff;
  objects?: WorldObject[];
  animals?: Animal[];
  schools?: School[];
  weatherOverride?: WeatherOverride | null;
  catalog?: CatalogSave;
  ruleStats?: [number, RuleStat][];
  fire?: FireSave;
  village?: VillageSave;
  board?: BoardSave;
  spectatorClouds?: number | null;
  sessions: [string, number][];
  moments: WorldMoment[];
}

export class Sim {
  tick = 0;
  dayOffset = Math.round(TICKS_PER_DAY * 0.3);
  readonly world: World;
  readonly props: Props;
  readonly objects: Objects;
  readonly physics: Physics;
  posesVersion = 0;
  animals: Animal[];
  moments: WorldMoment[] = [];
  schools: School[];
  catalog = Catalog.create();
  private readonly registry = new BlockRegistry();
  readonly rules: Rules = new Rules(this);
  readonly ticksPerDay = TICKS_PER_DAY;
  readonly agents: Agent[] = [];
  readonly sessions = new Map<string, Agent>();
  readonly released = new Set<string>();
  readonly crops = new Map<number, Crop>();
  readonly edits = new Map<number, number>();
  pendingEdits: number[] = [];
  events: SimEvent[] = [];
  results: CallResult[] = [];
  cropsVersion = 0;
  weatherOverride: WeatherOverride | null = null;
  agentsVersion = 0;
  readonly rng: Rng;
  private readonly extraAnimalRng: Rng;
  readonly light: LightField;
  readonly glowing = new Set<number>();
  readonly wildfire: Fire = new Fire(this);
  readonly signals: Signals = new Signals(this);
  readonly village: Village = new Village(this);
  readonly board: Board = new Board(this);
  spectatorClouds: number | null = null;
  spectatorPreset: WeatherPreset | null = null;
  name: string;

  readonly sizeX: number;
  readonly sizeY: number;
  readonly sizeZ: number;
  readonly genVersion: number;

  private readonly vehicles = new VehicleCoupling();

  get cargoLinks(): WeakMap<WorldObject, Set<WorldObject>> {
    return this.vehicles.cargoLinks;
  }
  private weatherCache: WeatherState | null = null;
  private weatherCacheTick = -1;
  private cropLooks: { version: number; byDesign: Map<number, [number, number]> } = {
    version: -1,
    byDesign: new Map(),
  };
  private foods: { version: number; bySpecies: string[][] } = { version: -1, bySpecies: [] };
  private readonly farmers: Farmer[] = [];
  private readonly movers: Mover[] = [];
  private lastAt = new Float64Array(0);
  private readonly centerScratch: Vec3 = [0, 0, 0];
  private readonly holdProbe: BodyState = {
    id: 0,
    design: 0,
    pos: [0, 0, 0],
    rot: [0, 0, 0, 1],
    vel: [0, 0, 0],
    spin: [0, 0, 0],
    asleep: false,
  };

  constructor(readonly seed: number, options: SimWorldOptions = {}) {
    this.name = worldName(seed);
    this.sizeX = options.sizeX ?? 512;
    this.sizeY = options.sizeY ?? 64;
    this.sizeZ = options.sizeZ ?? 512;
    this.genVersion = options.genVersion ?? 2;
    this.world = generateWorld({
      seed,
      sizeX: this.sizeX,
      sizeY: this.sizeY,
      sizeZ: this.sizeZ,
      genVersion: this.genVersion,
    });
    this.props = new Props(this.world, generateProps(this.world, seed), this.catalog);
    this.objects = new Objects(this.world, this.catalog);
    this.physics = new Physics(this.world, this.catalog);
    this.objects.steady = (o) => {
      const assembly = this.physics.assembly(o.design);
      return !assembly || assembly.shapes[0].fixed || assembly.mass >= STEADY_MASS;
    };
    this.animals = spawnAnimals(this.world, seed);
    this.schools = spawnSchools(this.world, seed);
    this.rng = new Rng(seed ^ 0x5eed);
    this.extraAnimalRng = new Rng(seed ^ 0x62756e79);
    this.light = new LightField(this.world);
  }

  get blocks(): BlockRegistry {
    return this.registry.sync(this.catalog);
  }

  timeOfDay(): number {
    return ((this.tick + this.dayOffset) % TICKS_PER_DAY) / TICKS_PER_DAY;
  }

  day(): number {
    return Math.floor((this.tick + this.dayOffset) / TICKS_PER_DAY) + 1;
  }

  clouds(): number {
    return cloudsAt(
      this.seed,
      this.tick,
      this.dayOffset,
      this.spectatorClouds,
      this.weatherOverride,
    );
  }

  weather(): WeatherState {
    if (this.weatherCache && this.weatherCacheTick === this.tick) return this.weatherCache;
    const sampleClouds = (t: number) =>
      cloudsAt(this.seed, t, this.dayOffset, this.spectatorClouds, this.weatherOverride);
    const base = weatherAt(this.seed, this.tick, sampleClouds(this.tick), sampleClouds);
    const state = applyWeatherPreset(base, this.spectatorPreset);
    this.weatherCache = state;
    this.weatherCacheTick = this.tick;
    return state;
  }

  weatherText(): string {
    return describeWeather(this.weather());
  }

  setWeather(clouds: number | null, preset: WeatherPreset | null = null) {
    const samePreset = this.spectatorPreset === preset;
    this.spectatorPreset = preset;
    const held = clouds === null || !Number.isFinite(clouds)
      ? null
      : Math.min(1, Math.max(0, clouds));
    if (samePreset && held === this.spectatorClouds) return;
    this.spectatorClouds = held;
    this.weatherCacheTick = -1;
    const label = preset && preset !== "natural"
      ? preset
      : held === null
      ? ""
      : held < 0.2
      ? "clear"
      : held < 0.7
      ? "cloudy"
      : "overcast";
    this.events.push({
      type: "village",
      agent: 0,
      text: held === null
        ? "the weather drifts on its own again"
        : `a spectator set the sky to ${label}`,
    });
  }

  setTimeOfDay(t: number) {
    const now = (this.tick + this.dayOffset) % TICKS_PER_DAY;
    let delta = Math.round(t * TICKS_PER_DAY) - now;
    if (delta < 0) delta += TICKS_PER_DAY;
    this.dayOffset += delta;
  }

  setBlock(x: number, y: number, z: number, block: number) {
    const world = this.world;
    if (!world.inBounds(x, y, z)) return;
    world.set(x, y, z, block);
    const index = world.index(x, y, z);
    this.edits.set(index, block);
    if (this.blocks.get(block)?.glows) this.glowing.add(index);
    else this.glowing.delete(index);
    this.light.blockChanged(x, y, z);
    this.pendingEdits.push(x, y, z, block);
    const key = z * world.sizeX + x;
    if (this.crops.has(key) && world.get(x, world.heightAt(x, z), z) !== Block.Farmland) {
      this.crops.delete(key);
      this.cropsVersion++;
    }
    if (this.props.at(x, z)) this.props.set(x, z, null);
    if (world.objectAt[key]) this.objects.refresh(x, z);
    this.physics.wakeNear(this.objects.list, x + 0.5, y + 0.5, z + 0.5, 1.5);
  }

  private cropBoost(key: number, activeBees?: readonly Animal[]): number {
    let boost = this.weather().rain > 0.2 ? RAIN_CROP_BOOST : 1;
    const x = key % this.world.sizeX;
    const z = Math.floor(key / this.world.sizeX);
    if (activeBees) {
      for (let i = 0; i < activeBees.length; i++) {
        const bee = activeBees[i];
        if (Math.hypot(bee.x - x, bee.z - z) <= BEE_POLLINATION_RANGE) {
          boost *= BEE_POLLINATION_BOOST;
          break;
        }
      }
      return boost;
    }
    for (let i = 0; i < this.animals.length; i++) {
      const animal = this.animals[i];
      if (
        animal.species === BEE_SPECIES_INDEX &&
        animal.mode !== AnimalMode.Sleep &&
        Math.hypot(animal.x - x, animal.z - z) <= BEE_POLLINATION_RANGE
      ) {
        boost *= BEE_POLLINATION_BOOST;
        break;
      }
    }
    return boost;
  }

  cropGrowth(crop: Crop, key?: number): number {
    if (!crop.grow || crop.ripe) return 1;
    const boost = key === undefined ? 1 : this.cropBoost(key);
    return Math.min(1, ((this.tick - crop.planted) * boost) / crop.grow);
  }

  private stepCrops() {
    if (!this.crops.size) return;
    const activeBees: Animal[] = [];
    for (let i = 0; i < this.animals.length; i++) {
      const animal = this.animals[i];
      if (animal.species === BEE_SPECIES_INDEX && animal.mode !== AnimalMode.Sleep) {
        activeBees.push(animal);
      }
    }
    for (const [key, crop] of this.crops) {
      if (crop.ripe || !crop.grow) continue;
      const boost = this.cropBoost(key, activeBees);
      if (((this.tick - crop.planted) * boost) / crop.grow >= 1) crop.ripe = true;
    }
  }

  addAgent(name: string): Agent {
    const [x, z] = this.findSpawn();
    const agent: Agent = {
      id: this.agents.length + 1,
      name,
      color: this.agents.length,
      x: x + 0.5,
      y: this.world.surfaceY(x + 0.5, z + 0.5),
      z: z + 0.5,
      yaw: 0,
      anim: Anim.Idle,
      stride: 0,
      inventory: this.starterKit(),
      journal: [],
      body: null,
      floatsee: defaultFloatsee(this.agents.length),
      expression: "happy",
      lastActive: this.tick,
      authored: [],
      notes: [],
      queue: [],
      fed: 1,
      rested: 1,
    };
    this.agents.push(agent);
    this.agentsVersion++;
    this.events.push({ type: "joined", agent: agent.id });
    this.moment(
      "first_join",
      agent.x,
      agent.y,
      agent.z,
      [agent.id],
      `${agent.name} first joined the island`,
    );
    return agent;
  }

  enqueue(agent: Agent, callId: number, job: Job) {
    agent.queue.push({ callId, job });
  }

  activeVillagers(): string[] {
    return this.agents
      .filter((a) => this.tick - a.lastActive <= TICKS_PER_DAY)
      .map((a) => a.name);
  }

  produce(item: string): string | null {
    const entry = this.catalog.byName(item);
    if (!entry) return item;
    return this.catalog.current(entry)?.name ?? null;
  }

  drops(entry: Entry): [string, number][] {
    const catalog = this.catalog;
    const links = catalog.links(entry.id, "drops");
    if (!links.length && entry.kind === "material") {
      const self = catalog.current(entry)?.name;
      return self ? [[self, 1]] : [];
    }
    const out: [string, number][] = [];
    for (const { entry: linked, rel } of links) {
      const name = catalog.current(linked)?.name;
      if (name) out.push([name, rel.count]);
    }
    return out;
  }

  cropColors(designId: number): [number, number] {
    const catalog = this.catalog;
    if (this.cropLooks.version !== catalog.version) {
      this.cropLooks = { version: catalog.version, byDesign: new Map() };
    }
    let look = this.cropLooks.byDesign.get(designId);
    if (look) return look;
    const stored = catalog.get(designId);
    const entry = (stored && catalog.current(stored)) || stored;
    const colorOf = (name: string | undefined) => {
      const material = name
        ? catalog.byName(name)?.content as MaterialContent | undefined
        : undefined;
      return material?.color ? parseInt(material.color.slice(1), 16) : 0x619441;
    };
    const stalk = colorOf((entry?.content as DesignContent | undefined)?.parts[0]?.material);
    const drop = entry ? this.drops(entry)[0]?.[0] : undefined;
    look = [stalk, drop ? colorOf(drop) : stalk];
    this.cropLooks.byDesign.set(designId, look);
    return look;
  }

  private starterKit(): Record<string, number> {
    const kit = inventoryOf({});
    for (const [item, count] of STARTER_KIT_ITEMS) {
      const name = this.produce(item);
      if (name) kit[name] = (kit[name] ?? 0) + count;
    }
    return kit;
  }

  setExpression(agent: Agent, expression: Expression, ticks: number) {
    agent.expression = expression;
    agent.expressionUntil = ticks > 0 ? this.tick + ticks : undefined;
  }

  effectiveExpression(agent: Agent): Expression {
    if (agent.expressionUntil !== undefined && this.tick < agent.expressionUntil) {
      return agent.expression;
    }
    if (
      agent.anim === Anim.Fall ||
      (agent.downUntil !== undefined && this.tick < agent.downUntil)
    ) {
      return "angry";
    }
    if (this.village.life && (agent.fed < 0.3 || agent.rested < 0.3)) return "sad";
    return agent.baseExpression ?? "happy";
  }

  foodFor(species: number): string[] {
    const catalog = this.catalog;
    if (this.foods.version !== catalog.version) {
      this.foods = {
        version: catalog.version,
        bySpecies: SPECIES.map((def) => {
          const body = catalog.byName(def.name);
          if (!body) return [];
          return catalog
            .links(body.id, "is_food_for", true)
            .map(({ entry }) => catalog.current(entry))
            .filter((e): e is Entry => e?.kind === "material")
            .map((e) => e.name);
        }),
      };
    }
    return this.foods.bySpecies[species] ?? [];
  }

  holdable(name: string): boolean {
    const entry = this.catalog.byName(name);
    return entry?.kind === "material" && (entry.content as MaterialContent).form !== "liquid";
  }

  moment(
    kind: WorldMoment["kind"],
    x: number,
    y: number,
    z: number,
    agents: number[],
    label: string,
  ) {
    const entry = addMoment(this.moments, {
      tick: this.tick,
      day: this.day(),
      kind,
      x: Math.round(x),
      y: Math.round(y),
      z: Math.round(z),
      agents,
      label,
    });
    this.events.push({
      type: "moment",
      kind: entry.kind,
      text: entry.label,
      x: entry.x,
      y: entry.y,
      z: entry.z,
    });
    return entry;
  }

  fire(event: RuleEvent, agent: Agent | null, x: number, y: number, z: number, what: string) {
    if (agent) {
      if (event === "harvested" || event === "caught" || event === "built" || event === "ate") {
        this.setExpression(agent, "excited", TICK_HZ * 12);
      } else if (event === "slept") {
        this.setExpression(agent, "happy", TICK_HZ * 10);
      }
    }
    const ctx: RuleCtx = { agent, x, y, z, what };
    this.rules.fire(event, ctx);
    this.village.onEvent(event, agent, what);
  }

  settleProposals() {
    for (const proposal of this.catalog.settle(this.tick, this.activeVillagers())) {
      const entry = this.catalog.get(proposal.entry)!;
      const summary = proposal.action === "retire"
        ? `retire "${entry.name}"`
        : `replace "${entry.name}" with "${this.catalog.get(proposal.replacement!)!.name}"`;
      this.events.push({
        type: "catalog",
        agent: 0,
        text: `Proposal #${proposal.id} to ${summary} ${proposal.status} (${proposal.outcome}).`,
      });
      if (proposal.status === "passed") {
        this.moment(
          "proposal_passed",
          this.world.sizeX / 2,
          0,
          this.world.sizeZ / 2,
          [],
          summary,
        );
      }
    }
  }

  finish(agent: Agent | null, callId: number, text: string, isError: boolean) {
    if (agent?.notes.length) text += "\n" + agent.notes.splice(0).join("\n");
    if (agent) agent.chatPending = false;
    this.results.push({ callId, text, isError });
  }

  step() {
    this.tick++;
    this.rules.beginTick();
    this.stepAnimals();
    this.stepCrops();
    for (let i = 0; i < this.agents.length; i++) {
      const agent = this.agents[i];
      if (agent.sleeping === undefined) {
        agent.y += (standY(this.world, agent.x, agent.z, agent.y) - agent.y) * 0.35;
      }
      if (this.stepKnockdown(agent)) continue;
      const current = agent.queue[0];
      if (!current) continue;
      if (current.startX === undefined) {
        current.startX = Math.floor(agent.x);
        current.startZ = Math.floor(agent.z);
      }
      let text: string;
      let isError: boolean;
      try {
        const next = current.job.next();
        if (!next.done) continue;
        text = next.value;
        isError = false;
      } catch (err) {
        text = err instanceof Error ? err.message : String(err);
        isError = true;
      }
      const x = Math.floor(agent.x);
      const z = Math.floor(agent.z);
      if (x !== current.startX || z !== current.startZ) {
        text += ` You're now at x=${x} z=${z}.`;
      }
      this.finish(agent, current.callId, text, isError);
      agent.queue.shift();
      agent.anim = Anim.Idle;
    }
    this.stepBodies();
    this.wildfire.step();
    this.signals.step();
    this.village.step();
    this.board.step();
    this.rules.tick(this.tick, (this.tick + this.dayOffset) % TICKS_PER_DAY, TICKS_PER_DAY);
    if (this.tick % TICK_HZ === 0 && this.catalog.open().length) this.settleProposals();
  }

  private stepKnockdown(agent: Agent): boolean {
    if (agent.downUntil === undefined) return false;
    if (this.tick >= agent.downUntil) {
      agent.anim = agent.resume ?? Anim.Idle;
      delete agent.downUntil;
      delete agent.resume;
      delete agent.knock;
      return false;
    }
    agent.anim = Anim.Fall;
    const remaining = agent.downUntil - this.tick;
    if (agent.knock && remaining > DOWN_TICKS - 10) {
      const nx = agent.x + agent.knock[0] * 0.05;
      const nz = agent.z + agent.knock[1] * 0.05;
      const world = this.world;
      const tx = Math.floor(nx);
      const tz = Math.floor(nz);
      const ax = Math.floor(agent.x);
      const az = Math.floor(agent.z);
      const sameTile = tx === ax && tz === az;
      const level = levelAt(world, ax, az, agent.y);
      if (sameTile || (level >= 0 && stepTo(world, level, tx, tz) >= 0)) {
        agent.x = nx;
        agent.z = nz;
      }
    }
    return true;
  }

  lightAt(x: number, y: number, z: number): number {
    this.updateLight();
    const day = daylight(this.world, this.timeOfDay(), this.clouds(), x, y, z);
    return Math.max(day, this.light.at(x, y, z));
  }

  updateLight() {
    const fire = this.wildfire;
    const fires: { key: string; x: number; y: number; z: number }[] = [];
    for (const [key, burning] of fire.burning) {
      const [x0, x1, y0, y1, z0, z1] = fire.box(burning);
      fires.push({
        key,
        x: (x0 + x1) * 0.5,
        y: y0 + (y1 - y0) * 0.6,
        z: (z0 + z1) * 0.5,
      });
    }
    this.light.update(lightSources({
      catalog: this.catalog,
      objects: this.objects.list,
      agents: this.agents,
      world: this.world,
      blocks: this.blocks,
      glowing: this.glowing,
      fires,
    }));
  }

  removeObject(o: WorldObject) {
    if (o.held) {
      const carrier = this.agents.find((a) => a.id === o.held);
      if (carrier) this.release(carrier, o);
    }
    this.objects.remove(o);
    this.physics.forget(o.id);
  }

  carried(agent: Agent): WorldObject | undefined {
    return this.objects.list.find((o) => o.held === agent.id);
  }

  updateRiders() {
    this.vehicles.updateRiders(this.agents, this.objects, this.catalog);
  }

  private holdUp(agent: Agent, o: WorldObject) {
    const rot = yawQuatOf(agent.yaw);
    o.rot = quatMul(rot, o.heldTurn ?? [0, 0, 0, 1]);
    this.holdProbe.design = o.design;
    this.holdProbe.rot = o.rot;
    const center = this.physics.centerInto(this.holdProbe, this.centerScratch);
    const low = this.physics.lowest(o.design, o.rot);
    o.pos = [agent.x - center[0], agent.y + 2.2 - low - center[1], agent.z - center[2]];
    o.vel = [0, 0, 0];
    o.spin = [0, 0, 0];
    foldPieces(o);
  }

  release(agent: Agent, o: WorldObject, why?: string) {
    delete o.held;
    delete o.heldTurn;
    o.asleep = false;
    o.mover = agent.name;
    this.physics.wake(o);
    this.objects.raster(o);
    this.objects.version++;
    if (why) {
      const name = this.objects.nameOf(o);
      this.events.push({ type: "physics", agent: agent.id, text: `dropped the ${name} (${why})` });
    }
  }

  private writeMover(
    index: number,
    x: number,
    y: number,
    z: number,
    radius: number,
    top: number,
    shove: number,
    ignore: number,
  ) {
    const movers = this.movers;
    let mover = movers[index];
    if (!mover) {
      mover = {
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        radius: 0,
        bottom: 0.15,
        top: 0,
        shove: 0,
        ignore: 0,
      };
      movers[index] = mover;
    }
    const base = index * 3;
    const last = this.lastAt;
    mover.vx = (x - last[base]) * TICK_HZ;
    mover.vy = (y - last[base + 1]) * TICK_HZ;
    mover.vz = (z - last[base + 2]) * TICK_HZ;
    mover.x = x;
    mover.y = y;
    mover.z = z;
    mover.radius = radius;
    mover.bottom = 0.15;
    mover.top = top;
    mover.shove = shove;
    mover.ignore = ignore;
    last[base] = x;
    last[base + 1] = y;
    last[base + 2] = z;
  }

  private stepBodies() {
    const objects = this.objects;
    const list = objects.list;
    if (!list.length) return;

    const agents = this.agents;
    const animals = this.animals;
    const agentCount = agents.length;
    const totalMovers = agentCount + animals.length;
    if (this.lastAt.length !== totalMovers * 3) {
      this.lastAt = new Float64Array(totalMovers * 3);
      for (let i = 0; i < agentCount; i++) {
        const a = agents[i];
        const base = i * 3;
        this.lastAt[base] = a.x;
        this.lastAt[base + 1] = a.y;
        this.lastAt[base + 2] = a.z;
      }
      for (let i = 0; i < animals.length; i++) {
        const a = animals[i];
        const base = (agentCount + i) * 3;
        this.lastAt[base] = a.x;
        this.lastAt[base + 1] = a.y;
        this.lastAt[base + 2] = a.z;
      }
    }

    this.movers.length = totalMovers;
    for (let i = 0; i < agentCount; i++) {
      const a = agents[i];
      this.writeMover(
        i,
        a.x,
        a.y,
        a.z,
        0.3,
        a.anim === Anim.Fall ? 0.7 : 1.75,
        4,
        a.pushing ?? a.riding ?? 0,
      );
    }
    for (let i = 0; i < animals.length; i++) {
      const a = animals[i];
      this.writeMover(agentCount + i, a.x, a.y, a.z, 0.35, 1, 4, 0);
    }

    this.vehicles.updateRiders(agents, objects, this.catalog);
    for (let i = 0; i < agentCount; i++) {
      const a = agents[i];
      const held = this.carried(a);
      if (held) {
        this.holdUp(a, held);
        this.posesVersion++;
      }
    }

    const physics = this.physics;
    const weather = this.weather();
    physics.wind[0] = Math.cos(weather.windAngle);
    physics.wind[1] = Math.sin(weather.windAngle);
    physics.wind[2] = weather.windSpeed;
    physics.step(list, this.movers, 1 / TICK_HZ);

    this.vehicles.updateCargo(objects, physics, this.catalog);
    this.vehicles.updateRiders(agents, objects, this.catalog);

    const moved = physics.moved;
    if (moved.length) this.posesVersion++;
    for (let i = 0; i < moved.length; i++) {
      const body = moved[i];
      if (body.asleep || (this.tick + body.id) % 8 === 0) {
        objects.raster(body as WorldObject);
      }
    }
    for (let i = 0; i < physics.hits.length; i++) {
      const hit = physics.hits[i];
      this.handleHit(hit.body as WorldObject, hit);
    }
    for (let i = 0; i < physics.landings.length; i++) {
      const obj = physics.landings[i].body as WorldObject;
      if (obj.quiet) continue;
      const center = physics.centerInto(obj, this.centerScratch);
      const actor = agents.find((a) => a.name === obj.mover) ?? null;
      this.fire(
        "landed",
        actor,
        Math.floor(center[0]),
        Math.floor(center[1]),
        Math.floor(center[2]),
        objects.nameOf(obj),
      );
    }
  }

  private handleHit(
    o: WorldObject,
    hit: { piece: number; mover: number; speed: number; momentum: number; nx: number; nz: number },
  ) {
    const name = this.objects.nameOf(o);
    if (
      hit.piece &&
      this.physics.assembly(o.design)?.joints.some((j) => j.b === hit.piece && j.limits)
    ) {
      return;
    }
    if (hit.mover >= this.agents.length) {
      const animal = this.animals[hit.mover - this.agents.length];
      if (animal && hit.momentum >= KNOCK_MOMENTUM / 2 && hit.speed >= KNOCK_SPEED / 2) {
        animal.mode = AnimalMode.Flee;
        animal.tx = animal.x + hit.nx * 5;
        animal.tz = animal.z + hit.nz * 5;
      }
      return;
    }
    const agent = this.agents[hit.mover];
    if (!agent || hit.speed < KNOCK_SPEED || hit.momentum < KNOCK_MOMENTUM) return;
    if (agent.pushing === o.id || o.mover === agent.name || o.held) return;
    if (agent.downUntil !== undefined || this.tick < (agent.graceUntil ?? 0)) return;
    agent.resume = agent.anim;
    agent.downUntil = this.tick + DOWN_TICKS;
    agent.graceUntil = this.tick + DOWN_TICKS + GRACE_TICKS;
    agent.knock = [hit.nx, hit.nz];
    agent.anim = Anim.Fall;
    this.setExpression(agent, "angry", TICK_HZ * 15);
    const held = this.carried(agent);
    if (held) this.release(agent, held);
    const by = o.mover ? `${o.mover}'s ${name}` : `${articleFor(name)} ${name}`;
    agent.notes.push(
      `Knocked over by ${by}! You were back on your feet after a moment${
        held ? ", but dropped what you carried" : ""
      }.`,
    );
    this.events.push({ type: "physics", agent: agent.id, text: `was knocked over by ${by}` });
  }

  private stepAnimals() {
    const farmers = this.farmers;
    const agentCount = this.agents.length;
    farmers.length = agentCount;
    for (let i = 0; i < agentCount; i++) {
      const agent = this.agents[i];
      let farmer = farmers[i];
      if (!farmer) {
        farmer = { x: 0, z: 0, moving: false, food: 0 };
        farmers[i] = farmer;
      }
      farmer.x = agent.x;
      farmer.z = agent.z;
      farmer.moving = agent.anim === Anim.Walk && !agent.gentle;
      farmer.swimming = agent.anim === Anim.Wade || agent.anim === Anim.Swim;
      farmer.food = 0;
      for (let s = 0; s < SPECIES.length; s++) {
        const foods = this.foodFor(s);
        for (let k = 0; k < foods.length; k++) {
          if ((agent.inventory[foods[k]] ?? 0) > 0) {
            farmer.food |= 1 << s;
            break;
          }
        }
      }
    }
    const time = this.timeOfDay();
    stepAnimals(
      this.animals,
      this.world,
      this.rng,
      farmers,
      time < 0.2 || time > 0.86,
      TICK_HZ,
      this.extraAnimalRng,
      this.weather().rain,
      this.tick,
    );
    stepSchools(this.schools, this.world, this.rng, this.tick, TICK_HZ, farmers);
  }

  private findSpawn(): [number, number] {
    const world = this.world;
    const cx = world.sizeX >> 1;
    const cz = world.sizeZ >> 1;
    const maxRadius = Math.max(64, world.sizeX / 4);
    for (let r = 0; r < maxRadius; r++) {
      for (let tries = 0; tries < 16; tries++) {
        const x = cx + Math.round(this.rng.range(-r, r) + this.agents.length * 3);
        const z = cz + Math.round(this.rng.range(-r, r));
        const h = world.heightAt(x, z);
        if (h < 0 || world.get(x, h, z) !== Block.Grass) continue;
        let flat = true;
        for (let k = 0; k < CARDINAL_OFFSETS.length; k++) {
          if (world.heightAt(x + CARDINAL_OFFSETS[k][0], z + CARDINAL_OFFSETS[k][1]) !== h) {
            flat = false;
            break;
          }
        }
        if (!flat) continue;
        if (!world.blocked(x, z) && !world.objectAt[z * world.sizeX + x]) return [x, z];
      }
    }
    return [cx, cz];
  }

  forgetSessions() {
    for (const session of this.sessions.keys()) this.released.add(session);
    this.sessions.clear();
  }

  save(savedAt: number): SaveData {
    return {
      version: SAVE_VERSION,
      seed: this.seed,
      sizeX: this.sizeX,
      sizeY: this.sizeY,
      sizeZ: this.sizeZ,
      genVersion: this.genVersion,
      name: this.name,
      tick: this.tick,
      dayOffset: this.dayOffset,
      savedAt,
      edits: [...this.edits].flat(),
      crops: [...this.crops].map(([key, c]) => [
        key,
        c.design,
        c.planted,
        c.grow,
        c.ripe ? 1 : 0,
      ]),
      props: this.props.diff(),
      objects: structuredClone(this.objects.list),
      animals: structuredClone(this.animals),
      schools: structuredClone(this.schools),
      weatherOverride: this.weatherOverride,
      catalog: this.catalog.save(),
      ruleStats: structuredClone([...this.rules.stats]),
      fire: this.wildfire.save(),
      village: this.village.save(),
      board: this.board.save(),
      spectatorClouds: this.spectatorClouds,
      moments: structuredClone(this.moments),
      sessions: [...this.sessions].map(([session, agent]) => [session, agent.id]),
      agents: this.agents.map((
        { queue: _q, anim: _a, stride: _s, notes: _n, pace: _p, sleeping: _z, key: _k, ...rest },
      ) => structuredClone(rest)),
    };
  }

  static load(data: SaveData): Sim {
    const sim = new Sim(data.seed, {
      sizeX: data.sizeX,
      sizeY: data.sizeY,
      sizeZ: data.sizeZ,
      genVersion: data.genVersion,
    });
    sim.tick = data.tick;
    sim.name = data.name ?? sim.name;
    sim.weatherOverride = data.weatherOverride ?? null;
    if (data.catalog) {
      sim.catalog = Catalog.load(data.catalog);
      sim.catalog.addMissingNature(data.tick);
      sim.props.retargetCatalog(sim.catalog, natureCatalog());
    }
    sim.props.catalog = sim.catalog;
    sim.objects.catalog = sim.catalog;
    sim.physics.catalog = sim.catalog;
    for (const [id, stat] of data.ruleStats ?? []) sim.rules.stats.set(id, structuredClone(stat));
    sim.dayOffset = data.dayOffset;

    const world = sim.world;
    const plane = world.sizeX * world.sizeZ;
    const blocks = sim.blocks;
    const dirtyCols = new Set<number>();
    for (let i = 0; i < data.edits.length; i += 2) {
      const index = data.edits[i];
      const block = data.edits[i + 1];
      const x = index % world.sizeX;
      const z = Math.floor(index / world.sizeX) % world.sizeZ;
      const y = Math.floor(index / plane);
      if (!world.inBounds(x, y, z)) continue;
      world.setRaw(x, y, z, block);
      sim.edits.set(index, block);
      if (blocks.get(block)?.glows) sim.glowing.add(index);
      else sim.glowing.delete(index);
      dirtyCols.add(z * world.sizeX + x);
    }
    for (const col of dirtyCols) {
      const x = col % world.sizeX;
      const z = Math.floor(col / world.sizeX);
      world.updateTop(x, z);
      world.invalidateMasksNear(x, z);
      if (sim.props.at(x, z)) sim.props.set(x, z, null);
    }

    if (data.props) sim.props.applyDiff(data.props);
    if (data.objects) sim.objects.reset(data.objects);
    sim.wildfire.load(data.fire);
    sim.village.load(data.village);
    sim.board.load(data.board);
    sim.spectatorClouds = data.spectatorClouds ?? null;
    sim.moments = structuredClone(data.moments ?? []);
    if (data.animals) sim.animals = structuredClone(data.animals);
    if (data.schools?.every((school) => schoolFits(sim.world, school))) {
      sim.schools = structuredClone(data.schools);
    }
    for (const [key, design, planted, grow, progress] of data.crops) {
      sim.crops.set(key, {
        design,
        planted,
        grow,
        ...(progress ? { ripe: true as const } : {}),
      });
    }
    for (const saved of data.agents) {
      const agent = structuredClone(saved);
      sim.agents.push({
        ...agent,
        inventory: inventoryOf(agent.inventory),
        body: agent.body ?? null,
        floatsee: sanitizeFloatsee(agent.floatsee, agent.color ?? sim.agents.length),
        expression: agent.expression ?? "happy",
        lastActive: agent.lastActive ?? 0,
        authored: agent.authored ?? [],
        fed: agent.fed ?? 1,
        rested: agent.rested ?? 1,
        notes: [],
        anim: Anim.Idle,
        stride: 0,
        queue: [],
      });
    }
    for (const [session, id] of data.sessions ?? []) {
      const agent = sim.agents.find((a) => a.id === id);
      if (agent) sim.sessions.set(session, agent);
    }
    sim.pendingEdits = [];
    sim.events = [];
    return sim;
  }
}

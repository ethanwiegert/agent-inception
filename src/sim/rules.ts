import { type CatalogLookup, type Entry, NATURE } from "./catalog_types.ts";
import { daylight } from "./light.ts";
import { GROWN, habitatRefusal, plantInfo } from "./props.ts";
import { hash2 } from "./rng.ts";
import {
  COMPASS,
  type Condition,
  type Effect,
  type Impulse,
  RULE_LIMITS,
  type RuleContent,
  type RuleEvent,
  saysWords,
} from "./rule_schema.ts";
import type { Agent } from "./sim_types.ts";
import type { Sim } from "./sim.ts";
import { VILLAGE_LIMITS } from "./village.ts";
import { Block, solid } from "./world.ts";

export * from "./rule_schema.ts";

export interface RuleCtx {
  agent: Agent | null;
  x: number;
  y: number;
  z: number;
  what: string;
}

export interface RuleStat {
  fired: number;
  window: number;
  inWindow: number;
  dropped: number;
  skipped: string;
}

const NO_PLACE: RuleCtx = { agent: null, x: 0, y: 0, z: 0, what: "" };

const SPREAD_NEIGHBOURS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

export class Rules {
  stats = new Map<number, RuleStat>();
  budget: number = RULE_LIMITS.stepsPerTick;
  private indexedVersion = -1;
  private indexedCatalog: CatalogLookup | null = null;
  private byEvent = new Map<RuleEvent, Entry[]>();
  private timers: Entry[] = [];
  private spreadKeys: number[] = [];
  private neighbourOrder = [0, 1, 2, 3, 4, 5, 6, 7];
  private lastFiredByVillager = new Map<string, number>();

  constructor(private readonly sim: Sim) {}

  beginTick() {
    this.budget = RULE_LIMITS.stepsPerTick;
  }

  fire(event: RuleEvent, ctx: RuleCtx) {
    this.reindexIfChanged();
    const what = ctx.what.toLowerCase();
    for (const entry of this.byEvent.get(event) ?? []) {
      if (entry.retired) continue;
      const trigger = (entry.content as RuleContent).when as { what?: string };
      if (trigger.what && !saysWords(what, trigger.what)) continue;
      this.run(entry, ctx);
    }
  }

  tick(tick: number, dayTick: number, ticksPerDay: number) {
    this.reindexIfChanged();
    for (const entry of this.timers) {
      if (entry.retired) continue;
      const when = (entry.content as RuleContent).when as { every?: number; daily?: number };
      const due = when.every !== undefined
        ? tick % Math.max(1, Math.round((when.every * ticksPerDay) / 1440)) === 0
        : dayTick === Math.round((when.daily! / 24) * ticksPerDay) % ticksPerDay;
      if (due) this.run(entry, NO_PLACE);
    }
  }

  stat(id: number): RuleStat {
    let stat = this.stats.get(id);
    if (!stat) {
      stat = { fired: 0, window: 0, inWindow: 0, dropped: 0, skipped: "" };
      this.stats.set(id, stat);
    }
    return stat;
  }

  private reindexIfChanged() {
    const catalog = this.sim.catalog;
    if (this.indexedVersion === catalog.version && this.indexedCatalog === catalog) return;
    this.indexedVersion = catalog.version;
    this.indexedCatalog = catalog;
    this.byEvent.clear();
    this.timers = [];
    for (const entry of catalog.entries) {
      if (entry.kind !== "rule" || entry.retired) continue;
      const when = (entry.content as RuleContent).when;
      if ("event" in when) {
        const list = this.byEvent.get(when.event) ?? [];
        list.push(entry);
        this.byEvent.set(when.event, list);
      } else {
        this.timers.push(entry);
      }
    }
  }

  private run(entry: Entry, ctx: RuleCtx) {
    const sim = this.sim;
    const rule = entry.content as RuleContent;
    const stat = this.stat(entry.id);
    const ticksPerHour = Math.round(sim.ticksPerDay / 24);
    if (sim.tick - stat.window >= ticksPerHour) {
      stat.window = sim.tick;
      stat.inWindow = 0;
    }
    if (stat.inWindow >= RULE_LIMITS.firingsPerHour || this.budget <= 0) {
      stat.dropped++;
      return;
    }
    this.budget--;
    if (rule.cooldown_minutes && ctx.agent) {
      const key = `${entry.id}:${ctx.agent.id}`;
      const waitTicks = Math.round((rule.cooldown_minutes / 1440) * sim.ticksPerDay);
      const last = this.lastFiredByVillager.get(key);
      if (last !== undefined && sim.tick - last < waitTicks) {
        stat.dropped++;
        return;
      }
      if (rule.if && !this.evaluateCondition(rule.if, ctx)) return;
      this.lastFiredByVillager.set(key, sim.tick);
    } else if (rule.if && !this.evaluateCondition(rule.if, ctx)) {
      return;
    }
    stat.fired++;
    stat.inWindow++;
    for (const fx of rule.do) {
      if (this.budget-- <= 0) {
        stat.skipped = "out of steps this tick";
        break;
      }
      const skipReason = this.applyEffect(fx, ctx, entry);
      if (skipReason) stat.skipped = skipReason;
    }
  }

  private evaluateCondition(cond: Condition, ctx: RuleCtx): boolean {
    this.budget--;
    const sim = this.sim;
    if ("chance" in cond) return sim.rng.next() < cond.chance;
    if ("time" in cond) {
      const hour = sim.timeOfDay() * 24;
      const [fromHour, toHour] = cond.time;
      return fromHour <= toHour
        ? hour >= fromHour && hour < toHour
        : hour >= fromHour || hour < toHour;
    }
    if ("clouds_above" in cond) return sim.clouds() > cond.clouds_above;
    if ("clouds_below" in cond) return sim.clouds() < cond.clouds_below;
    if ("rain_above" in cond) return sim.weather().rain > cond.rain_above;
    if ("rain_below" in cond) return sim.weather().rain < cond.rain_below;
    if ("wind_above" in cond) return sim.weather().windSpeed > cond.wind_above;
    if ("has" in cond) return (ctx.agent?.inventory[cond.has.item] ?? 0) >= cond.has.count;
    if ("block" in cond) {
      const [dx, dy, dz] = cond.block.at;
      const block = sim.world.get(ctx.x + dx, ctx.y + dy, ctx.z + dz);
      return sim.blocks.name(block) === cond.block.is;
    }
    if ("light_above" in cond || "light_below" in cond) {
      const y = solid(sim.world.get(ctx.x, ctx.y, ctx.z)) ? ctx.y + 1 : ctx.y;
      const light = sim.lightAt(ctx.x, y, ctx.z);
      return "light_above" in cond ? light > cond.light_above : light < cond.light_below;
    }
    if ("all" in cond) return cond.all.every((child) => this.evaluateCondition(child, ctx));
    if ("any" in cond) return cond.any.some((child) => this.evaluateCondition(child, ctx));
    return !this.evaluateCondition(cond.not, ctx);
  }

  private applyEffect(fx: Effect, ctx: RuleCtx, rule: Entry): string | void {
    const sim = this.sim;
    const agent = ctx.agent;
    const tag = `✦ "${rule.name}"`;
    const usesBounty = rule.author !== NATURE && sim.village.life;
    const bountyExhausted = "the village's bounty for villagers' Rules is used up today " +
      `(${VILLAGE_LIMITS.bounty} things a game day: gifts, blocks, spread and grown plants)`;
    if (usesBounty) {
      const cost = "give" in fx
        ? fx.give.count
        : "spread" in fx
        ? fx.spread.count
        : "set_block" in fx && fx.set_block.to !== "air"
        ? 1
        : "grow" in fx
        ? 0
        : -1;
      if (cost >= 0 && !sim.village.spend(cost)) {
        agent?.notes.push(`${tag} gave nothing: ${bountyExhausted}.`);
        return bountyExhausted;
      }
    }
    if ("say" in fx) {
      sim.events.push({ type: "rule", agent: agent?.id ?? 0, rule: rule.name, text: fx.say });
      agent?.notes.push(`${tag}: ${fx.say}`);
      return;
    }
    if ("weather" in fx) {
      const until = sim.tick + Math.round((fx.weather.hours / 24) * sim.ticksPerDay);
      sim.weatherOverride = { clouds: fx.weather.clouds, until };
      if (sim.spectatorClouds !== null) {
        const held = "a spectator holds the weather, so the sky stays as it is until they let go";
        agent?.notes.push(`${tag}: ${held}.`);
        return held;
      }
      return;
    }
    if ("spread" in fx) return this.spread(fx.spread.what, fx.spread.count);
    const near = ctx === NO_PLACE ? null : ctx;
    if ("grow" in fx) {
      return this.grow(fx.grow.what, fx.grow.hours, near, fx.grow.light_above, usesBounty);
    }
    if ("impulse" in fx) return this.impulse(fx.impulse, near);
    if ("switch" in fx) return this.switchMotors(fx.switch, near);
    if ("douse" in fx) return this.douse(fx.douse.what, near);
    if ("signal" in fx) {
      const origin = near ? [near.x, near.y, near.z] as [number, number, number] : null;
      const delivered = sim.signals.send(fx.signal.channel, fx.signal.on, origin);
      if (!delivered) {
        return `nothing on channel "${fx.signal.channel}" ${origin ? "nearby" : "anywhere"}`;
      }
      return;
    }
    if ("ignite" in fx) {
      const [dx, dy, dz] = fx.ignite.at;
      return this.ignite(ctx.x + dx, ctx.y + dy, ctx.z + dz, agent);
    }
    if (!agent) return "no villager to act on";
    if ("give" in fx) {
      const produced = sim.produce(fx.give.item);
      if (!produced) return `${fx.give.item} is retired`;
      agent.inventory[produced] = (agent.inventory[produced] ?? 0) + fx.give.count;
      agent.notes.push(`${tag} gave you ${fx.give.count} ${produced}.`);
      return;
    }
    if ("take" in fx) {
      const { item, count } = fx.take;
      if ((agent.inventory[item] ?? 0) < count) return `${agent.name} had too little ${item}`;
      agent.inventory[item] -= count;
      agent.notes.push(`${tag} took ${count} ${item}.`);
      return;
    }
    const [dx, dy, dz] = fx.set_block.at;
    return this.setBlock(ctx.x + dx, ctx.y + dy, ctx.z + dz, fx.set_block.to);
  }

  private impulse(fx: Impulse, near: RuleCtx | null): string | void {
    const sim = this.sim;
    const reach = RULE_LIMITS.reach + 0.5;
    let movedCount = 0;
    for (const obj of sim.objects.list) {
      if (movedCount >= RULE_LIMITS.impulseBodies) break;
      if (obj.held) continue;
      const shape = sim.physics.shape(obj.design);
      if (!shape || shape.fixed) continue;
      if (fx.what && !saysWords(sim.catalog.get(obj.design)?.name ?? "", fx.what)) continue;
      const center = sim.physics.center(obj);
      let dx = 0;
      let dz = 0;
      if (near) {
        const ex = center[0] - (near.x + 0.5);
        const ey = center[1] - (near.y + 0.5);
        const ez = center[2] - (near.z + 0.5);
        if (Math.abs(ex) > reach || Math.abs(ey) > reach || Math.abs(ez) > reach) continue;
        const len = Math.hypot(ex, ez);
        if (len > 0.05) {
          dx = ex / len;
          dz = ez / len;
        }
      }
      if (fx.toward && fx.toward !== "away") [dx, dz] = COMPASS[fx.toward];
      sim.physics.wake(obj);
      obj.vel = [obj.vel[0] + dx * fx.speed, obj.vel[1] + fx.up, obj.vel[2] + dz * fx.speed];
      obj.quiet = true;
      movedCount++;
    }
    if (!movedCount) return `no ${fx.what ?? "movable Object"} ${near ? "nearby" : "anywhere"}`;
  }

  private switchMotors(fx: { what: string; on: boolean }, near: RuleCtx | null): string | void {
    const sim = this.sim;
    const reach = RULE_LIMITS.reach + 0.5;
    let switchedCount = 0;
    for (const obj of sim.objects.list) {
      if (switchedCount >= RULE_LIMITS.switchObjects) break;
      const joints = sim.physics.assembly(obj.design)?.joints ?? [];
      if (!joints.some((joint) => joint.kind === "motor")) continue;
      if (!saysWords(sim.catalog.get(obj.design)?.name ?? "", fx.what)) continue;
      if (near) {
        const center = sim.physics.center(obj);
        const ex = center[0] - (near.x + 0.5);
        const ey = center[1] - (near.y + 0.5);
        const ez = center[2] - (near.z + 0.5);
        if (Math.abs(ex) > reach || Math.abs(ey) > reach || Math.abs(ez) > reach) continue;
      }
      obj.joints ??= joints.map(() => ({}));
      joints.forEach((joint, idx) => {
        if (joint.kind === "motor") obj.joints![idx].on = fx.on;
      });
      sim.physics.wake(obj);
      switchedCount++;
    }
    if (!switchedCount) return `no ${fx.what} with a motor ${near ? "nearby" : "anywhere"}`;
  }

  private setBlock(x: number, y: number, z: number, targetName: string): string | void {
    const sim = this.sim;
    const world = sim.world;
    if (!world.inBounds(x, y, z) || y <= 1 || y >= world.sizeY - 2) {
      return `(${x}, ${y}, ${z}) is out of reach`;
    }
    const existing = world.get(x, y, z);
    if (existing === Block.Water) return "can't change water";
    const colIdx = z * world.sizeX + x;
    if (world.propSolid[colIdx]) return "a tree or rock is in the way";
    if (world.objectAt[colIdx] && y >= world.heightAt(x, z)) return "an Object is in the way";
    const name = targetName === "air" ? "air" : sim.produce(targetName);
    if (!name) return `${targetName} is retired`;
    const block = name === "air" ? Block.Air : sim.blocks.byName(name)?.id;
    if (block === undefined) return `${name} can't be a block yet`;
    if (existing === block) return;
    if (block !== Block.Air) {
      const occupant = sim.agents.find((agent) =>
        Math.floor(agent.x) === x &&
        Math.floor(agent.z) === z &&
        y >= Math.floor(agent.y) &&
        y <= agent.y + 1.8
      );
      if (occupant) return `${occupant.name} is standing there`;
    }
    sim.setBlock(x, y, z, block);
  }

  private spread(what: string, count: number): string | void {
    const sim = this.sim;
    const named = sim.catalog.byName(what);
    const design = named && sim.catalog.current(named);
    if (!design || design.kind !== "design") return `${what} is retired`;
    const info = plantInfo(sim.catalog, design.id);
    if (!info?.habitat) return `${what} isn't a plant`;
    const keys = this.spreadKeys;
    keys.length = 0;
    for (const [key, prop] of sim.props.map) {
      const source = sim.catalog.get(prop.design);
      const live = source && sim.catalog.current(source);
      if (live?.id === design.id) keys.push(key);
    }
    if (!keys.length) return `no ${design.name} to spread from`;
    let placed = 0;
    let refusal = "";
    for (let i = 0; i < count; i++) {
      const key = keys[Math.floor(hash2(sim.tick, i, sim.seed + design.id) * keys.length)];
      const result = this.spreadFrom(key, design.id, info);
      if (typeof result === "number") {
        keys.push(result);
        placed++;
      } else if (!refusal.includes("too crowded")) {
        refusal = result;
      }
    }
    if (!placed) return refusal;
  }

  private ignite(x: number, y: number, z: number, agent: Agent | null): string | void {
    const fire = this.sim.wildfire;
    const targets = [...fire.targetsAt(x, z, y), ...fire.targetsAt(x, z)];
    let reason = "nothing there burns";
    for (const target of targets) {
      const refusal = fire.light(target, agent?.name ?? null, true);
      if (!refusal) return;
      if (!refusal.includes("doesn't burn")) reason = refusal;
    }
    return reason;
  }

  private douse(what: string | undefined, near: RuleCtx | null): string | void {
    const fire = this.sim.wildfire;
    const reach = RULE_LIMITS.reach + 0.5;
    let dousedCount = 0;
    for (const [key, burning] of [...fire.burning]) {
      if (what && !saysWords(fire.nameOf(burning), what)) continue;
      if (near) {
        const [x0, x1, y0, y1, z0, z1] = fire.box(burning);
        const cx = (x0 + x1) / 2 - near.x - 0.5;
        const cy = (y0 + y1) / 2 - near.y - 0.5;
        const cz = (z0 + z1) / 2 - near.z - 0.5;
        if (Math.abs(cx) > reach + (x1 - x0) / 2 || Math.abs(cy) > reach + (y1 - y0) / 2) continue;
        if (Math.abs(cz) > reach + (z1 - z0) / 2) continue;
      }
      fire.out(key);
      dousedCount++;
    }
    if (!dousedCount) return `no ${what ?? "fire"} burning ${near ? "nearby" : "anywhere"}`;
  }

  private grow(
    what: string,
    hours: number,
    near: RuleCtx | null,
    minLight?: number,
    usesBounty = false,
  ): string | void {
    const sim = this.sim;
    const catalog = sim.catalog;
    const world = sim.world;
    const sizeX = world.sizeX;
    if (minLight !== undefined) sim.updateLight();
    const time = sim.timeOfDay();
    const clouds = sim.clouds();
    const hasEnoughLight = (x: number, z: number) => {
      if (minLight === undefined) return true;
      const y = world.heightAt(x, z) + 1;
      return Math.max(daylight(world, time, clouds, x, y, z), sim.light.at(x, y, z)) > minLight;
    };
    const named = catalog.byName(what);
    const design = named && catalog.current(named);
    if (!design) return `${what} is retired`;
    const deltaTicks = Math.round((hours / 24) * sim.ticksPerDay);
    const reach = RULE_LIMITS.reach;
    const matchesDesign = (id: number) => {
      const entry = catalog.get(id);
      return entry && catalog.current(entry)?.id === design.id;
    };
    let grownCount = 0;
    for (const [key, crop] of sim.crops) {
      const x = key % sizeX;
      const z = Math.floor(key / sizeX);
      if (near && (Math.abs(x - near.x) > reach || Math.abs(z - near.z) > reach)) continue;
      if (!matchesDesign(crop.design) || sim.cropGrowth(crop, key) >= 1) continue;
      if (!hasEnoughLight(x, z)) continue;
      crop.planted -= deltaTicks;
      grownCount++;
    }
    if (grownCount) sim.cropsVersion++;
    if (near) {
      const xMin = Math.max(0, near.x - reach);
      const xMax = Math.min(world.sizeX - 1, near.x + reach);
      const zMin = Math.max(0, near.z - reach);
      const zMax = Math.min(world.sizeZ - 1, near.z + reach);
      for (let z = zMin; z <= zMax; z++) {
        for (let x = xMin; x <= xMax; x++) {
          const prop = sim.props.at(x, z);
          if (!prop || !matchesDesign(prop.design) || sim.props.growth(prop, sim.tick) >= 1) {
            continue;
          }
          if (!hasEnoughLight(x, z)) continue;
          sim.props.set(x, z, { ...prop, planted: prop.planted - deltaTicks });
          grownCount++;
        }
      }
    } else {
      for (const [key, prop] of sim.props.map) {
        if (!matchesDesign(prop.design) || sim.props.growth(prop, sim.tick) >= 1) continue;
        const x = key % sizeX;
        const z = Math.floor(key / sizeX);
        if (!hasEnoughLight(x, z)) continue;
        sim.props.set(x, z, { ...prop, planted: prop.planted - deltaTicks });
        grownCount++;
      }
    }
    if (usesBounty) sim.village.spend(Math.ceil(hours * grownCount));
    if (!grownCount) {
      return `no growing ${design.name} ${near ? "nearby" : "anywhere"}${
        minLight !== undefined ? " in the light" : ""
      }`;
    }
  }

  private spreadFrom(
    key: number,
    designId: number,
    info: NonNullable<ReturnType<typeof plantInfo>>,
  ): number | string {
    const sim = this.sim;
    const world = sim.world;
    const sizeX = world.sizeX;
    const sourceX = key % sizeX;
    const sourceZ = Math.floor(key / sizeX);
    const order = this.neighbourOrder;
    for (let i = 0; i < order.length; i++) order[i] = i;
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(hash2(sourceX + designId, sourceZ, sim.tick * 8 + i) * (i + 1));
      const tmp = order[i];
      order[i] = order[j];
      order[j] = tmp;
    }
    let crowded = false;
    let blockingVillager = "";
    for (const index of order) {
      const [dx, dz] = SPREAD_NEIGHBOURS[index];
      const x = sourceX + dx;
      const z = sourceZ + dz;
      const y = world.heightAt(x, z);
      if (y < 0) continue;
      const colKey = z * sizeX + x;
      if (sim.props.at(x, z) || sim.crops.has(colKey) || world.objectAt[colKey]) continue;
      const ground = sim.blocks.name(world.get(x, y, z));
      if (habitatRefusal(world, info, x, z, ground)) continue;
      if (info.solid) {
        const villager = sim.agents.find((agent) =>
          Math.floor(agent.x) === x && Math.floor(agent.z) === z
        );
        if (villager) {
          blockingVillager = villager.name;
          continue;
        }
      }
      if (this.isCrowded(x, z, designId)) {
        crowded = true;
        continue;
      }
      sim.props.set(x, z, { design: designId, planted: GROWN, grow: 0 });
      return colKey;
    }
    const name = info.entry.name;
    if (crowded) return `${name} is too crowded to spread`;
    if (blockingVillager) return `${blockingVillager} is standing there`;
    return `${name} had no free neighbour`;
  }

  private isCrowded(x: number, z: number, designId: number): boolean {
    const sim = this.sim;
    let sameNeighbors = 0;
    for (const [dx, dz] of SPREAD_NEIGHBOURS) {
      const prop = sim.props.at(x + dx, z + dz);
      if (!prop) continue;
      const source = sim.catalog.get(prop.design);
      const live = source && sim.catalog.current(source);
      if (live?.id === designId && ++sameNeighbors >= RULE_LIMITS.crowd) return true;
    }
    return false;
  }
}

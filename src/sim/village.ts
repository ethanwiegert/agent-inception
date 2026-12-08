import { type DesignContent, type Entry, LEVELS, NATURE } from "./catalog_types.ts";
import { designCost, partCost } from "./objects.ts";
import { plantInfo } from "./props.ts";
import { hash2 } from "./rng.ts";
import type { RuleEvent } from "./rule_schema.ts";
import type { Sim } from "./sim.ts";
import { type Agent, Anim } from "./sim_types.ts";
import { TICK_HZ, TICKS_PER_DAY } from "./time.ts";
import { NEEDS, VILLAGE_LIMITS } from "./tooltypes.ts";
import { costWorth, lockedIn, unlockLevel } from "./worth.ts";

export { NEEDS, VILLAGE_LIMITS };

const TICKS_PER_HOUR = TICKS_PER_DAY / 24;

export const LEVEL_POINTS = [0, 40, 120] as const;

export type ErrandKind = "bring" | "build" | "harvest" | "catch" | "plant" | "sleep" | "light";

export interface Errand {
  id: number;
  kind: ErrandKind;
  what: string;
  count: number;
  done: number;
  taker: string | null;
  posted: number;
  until: number;
  points: number;
}

export interface VillageSave {
  life: boolean;
  points: number;
  level: number;
  built: number[];
  borrowed: string[];
  errands: Errand[];
  serial: number;
  nextPost: number;
  bounty: number;
  bountyDay: number;
}

export interface VillageStatus {
  life: boolean;
  level: string;
  points: number;
  next: number | null;
  errands: string[];
  needs: [number, number, number][];
}

const BRING_TARGETS: [string, number, number][] = [
  ["wheat", 4, 4],
  ["log", 3, 4],
  ["planks", 8, 4],
  ["stone", 4, 4],
  ["cobble", 4, 5],
  ["berries", 6, 4],
  ["wool", 2, 6],
  ["egg", 2, 5],
  ["milk", 2, 5],
  ["clay", 4, 4],
  ["bread", 2, 6],
  ["brick", 4, 5],
];

const BUILD_TARGETS = [
  "stone bench",
  "garden gate",
  "hand cart",
  "windmill",
  "torch",
  "campfire",
  "lantern post",
  "signal lever",
  "pressure plate",
  "bed",
  "oven",
];

export class Village {
  life = true;
  points = 0;
  level = 0;
  built = new Set<number>();
  borrowed = new Set<string>();
  errands: Errand[] = [];
  serial = 0;
  nextPost = 0;
  bounty: number = VILLAGE_LIMITS.bounty;
  bountyDay = 0;
  version = 0;

  constructor(private readonly sim: Sim) {}

  get levelName(): string {
    return LEVELS[this.level];
  }

  get nextAt(): number | null {
    return LEVEL_POINTS[this.level + 1] ?? null;
  }

  levelText(): string {
    const next = this.nextAt;
    const pts = Math.floor(this.points * 100) / 100;
    return `a ${this.levelName}` +
      (next === null
        ? `, ${pts} points, as big as it grows`
        : `, ${pts} of ${next} points to a ${LEVELS[this.level + 1]}`);
  }

  setLife(on: boolean) {
    if (this.life === on) return;
    this.life = on;
    this.version++;
    const text = on
      ? "Village Life is on again: needs count, the village level's Unlocks apply and errands " +
        "are posted."
      : "The world is a Sandbox now: needs pause, everything is unlocked and no errands are " +
        "posted.";
    for (const agent of this.sim.agents) {
      agent.notes.push(`A spectator switched the world: ${text}`);
      agent.pace = 1;
    }
    this.sim.events.push({ type: "village", agent: 0, text });
    if (on) this.nextPost = Math.min(this.nextPost, this.sim.tick);
  }

  locked(entry: Entry): string[] {
    return this.life ? lockedIn(this.sim.catalog, entry, this.level) : [];
  }

  lockedText(entry: Entry): string | void {
    const names = this.locked(entry);
    if (!names.length) return;
    const catalog = this.sim.catalog;
    const levelOf = (name: string) => `a ${LEVELS[unlockLevel(catalog, catalog.byName(name)!)]}`;
    const head = names.length === 1 && names[0] === entry.name
      ? `${entry.name} unlocks once the village has grown into ${levelOf(entry.name)}`
      : `"${entry.name}" needs ${
        names.map((name) => `${name} (unlocks at ${levelOf(name)})`).join(", ")
      }`;
    return `${head}. The village is ${this.levelText()}; it grows with errands, harvests and ` +
      "the first build of each Design. (In a spectator's Sandbox everything is unlocked.)";
  }

  bountyLeft(): number {
    this.refreshBounty();
    return this.bounty;
  }

  spend(amount: number): boolean {
    this.refreshBounty();
    if (this.bounty <= 0) return false;
    this.bounty = Math.max(0, this.bounty - amount);
    return true;
  }

  private refreshBounty() {
    const day = Math.floor(this.sim.tick / TICKS_PER_DAY);
    if (day !== this.bountyDay) {
      this.bountyDay = day;
      this.bounty = VILLAGE_LIMITS.bounty;
    }
  }

  step() {
    const sim = this.sim;
    if (sim.tick % TICK_HZ) return;
    for (const agent of sim.agents) this.updateNeeds(agent, TICK_HZ);
    if (!this.life) return;
    for (const errand of [...this.errands]) {
      if (sim.tick >= errand.until) this.lapse(errand);
      else if (errand.kind === "light" && errand.taker) this.checkLightErrand(errand);
    }
    const openCount = this.errands.filter((errand) => !errand.taker).length;
    if (
      openCount < VILLAGE_LIMITS.errands &&
      this.errands.length < VILLAGE_LIMITS.board &&
      sim.tick >= this.nextPost
    ) {
      this.nextPost = sim.tick + (this.postErrand() ? TICK_HZ : VILLAGE_LIMITS.gap);
    }
  }

  private updateNeeds(agent: Agent, ticks: number) {
    const sim = this.sim;
    if (!this.life) {
      agent.pace = 1;
      return;
    }
    const active = agent.queue.length > 0 || sim.tick - agent.lastActive < NEEDS.away;
    if (active) {
      const days = ticks / TICKS_PER_DAY;
      const prevFed = agent.fed;
      const prevRested = agent.rested;
      const busy = agent.anim !== Anim.Idle && agent.anim !== Anim.Sleep && agent.anim !== Anim.Eat;
      agent.fed = Math.max(0, agent.fed - NEEDS.hunger * days);
      if (agent.sleeping === undefined) {
        agent.rested = Math.max(0, agent.rested - (NEEDS.tire + (busy ? NEEDS.work : 0)) * days);
      }
      this.warnNeed(agent, prevFed, agent.fed, "hungry", "eat something you carry (eat)");
      this.warnNeed(
        agent,
        prevRested,
        agent.rested,
        "tired",
        "sleep at night, best in a bed (sleep)",
      );
    }
    agent.pace = (agent.fed < NEEDS.low ? NEEDS.slow : 1) *
      (agent.rested < NEEDS.low ? NEEDS.slow : 1);
  }

  private warnNeed(agent: Agent, before: number, now: number, feeling: string, fix: string) {
    for (const threshold of [NEEDS.low, 0.1, 0]) {
      if (before > threshold && now <= threshold) {
        agent.notes.push(
          now <= 0
            ? `You're as ${feeling} as can be: everything takes longer until you ${fix}.`
            : `You're getting ${feeling} (${pct(now)}): ${fix}.` +
              (threshold === NEEDS.low ? " Until then you walk and work slower." : ""),
        );
      }
    }
  }

  onEvent(event: RuleEvent, agent: Agent | null, what: string) {
    if (!this.life || !agent) return;
    const catalog = this.sim.catalog;
    if (event === "harvested") this.credit(VILLAGE_LIMITS.harvest);
    if (event === "built") {
      const named = catalog.byName(what);
      const current = named && catalog.current(named);
      if (current?.kind === "design") this.creditBuiltDesign(agent, current);
    }
    for (const errand of this.errands) {
      if (errand.taker !== agent.name) continue;
      let delta = 0;
      if (errand.kind === "harvest" && event === "harvested") {
        delta = 1;
      } else if (errand.kind === "catch" && event === "caught") {
        delta = 1;
      } else if (errand.kind === "sleep" && event === "slept" && what === "bed") {
        delta = 1;
      } else if (errand.kind === "plant" && event === "planted") {
        const design = catalog.byName(what);
        if (design && plantInfo(catalog, design.id)?.solid) delta = 1;
      } else if (errand.kind === "build" && event === "built") {
        const want = catalog.byName(errand.what);
        const got = catalog.byName(what);
        if (
          want && got &&
          (catalog.current(want) ?? want).id === (catalog.current(got) ?? got).id
        ) {
          delta = 1;
        }
      }
      if (delta) this.advanceErrand(agent, errand, delta);
    }
  }

  private creditBuiltDesign(agent: Agent, design: Entry) {
    const catalog = this.sim.catalog;
    if (!this.built.has(design.id)) {
      this.built.add(design.id);
      const cost = designCost(design.content as DesignContent);
      const pts = Math.min(VILLAGE_LIMITS.firstBuild, costWorth(catalog, cost));
      this.credit(pts);
      agent.notes.push(
        `First "${design.name}" in the village: +${
          roundTenth(pts)
        } points. The village is ${this.levelText()}.`,
      );
    }
    const shareKey = `${design.id}:${agent.name}`;
    if (
      design.author !== NATURE && design.author !== agent.name && !this.borrowed.has(shareKey)
    ) {
      this.borrowed.add(shareKey);
      this.credit(VILLAGE_LIMITS.borrowed);
      agent.notes.push(
        `You built ${design.author}'s "${design.name}": +${VILLAGE_LIMITS.borrowed} points for sharing.`,
      );
      this.sim.agents.find((a) => a.name === design.author)?.notes.push(
        `${agent.name} built your "${design.name}" Design.`,
      );
    }
  }

  credit(points: number) {
    if (!this.life || points <= 0) return;
    this.points += points;
    this.version++;
    while (this.nextAt !== null && this.points >= this.nextAt - 1e-9) {
      this.level++;
      const catalog = this.sim.catalog;
      const unlocked = catalog.entries
        .filter((entry) =>
          entry && (entry.kind === "part" || entry.kind === "material") &&
          entry.author === NATURE && !entry.retired &&
          unlockLevel(catalog, entry) === this.level
        )
        .map((entry) => entry.name);
      const text = `The village has grown into a ${this.levelName}!` +
        (unlocked.length ? ` Unlocked: ${unlocked.join(", ")}.` : "");
      for (const agent of this.sim.agents) agent.notes.push(text);
      this.sim.events.push({ type: "village", agent: 0, text });
    }
  }

  private postErrand(): boolean {
    const sim = this.sim;
    const catalog = sim.catalog;
    for (let attempt = 0; attempt < 8; attempt++) {
      const id = ++this.serial;
      const roll = (salt: number) => hash2(id, salt, sim.seed ^ 0x2e11a);
      const weights: [ErrandKind, number][] = [
        ["bring", 3],
        ["build", 2],
        ["harvest", 1],
        ["catch", 1],
        ["plant", 1],
        ["sleep", 1],
      ];
      const lamp = catalog.byName("lamp");
      if (lamp && unlockLevel(catalog, lamp) <= this.level) weights.push(["light", 1]);
      const totalWeight = weights.reduce((sum, [, weight]) => sum + weight, 0);
      let cursor = roll(0) * totalWeight;
      let kind: ErrandKind = "bring";
      for (const [candidate, weight] of weights) {
        if ((cursor -= weight) < 0) {
          kind = candidate;
          break;
        }
      }
      const errand: Errand = {
        id,
        kind,
        what: "",
        count: 1,
        done: 0,
        taker: null,
        posted: sim.tick,
        until: sim.tick + VILLAGE_LIMITS.posted,
        points: 4,
      };
      const isAvailable = (entry: Entry | undefined) =>
        entry && catalog.current(entry)?.id === entry.id &&
          unlockLevel(catalog, entry) <= this.level
          ? entry
          : undefined;
      if (kind === "bring") {
        const pool = BRING_TARGETS.filter(([name]) => isAvailable(catalog.byName(name)));
        if (!pool.length) continue;
        const [name, count, pts] = pool[Math.floor(roll(1) * pool.length)];
        errand.what = name;
        errand.count = count;
        errand.points = pts;
      } else if (kind === "build") {
        const villagerDesigns = catalog.entries.filter((entry) => {
          if (!entry || entry.kind !== "design" || entry.author === NATURE) return false;
          const design = entry.content as DesignContent;
          return !design.habitat && !design.parts.some((p) => p.role) && !!isAvailable(entry);
        });
        const natureDesigns = BUILD_TARGETS
          .map((name) => isAvailable(catalog.byName(name)))
          .filter((entry): entry is Entry => !!entry);
        const pool = villagerDesigns.length && roll(2) < 0.4 ? villagerDesigns : natureDesigns;
        if (!pool.length) continue;
        const chosen = pool[Math.floor(roll(1) * pool.length)];
        const content = chosen.content as DesignContent;
        const cells = (content.blocks?.layers ?? []).flat().join("").replace(/[. ]/g, "").length;
        errand.what = chosen.name;
        errand.points = 5 +
          Math.min(5, Math.round(costWorth(catalog, partCost(content)) + cells / 8));
      } else if (kind === "harvest") {
        errand.count = 4 + Math.floor(roll(1) * 3) * 2;
        errand.points = 5;
      } else if (kind === "catch") {
        errand.count = 1 + Math.floor(roll(1) * 3);
        errand.points = 5;
      } else if (kind === "plant") {
        errand.count = 2;
        errand.points = 4;
      } else if (kind === "light") {
        errand.points = 6;
      }
      if (this.errands.some((other) => other.kind === errand.kind && other.what === errand.what)) {
        continue;
      }
      this.errands.push(errand);
      this.version++;
      return true;
    }
    return false;
  }

  text(errand: Errand, short = false): string {
    const catalog = this.sim.catalog;
    const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    switch (errand.kind) {
      case "bring":
        return `Bring ${errand.count} ${errand.what} for the village store${
          short ? "" : " (errands give)"
        }`;
      case "build": {
        const entry = catalog.byName(errand.what);
        const author = entry && entry.author !== NATURE ? ` (${entry.author}'s Design)` : "";
        return `Build a "${errand.what}"${author}`;
      }
      case "harvest":
        return `Harvest ${plural(errand.count, "ripe crop", "ripe crops")}`;
      case "catch":
        return `Catch ${plural(errand.count, "fish", "fish")}`;
      case "plant":
        return `Plant ${plural(errand.count, "tree", "trees")} (saplings)`;
      case "sleep":
        return `Sleep a night in a bed${short ? "" : " (an hour or more)"}`;
      case "light":
        return "Stand in lamplight at night" +
          (short ? "" : " (light above 0.4 between 20:00 and 05:00)");
    }
  }

  line(errand: Errand, viewer: Agent | null): string {
    const hoursLeft = (Math.max(0, errand.until - this.sim.tick) / TICKS_PER_DAY) * 24;
    const time = hoursLeft >= 1
      ? `${Math.round(hoursLeft)}h`
      : `${Math.max(1, Math.round(hoursLeft * 60))}m`;
    const holder = errand.taker === null
      ? "open"
      : errand.taker === viewer?.name
      ? "yours"
      : `taken by ${errand.taker}`;
    const progress = errand.count > 1 && errand.taker ? `, ${errand.done}/${errand.count}` : "";
    return `#${errand.id} ${
      this.text(errand)
    }: ${errand.points} points and a loaf of bread (${holder}${progress}, ` +
      `${time} game time left)`;
  }

  take(agent: Agent, errand: Errand): string {
    if (errand.taker === agent.name) throw new Error(`Errand #${errand.id} is already yours.`);
    if (errand.taker) {
      throw new Error(`${errand.taker} took errand #${errand.id}. Pick an open one.`);
    }
    const held = this.errands.filter((other) => other.taker === agent.name);
    if (held.length >= VILLAGE_LIMITS.held) {
      throw new Error(
        `You hold ${held.length} errands already (#${
          held.map((x) => x.id).join(", #")
        }): finish or drop one first.`,
      );
    }
    errand.taker = agent.name;
    errand.until = this.sim.tick + VILLAGE_LIMITS.taken;
    this.version++;
    const how = errand.kind === "bring"
      ? `When you carry ${errand.count} ${errand.what}, call errands with action "give" and id ${errand.id}.`
      : errand.kind === "light"
      ? "It's done the moment you stand in lamplight at night (lamps, torches, campfires)."
      : "What you do from now on counts toward it.";
    return `Errand #${errand.id} is yours: ${this.text(errand)}. ${how} You have a game day.`;
  }

  drop(agent: Agent, errand: Errand): string {
    if (errand.taker !== agent.name) throw new Error(`Errand #${errand.id} isn't yours.`);
    errand.taker = null;
    errand.done = 0;
    errand.until = Math.max(errand.until, this.sim.tick + TICKS_PER_HOUR * 6);
    this.version++;
    return `You put errand #${errand.id} back on the board for someone else.`;
  }

  give(agent: Agent, errand: Errand): string {
    if (errand.taker !== agent.name) {
      throw new Error(`Errand #${errand.id} isn't yours: take it first (errands action "take").`);
    }
    if (errand.kind !== "bring") {
      throw new Error(
        `Errand #${errand.id} isn't a delivery; it counts what you do (${this.text(errand)}).`,
      );
    }
    const have = agent.inventory[errand.what] ?? 0;
    if (have < errand.count) {
      throw new Error(
        `You carry ${have} ${errand.what}; errand #${errand.id} wants ${errand.count}.`,
      );
    }
    agent.inventory[errand.what] -= errand.count;
    this.advanceErrand(agent, errand, errand.count);
    return `You hand over ${errand.count} ${errand.what}.`;
  }

  private advanceErrand(agent: Agent, errand: Errand, delta: number): string | void {
    errand.done = Math.min(errand.count, errand.done + delta);
    this.version++;
    if (errand.done < errand.count) return;
    this.errands.splice(this.errands.indexOf(errand), 1);
    this.nextPost = Math.max(this.nextPost, this.sim.tick + VILLAGE_LIMITS.gap);
    const bread = this.sim.produce("bread");
    if (bread) agent.inventory[bread] = (agent.inventory[bread] ?? 0) + 1;
    this.credit(errand.points);
    const news = `Errand #${errand.id} done (${this.text(errand, true)}): ` +
      `+${errand.points} points${bread ? ` and a loaf of ${bread}` : ""}. The village is ` +
      `${this.levelText()}.`;
    agent.notes.push(news);
    this.sim.events.push({
      type: "village",
      agent: agent.id,
      text: `finished an errand: ${this.text(errand, true)}`,
    });
    return news;
  }

  private lapse(errand: Errand) {
    this.errands.splice(this.errands.indexOf(errand), 1);
    this.nextPost = Math.max(this.nextPost, this.sim.tick + VILLAGE_LIMITS.gap);
    this.version++;
    const taker = errand.taker ? this.sim.agents.find((a) => a.name === errand.taker) : undefined;
    taker?.notes.push(
      `Errand #${errand.id} (${this.text(errand)}) ran out of time; it's off the board.`,
    );
  }

  private checkLightErrand(errand: Errand) {
    const sim = this.sim;
    const agent = sim.agents.find((candidate) => candidate.name === errand.taker);
    if (!agent) return;
    const hour = sim.timeOfDay() * 24;
    if (hour < 20 && hour >= 5) return;
    const x = Math.floor(agent.x);
    const y = Math.floor(agent.y + 0.05);
    const z = Math.floor(agent.z);
    sim.updateLight();
    if (sim.light.at(x, y, z) > 0.4) this.advanceErrand(agent, errand, 1);
  }

  status(): VillageStatus {
    return {
      life: this.life,
      level: this.levelName,
      points: Math.floor(this.points * 10) / 10,
      next: this.nextAt,
      errands: this.errands.map((errand) =>
        `#${errand.id} ${this.text(errand, true)}${errand.taker ? ` · ${errand.taker}` : ""}`
      ),
      needs: this.sim.agents.map((agent) => [agent.id, agent.fed, agent.rested]),
    };
  }

  save(): VillageSave {
    return structuredClone({
      life: this.life,
      points: this.points,
      level: this.level,
      built: [...this.built],
      borrowed: [...this.borrowed],
      errands: this.errands,
      serial: this.serial,
      nextPost: this.nextPost,
      bounty: this.bounty,
      bountyDay: this.bountyDay,
    });
  }

  load(saved: VillageSave | undefined) {
    if (!saved) return;
    const data = structuredClone(saved);
    this.life = data.life;
    this.points = data.points;
    this.level = data.level;
    this.built = new Set(data.built);
    this.borrowed = new Set(data.borrowed);
    this.errands = data.errands;
    this.serial = data.serial;
    this.nextPost = data.nextPost;
    this.bounty = data.bounty;
    this.bountyDay = data.bountyDay;
  }
}

export const pct = (value: number) => `${Math.round(value * 100)}%`;
const roundTenth = (value: number) => Math.round(value * 10) / 10;

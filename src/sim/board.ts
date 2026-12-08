import type { Agent } from "./sim_types.ts";
import type { Sim } from "./sim.ts";
import { plainText } from "./text.ts";
import { TICK_HZ, TICKS_PER_DAY } from "./time.ts";

const TICKS_PER_HOUR = TICKS_PER_DAY / 24;

export const BOARD_LIMITS = {
  text: 140,
  open: 12,
  replies: 8,
  perVillager: 2,
  posted: TICKS_PER_DAY * 3,
  kept: TICKS_PER_DAY,
} as const;

export interface Reply {
  by: string;
  text: string;
  tick: number;
  hidden?: true;
}

export interface Wish {
  id: number;
  text: string;
  for: string | null;
  posted: number;
  until: number;
  replies: Reply[];
  done: { by: string; note: string; tick: number } | null;
}

export interface BoardSave {
  wishes: Wish[];
  serial: number;
}

export function cleanText(raw: unknown, what: string, optional = false): string {
  if (raw === undefined && optional) return "";
  if (raw === undefined) throw new Error(`${what} is missing: pass it as text.`);
  if (typeof raw !== "string") throw new Error(`${what} is a string of text.`);
  const text = plainText(raw);
  if (!text && !optional) throw new Error(`${what} is empty.`);
  if (text.length > BOARD_LIMITS.text) {
    throw new Error(`${what} is ${text.length} characters; at most ${BOARD_LIMITS.text}.`);
  }
  return text;
}

export class Board {
  wishes: Wish[] = [];
  serial = 0;
  version = 0;

  constructor(private readonly sim: Sim) {}

  get open(): Wish[] {
    return this.wishes.filter((wish) => !wish.done);
  }

  pin(raw: unknown, forName: string | null = null): Wish {
    const sim = this.sim;
    const text = cleanText(raw, "A Wish");
    let target: Agent | null = null;
    if (forName !== null && forName !== "") {
      const lowered = String(forName).toLowerCase();
      target = sim.agents.find((agent) => agent.name.toLowerCase() === lowered) ?? null;
      if (!target) throw new Error(`No villager is called ${forName}.`);
    }
    if (this.open.length >= BOARD_LIMITS.open) {
      throw new Error(
        `The board holds ${BOARD_LIMITS.open} open Wishes; unpin one or wait for one to be done.`,
      );
    }
    const wish: Wish = {
      id: ++this.serial,
      text,
      for: target?.name ?? null,
      posted: sim.tick,
      until: sim.tick + BOARD_LIMITS.posted,
      replies: [],
      done: null,
    };
    this.wishes.push(wish);
    this.version++;
    const note = `A spectator pinned a Wish on the Notice Board${target ? " for you" : ""}: ` +
      `#${wish.id} “${text}” (board to read and reply; a Wish is never an order).`;
    for (const agent of target ? [target] : sim.agents) agent.notes.push(note);
    sim.events.push({
      type: "board",
      agent: 0,
      wish: wish.id,
      text: `pinned #${wish.id}${target ? ` for ${target.name}` : ""}: “${text}”`,
    });
    return wish;
  }

  hideReply(id: number, index: number, hidden = true): boolean {
    const reply = this.wishes.find((wish) => wish.id === id)?.replies[index];
    if (!reply) return false;
    if (hidden) reply.hidden = true;
    else delete reply.hidden;
    this.version++;
    return true;
  }

  unpin(id: number): boolean {
    const index = this.wishes.findIndex((wish) => wish.id === id);
    if (index < 0) return false;
    this.wishes.splice(index, 1);
    this.version++;
    return true;
  }

  find(id: unknown): Wish {
    const parsed = typeof id === "number" || (typeof id === "string" && id.trim())
      ? Number(id)
      : NaN;
    if (!Number.isInteger(parsed)) throw new Error("id is the Wish's number, as board lists it.");
    const wish = this.wishes.find((entry) => entry.id === parsed);
    if (!wish) {
      throw new Error(
        `There's no Wish #${parsed} on the board${this.wishes.length ? "" : " (it's empty)"}.`,
      );
    }
    return wish;
  }

  reply(agent: Agent, id: unknown, raw: unknown): string {
    const wish = this.find(id);
    const text = cleanText(raw, "Your reply");
    if (wish.done) throw new Error(`Wish #${wish.id} is done already (by ${wish.done.by}).`);
    if (wish.replies.length >= BOARD_LIMITS.replies) {
      throw new Error(`Wish #${wish.id} has ${BOARD_LIMITS.replies} replies, as many as it holds.`);
    }
    const existingByVillager = wish.replies.filter((reply) => reply.by === agent.name).length;
    if (existingByVillager >= BOARD_LIMITS.perVillager) {
      throw new Error(
        `You've replied to #${wish.id} ${existingByVillager} times, the most one villager may. Mark it done ` +
          "when it is, or leave it.",
      );
    }
    wish.replies.push({ by: agent.name, text, tick: this.sim.tick });
    this.version++;
    this.sim.events.push({
      type: "board",
      agent: agent.id,
      wish: wish.id,
      text: `replied to #${wish.id}: “${text}”`,
    });
    return `You replied to Wish #${wish.id}. Spectators see it on the board and over your head.`;
  }

  done(agent: Agent, id: unknown, raw: unknown): string {
    const wish = this.find(id);
    const note = cleanText(raw, "Your note", true);
    if (wish.done) throw new Error(`Wish #${wish.id} is done already (by ${wish.done.by}).`);
    if (wish.for && wish.for !== agent.name) {
      throw new Error(
        `Wish #${wish.id} is meant for ${wish.for}; only they mark it done. Reply instead.`,
      );
    }
    wish.done = { by: agent.name, note, tick: this.sim.tick };
    wish.until = this.sim.tick + BOARD_LIMITS.kept;
    this.version++;
    this.sim.events.push({
      type: "board",
      agent: agent.id,
      wish: wish.id,
      text: `marked #${wish.id} done${note ? `: “${note}”` : ""}`,
    });
    return `Wish #${wish.id} is marked done. It stays on the board a game day so spectators ` +
      "see it. (Wishes earn nothing; this one was for the people watching.)";
  }

  step() {
    const sim = this.sim;
    if (sim.tick % TICK_HZ !== 0 || !this.wishes.length) return;
    const before = this.wishes.length;
    this.wishes = this.wishes.filter((wish) => wish.until > sim.tick);
    if (this.wishes.length !== before) this.version++;
  }

  line(wish: Wish, viewer: Agent): string {
    const recipient = wish.for
      ? (wish.for === viewer.name ? "for you" : `for ${wish.for}`)
      : "for anyone";
    const hoursAgo = Math.floor((this.sim.tick - wish.posted) / TICKS_PER_HOUR);
    const when = hoursAgo < 1
      ? "just now"
      : `${hoursAgo} game hour${hoursAgo === 1 ? "" : "s"} ago`;
    let text = `#${wish.id} ${recipient}, ${when}: “${wish.text}”`;
    if (wish.done) {
      return text + ` — done by ${wish.done.by}${wish.done.note ? `: “${wish.done.note}”` : ""}`;
    }
    for (const reply of wish.replies) {
      if (!reply.hidden) text += `\n    ${reply.by}: “${reply.text}”`;
    }
    return text;
  }

  text(viewer: Agent): string {
    if (!this.wishes.length) {
      return "The Notice Board is empty: no spectator has pinned a Wish. They may at any time.";
    }
    const rank = (wish: Wish) => (wish.done ? 2 : wish.for === viewer.name ? 0 : 1);
    const sorted = [...this.wishes].sort((a, b) => rank(a) - rank(b) || b.id - a.id);
    const openCount = this.open.length;
    return `Notice Board: ${openCount} open Wish${openCount === 1 ? "" : "es"} from spectators. ` +
      "A Wish is a suggestion, never an order: take it up if you like it, reply, or leave it.\n" +
      sorted.map((wish) => this.line(wish, viewer)).join("\n");
  }

  lookText(viewer: Agent): string {
    const relevant = this.open.filter((wish) => !wish.for || wish.for === viewer.name);
    if (!relevant.length) return "";
    const directedCount = relevant.filter((wish) => wish.for === viewer.name).length;
    const newest = [...relevant]
      .sort((a, b) => Number(b.for === viewer.name) - Number(a.for === viewer.name) || b.id - a.id)
      .slice(0, 2);
    return `Notice Board: ${relevant.length} Wish${
      relevant.length === 1 ? "" : "es"
    } from spectators` +
      (directedCount ? ` (${directedCount} for you)` : "") +
      ", e.g. " +
      newest.map((wish) => `#${wish.id} “${wish.text}”`).join(", ") +
      " (board; never orders).";
  }

  save(): BoardSave {
    return structuredClone({ wishes: this.wishes, serial: this.serial });
  }

  load(saved: BoardSave | undefined) {
    if (!saved) return;
    const cloned = structuredClone(saved);
    this.wishes = cloned.wishes;
    this.serial = cloned.serial;
  }
}

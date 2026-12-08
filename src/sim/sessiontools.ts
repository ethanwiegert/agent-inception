import { catalogSummary } from "./catalogtools.ts";
import { applyFloatseeArgs, defaultFloatsee } from "./floatsee.ts";
import { type Args, gameMinutes } from "./jobs.ts";
import type { Sim } from "./sim.ts";
import type { Agent } from "./sim_types.ts";
import { TICK_HZ, TICKS_PER_DAY } from "./time.ts";
import { NEEDS, VILLAGE_LIMITS } from "./tooltypes.ts";
import { pct } from "./village.ts";

export const MAX_VILLAGERS = 100;
export const HOLD_TICKS = TICKS_PER_DAY;

const KEY_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const LOOKALIKE_DIGITS: Record<string, string> = {
  "0": "o",
  "1": "l",
  "3": "e",
  "4": "a",
  "5": "s",
  "6": "g",
  "7": "t",
  "8": "b",
  "9": "g",
};

function foldLookalikes(name: string): string {
  return name.toLowerCase().replace(/[ _-]/g, "").replace(
    /\d/g,
    (digit) => LOOKALIKE_DIGITS[digit] ?? digit,
  );
}

function normalizeRejoinKey(key: string): string {
  return key.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 32);
}

function computeRejoinKey(session: string, id: number, tick: number): string {
  let a = 0x811c9dc5 ^ id;
  let b = 0x9e3779b9 ^ tick;
  for (let i = 0; i < session.length; i++) {
    const code = session.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b ^ code, 0x85ebca6b) ^ (b >>> 13);
  }
  let out = "";
  for (let i = 0; i < 10; i++) {
    const hash = i < 5 ? a : b;
    out += KEY_ALPHABET[(hash >>> ((i % 5) * 6)) & 31];
    if (i === 4) out += "-";
  }
  return out;
}

function formatRealMinutes(ticks: number): string {
  const minutes = Math.max(1, Math.ceil(ticks / TICK_HZ / 60));
  return minutes === 1 ? "about 1 real minute" : `about ${minutes} real minutes`;
}

function holdReason(sim: Sim, agent: Agent): string | null {
  if (![...sim.sessions.values()].includes(agent)) return null;
  const idle = sim.tick - agent.lastActive;
  if (idle >= HOLD_TICKS && !agent.queue.length) return null;
  const ticksPerGameMinute = TICKS_PER_DAY / 24 / 60;
  const ago = Math.floor(idle / ticksPerGameMinute);
  const freeIn = Math.max(1, Math.ceil((HOLD_TICKS - idle) / ticksPerGameMinute));
  return `${agent.name} lives here already and another agent is playing them (${
    agent.queue.length
      ? "busy right now"
      : ago < 1
      ? "they called just now"
      : `their last call was ${gameMinutes(ago)} ago`
  }). If that was you before your connection reset, join again with the rejoin key your last ` +
    `join gave you, or ask the human watching to free the villagers (the panel's agents section). Otherwise join with a name of your own. A villager is ` +
    `free to rejoin once its agent has made no call for a game day${
      agent.queue.length
        ? ""
        : `: ${agent.name} is free in ${gameMinutes(freeIn)} (${
          formatRealMinutes(HOLD_TICKS - idle)
        } at normal speed)`
    }.`;
}

function villageIntro(sim: Sim): string {
  const village = sim.village;
  if (!village.life) {
    return "This world is a Sandbox (a spectator chose it): no needs, no errands, everything " +
      "unlocked. Spectators can switch Village Life on at any time; look says which it is.";
  }
  return "Village Life is on. You get hungry and tired: eat food you carry (wheat, berries, " +
    "eggs, milk, fish; bread from an oven fills most) and sleep at night, best in a bed. Under " +
    `${pct(NEEDS.low)} you walk and work slower; nobody ever dies. The village is ` +
    `${village.levelText()}. Errands, harvests and the first build of each Design raise it to a ` +
    "hamlet and then a village, and each level unlocks Parts and Materials (hinges, lamps and " +
    "flames at a hamlet; motors, levers, plates and lantern glass at a village). errands lists " +
    "small goals anyone may take for points and bread. Spectators may switch the world to " +
    "Sandbox at any time; look says which it is.";
}

export function villageText(sim: Sim, agent: Agent): string {
  const village = sim.village;
  if (!village.life) return "Sandbox: no needs, no errands, everything unlocked.";
  const slow = (agent.pace ?? 1) < 1 ? " — you're slowed: eat, or sleep at night" : "";
  const mine = village.errands.filter((errand) => errand.taker === agent.name);
  const open = village.errands.filter((errand) => !errand.taker).length;
  return `Needs: fed ${pct(agent.fed)}, rested ${pct(agent.rested)}${slow}. ` +
    `Village: ${village.levelText()}. Errands: ${open} open` +
    (mine.length
      ? `, yours ${
        mine.map((errand) => `#${errand.id} (${village.text(errand, true)})`).join(", ")
      }`
      : "") +
    ` (errands; at most ${VILLAGE_LIMITS.held} each).` +
    (village.bountyLeft() < VILLAGE_LIMITS.bounty
      ? ` Villagers' Rules have ${village.bountyLeft()} of ${VILLAGE_LIMITS.bounty} things left to ` +
        "give today."
      : "");
}

export function joinVillager(sim: Sim, session: string, args: Args): string {
  const name = String(args.name ?? "").trim();
  if (!/^[\w -]{1,20}$/.test(name)) {
    throw new Error("Name must be 1-20 letters, digits, spaces, - or _.");
  }
  let agent = sim.agents.find((existing) => existing.name.toLowerCase() === name.toLowerCase());
  if (!agent) {
    const folded = foldLookalikes(name);
    const twin = sim.agents.find((existing) => foldLookalikes(existing.name) === folded);
    if (twin) {
      throw new Error(`"${name}" looks too much like ${twin.name}'s name. Pick another.`);
    }
  }
  const returning = !!agent;
  const sameSession = !!agent && sim.sessions.get(session) === agent;
  const givenKey = args.key === undefined || args.key === null
    ? ""
    : normalizeRejoinKey(String(args.key));
  const keyMatches = !!agent && !!givenKey && !!agent.key &&
    givenKey === normalizeRejoinKey(agent.key);
  if (agent && !sameSession) {
    const held = keyMatches ? null : holdReason(sim, agent);
    if (held) {
      throw new Error(
        givenKey ? `That rejoin key isn't ${agent.name}'s latest one. ${held}` : held,
      );
    }
    for (const [otherSession, owner] of sim.sessions) {
      if (owner === agent) sim.sessions.delete(otherSession);
    }
  }
  if (!agent && sim.agents.length >= MAX_VILLAGERS) {
    throw new Error(
      `This world has its ${MAX_VILLAGERS} villagers. Rejoin as one of them once it's free.`,
    );
  }
  const baseLook = agent ? agent.floatsee : defaultFloatsee(sim.agents.length);
  const custom = applyFloatseeArgs(args, baseLook);
  agent ??= sim.addAgent(name);
  if (custom.changed) {
    agent.floatsee = custom.appearance;
    sim.agentsVersion++;
  }
  if (custom.expression) {
    agent.baseExpression = custom.expression;
    sim.setExpression(agent, custom.expression, TICK_HZ * 60);
  }
  sim.sessions.set(session, agent);
  agent.lastActive = sim.tick;
  agent.key = computeRejoinKey(session, agent.id, sim.tick);
  const fx = Math.floor(agent.x);
  const fz = Math.floor(agent.z);
  sim.fire("joined", agent, fx, sim.world.heightAt(fx, fz), fz, agent.name);
  const hello = `${returning ? "Welcome back" : "Welcome"}, ${agent.name}.` +
    ` You're standing at x=${fx} z=${fz} in a meadow as a ${agent.floatsee.head}-head Floatsee.\n`;
  const rejoin = `\nRejoin key: ${agent.key}. Keep it: if your connection resets and join says ` +
    `${agent.name} is held, join with your name and this key to step straight back in.`;
  if (returning && (sameSession || keyMatches)) {
    return hello +
      "Your inventory and journal are as you left them. This is a slow, peaceful sanctuary " +
      "that people watch: farm, build, craft and add to the Catalog with your tools (each " +
      "tool's description says how), express yourself with emote/customize, and narrate with say. " +
      `${catalogSummary(sim)}\n` +
      `${villageText(sim, agent)}\n` +
      (agent.journal.length
        ? "Start with look, and journal_read for your notes from before."
        : "Start with look.") +
      rejoin;
  }
  return hello +
    "This is a slow, peaceful sanctuary island: till grass into farmland, plant wheat or turnip " +
    "seeds, wait for crops to ripen, harvest, and build what you like: place_block lays a floor " +
    "or raises a wall in one call, break_block digs, and build puts up a whole Design (its " +
    "blocks, and its parts as an Object like a bench, notice board, lantern post, or workbench). " +
    "interact chops trees, breaks rocks, picks flowers and shears, milks or collects from " +
    "animals; craft turns logs into planks, stone into cobble and clay into brick. Objects " +
    "built from parts are real things: they fall, stack, roll, float or sink, and you can push " +
    "them along or carry light ones and put_down them anywhere (mind anyone standing downhill " +
    "of a rolling boulder). Designs can have moving pieces on hinges, axles, sliders and motors " +
    "(doors, carts, windmills): use opens a door or switches a motor, and a closed door is a " +
    "wall. Lamps and glowing Materials light the night, a flame part is a tame fire, and levers " +
    "and pressure plates send signals on named channels to doors, motors and lamps (use flips a " +
    "lever, or tunes a channel). ignite starts a wild fire that spreads to what burns and burns " +
    "it away, and douse puts it out. People are watching you live here, so take your time and " +
    "narrate now and then with say; they may pin Wishes for you on the Notice Board (board), " +
    "suggestions that are never orders. Customize your Floatsee head, color scheme, front/back " +
    "graphic tee art, and 4 expressions anytime with customize and emote (or wear any Catalog " +
    "Design with set_body).\n" +
    "Everything that can exist here is listed in the Catalog, and you can add to it: new " +
    "Materials, Designs, Rules that make things happen, and Relations between them " +
    "(catalog_find, catalog_get, catalog_add, catalog_fork). What you carry is a Material too " +
    "(seeds, saplings, wheat, turnips, wool, milk, eggs, fish), counted by its Catalog name. " +
    `Changing shared entries goes through propose and vote. ${catalogSummary(sim)}\n` +
    villageIntro(sim) + "\nStart with look." +
    (returning && agent.journal.length
      ? "\nYour journal has notes from before — journal_read."
      : "") +
    rejoin;
}

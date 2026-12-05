import { SPECIES } from "./animals.ts";
import { FISH, FISH_REGROW, waterHabitat } from "./fish.ts";
import {
  an,
  angleDiff,
  areaArgs,
  type Args,
  clock,
  gameMinutes,
  give,
  type Handler,
  inventoryText,
  MAX_AREA,
  num,
  reach,
  solidProp,
  turn,
  walk,
  work,
} from "./jobs.ts";
import { BUILD_HANDLERS, BUILD_TOOL_DEFS } from "./buildtools.ts";
import { MAKE_HANDLERS, MAKE_TOOL_DEFS } from "./maketools.ts";
import { BODY_HANDLERS, BODY_TOOL_DEFS, CARRY_MAX, kg, PUSH_MAX } from "./bodytools.ts";
import { steerJob, VEHICLE_HANDLERS, VEHICLE_TOOL_DEFS } from "./vehicletools.ts";
import { CATALOG_HANDLERS, CATALOG_TOOL_DEFS, catalogSummary } from "./catalogtools.ts";
import { JOINT_HANDLERS, JOINT_TOOL_DEFS, mechanismsText } from "./jointtools.ts";
import { FIRE_HANDLERS, FIRE_TOOL_DEFS, fireText } from "./firetools.ts";
import { VILLAGE_HANDLERS, VILLAGE_TOOL_DEFS } from "./villagetools.ts";
import { BOARD_HANDLERS, BOARD_TOOL_DEFS } from "./boardtools.ts";
import { NEEDS, pct, VILLAGE_LIMITS } from "./village.ts";
import { octile } from "./path.ts";
import type { DesignContent, Entry, RelationContent } from "./catalog.ts";
import { partBounds } from "./objects.ts";
import { habitatRefusal, plantInfo } from "./props.ts";
import {
  applyFloatseeArgs,
  COLOR_PRESET_NAMES,
  defaultFloatsee,
  EXPRESSION_PRESETS,
  EXPRESSIONS,
  HEAD_SHAPES,
  parseExpression,
  TEE_PRESETS,
} from "./floatsee.ts";
import { type Agent, Anim, type Job, type Sim, TICK_HZ, TICKS_PER_DAY } from "./sim.ts";
import { Block } from "./world.ts";
import { biomeAt } from "./worldgen.ts";
import { daylight } from "./light.ts";

/**
 * The agent-facing API. Every game action is a tool; definitions are plain
 * JSON schema so the MCP bridge can list them without running the game.
 */
export interface ToolDef {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
  /** Handled by the browser page instead of the sim (needs the renderer). */
  client?: boolean;
}

/** Tools that only read: hosted agents run these without asking their human every time. */
const READ_ONLY = new Set([
  "look",
  "journal_read",
  "screenshot",
  "catalog_find",
  "catalog_get",
  "proposals",
]);
/** Tools that can destroy things in the world for good. */
const DESTRUCTIVE = new Set(["break_block", "terraform", "ignite"]);

/**
 * The tool list as MCP serves it: every TOOL_DEF with its annotations (the world is closed, so
 * nothing reaches outside it). The page sends this to the relay; the dev bridge lists it early.
 */
export function mcpTools() {
  return TOOL_DEFS.map(({ name, description, inputSchema }) => ({
    name,
    description,
    inputSchema,
    annotations: {
      readOnlyHint: READ_ONLY.has(name),
      destructiveHint: DESTRUCTIVE.has(name),
      openWorldHint: false,
    },
  }));
}

/** A body Design fits in this box (x, height, z), in blocks. */
export const BODY_SIZE = [1.2, 2.4, 1.2] as const;
const CAST_RANGE = 4;
const int = (description: string) => ({ type: "integer", description });
const area = {
  x: int("West edge of the area (x grows east)."),
  z: int("North edge of the area (z grows south)."),
  width: { ...int("Tiles along x, default 1."), minimum: 1, maximum: MAX_AREA },
  depth: { ...int("Tiles along z, default 1."), minimum: 1, maximum: MAX_AREA },
};
const areaNote = `Covers width × depth tiles (at most ${MAX_AREA}) starting at (x, z); ` +
  "you walk to each tile yourself. Returns when done.";

const floatseeProps = {
  head: {
    type: "string",
    enum: [...HEAD_SHAPES],
    description: `Floating head shape: ${HEAD_SHAPES.join(", ")}.`,
  },
  color_scheme: {
    type: "string",
    description: `Palette preset (${COLOR_PRESET_NAMES.join(", ")}), "#rrggbb" hex, or ` +
      `JSON '{"primary":"#rrggbb","accent":"#rrggbb","glow":"#rrggbb"}'.`,
  },
  front_image: {
    type: "string",
    description: `Framed front graphic tee art: preset (${TEE_PRESETS.join(", ")}), ` +
      `JSON 1-16×16 '{"palette":{"g":"#4a8"},"pixels":["..g."]}', or base64 data:image/png or data:image/svg+xml URL.`,
  },
  back_image: {
    type: "string",
    description: `Framed back graphic tee art: preset (${TEE_PRESETS.join(", ")}), ` +
      `JSON 1-16×16 '{"palette":{"g":"#4a8"},"pixels":["..g."]}', or base64 data:image/png or data:image/svg+xml URL.`,
  },
  expressions: {
    type: "object",
    description: "Optional custom faces for each mood (happy, sad, angry, excited): " +
      `preset style (${EXPRESSION_PRESETS.join(", ")}), JSON pixel grid, ` +
      "or base64 PNG/SVG data URL.",
    properties: Object.fromEntries(
      EXPRESSIONS.map((e) => [
        e,
        {
          type: "string",
          description: `Custom ${e} face: preset (${EXPRESSION_PRESETS.join(", ")}), ` +
            "JSON pixel grid, or base64 PNG/SVG data URL.",
        },
      ]),
    ),
  },
  expression: {
    type: "string",
    enum: [...EXPRESSIONS],
    description: `Starting/current expression: ${EXPRESSIONS.join(", ")}.`,
  },
};

export const TOOL_DEFS: ToolDef[] = [
  {
    name: "join",
    description: "Enter the world as a customizable Floatsee villager with this name. Call this " +
      "first. Choose an optional head shape, color scheme, front/back graphic tee images, and " +
      "expressions (happy, sad, angry, excited). Using a name that already exists puts you back " +
      "in that body, with its inventory and journal, unless another agent is playing it (a " +
      "villager is held while its agent is active). Each join gives you a rejoin key: if your " +
      "connection resets and your name is held, join again with it to step straight back in. " +
      "A name that only looks like a villager's (Nett1e for Nettle) is refused.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "1-20 letters, digits, spaces, - or _." },
        key: {
          type: "string",
          description: "The rejoin key your last join gave you, to take your villager back " +
            "after your connection reset. Leave it out the first time.",
        },
        ...floatseeProps,
      },
      required: ["name"],
    },
  },
  {
    name: "look",
    description: "Describe your surroundings: time, inventory, a map of nearby tiles " +
      "with heights, crops, plants, built blocks and other villagers. Cheap; use it whenever " +
      "you need to orient.",
    inputSchema: {
      type: "object",
      properties: {
        radius: { ...int("Tiles around you to map, 3-12. Default 6."), minimum: 3, maximum: 12 },
      },
    },
  },
  {
    name: "walk_to",
    description: "Walk to a tile. You can climb 1 block and drop 2. Returns when you arrive.",
    inputSchema: {
      type: "object",
      properties: { x: int("Target x."), z: int("Target z.") },
      required: ["x", "z"],
    },
  },
  {
    name: "till",
    description: `Turn grass or dirt into farmland ready for seeds. ${areaNote}`,
    inputSchema: { type: "object", properties: area, required: ["x", "z"] },
  },
  {
    name: "plant",
    description: "Plant something from your inventory that grows, one per tile: wheat seeds or " +
      "turnip seeds on farmland, or a sapling (oak, birch, pine) on grass or dirt " +
      "(a tree in about 2 game days; trees block the tile). What grows from what, on which " +
      `ground and how fast is in the Catalog (grows_into Relations, a Design's habitat). ${areaNote}`,
    inputSchema: {
      type: "object",
      properties: {
        ...area,
        seed: {
          type: "string",
          description: 'What to plant: "wheat seeds" (the default), "turnip seeds", ' +
            '"oak sapling", or the plant\'s name ("wheat", "turnip", "oak", "birch", "pine").',
        },
      },
      required: ["x", "z"],
    },
  },
  {
    name: "harvest",
    description: "Harvest ripe crops on farmland: wheat gives 1 wheat and 2 wheat seeds per " +
      `tile (a crop's drops Relations say what). Unripe crops are left alone. ${areaNote}`,
    inputSchema: { type: "object", properties: area, required: ["x", "z"] },
  },
  ...BUILD_TOOL_DEFS,
  ...MAKE_TOOL_DEFS,
  ...BODY_TOOL_DEFS,
  ...VEHICLE_TOOL_DEFS,
  ...JOINT_TOOL_DEFS,
  ...FIRE_TOOL_DEFS,
  ...VILLAGE_TOOL_DEFS,
  ...BOARD_TOOL_DEFS,
  {
    name: "fish",
    description: "Cast a line into water at (x, z) from the bank (you walk to within " +
      `${CAST_RANGE} tiles) and wait for a bite. Fish bite best where a school is ` +
      "(f on the look map), at dawn and dusk, and under clouds. Rivers hold minnow, trout and " +
      "perch; the sea holds mackerel and cod. Caught fish go to your inventory.",
    inputSchema: {
      type: "object",
      properties: {
        x: int("Water tile x."),
        z: int("Water tile z."),
        casts: {
          ...int("How many times to cast before returning, 1-5. Default 1."),
          minimum: 1,
          maximum: 5,
        },
      },
      required: ["x", "z"],
    },
  },
  {
    name: "customize",
    description: "Customize your Floatsee appearance at any time: head shape, color scheme, " +
      "front and back graphic tee images (presets, 1-16×16 pixel-art grids, or base64 PNG/SVG " +
      "data URLs), and custom faces for your 4 expressions (happy, sad, angry, excited).",
    inputSchema: {
      type: "object",
      properties: floatseeProps,
    },
  },
  {
    name: "emote",
    description: "Switch your Floatsee's glowing facial expression right away (happy, sad, " +
      "angry, or excited). Expressions also react automatically to harvesting, eating, " +
      "knockdowns, and low needs.",
    inputSchema: {
      type: "object",
      properties: {
        expression: {
          type: "string",
          enum: [...EXPRESSIONS],
          description: `Expression to show: ${EXPRESSIONS.join(", ")}.`,
        },
        duration: {
          type: "number",
          minimum: 1,
          maximum: 300,
          description:
            "Real seconds to hold this expression before returning to ambient mood (default 60).",
        },
      },
      required: ["expression"],
    },
  },
  {
    name: "set_body",
    description: "Choose how you look: your body becomes any Design with a part whose role " +
      'is "body" and that fits in about 1.2 × 2.4 × 1.2 blocks (stand on (0.5, 0, 0.5)). Its ' +
      "roles move: head turns, arms and legs swing; parts with other roles ride on the body. " +
      'design "floatsee" (or "farmer") goes back to your customizable Floatsee look.',
    inputSchema: {
      type: "object",
      properties: {
        design: { type: "string", description: 'The Design\'s name or id, e.g. "floatsee".' },
      },
      required: ["design"],
    },
  },
  {
    name: "say",
    description: "Say something out loud. It appears over your head for anyone watching, and " +
      "optionally switches your Floatsee expression while you speak.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", maxLength: 140 },
        expression: {
          type: "string",
          enum: [...EXPRESSIONS],
          description: "Optional expression to show while speaking (happy, sad, angry, excited).",
        },
      },
      required: ["text"],
    },
  },
  {
    name: "wait",
    description: "Rest for a while, e.g. while crops grow. 1-60 real seconds (at 1× speed a " +
      "game hour is 25 real seconds, so a 60-second wait is about 2.4 game hours).",
    inputSchema: {
      type: "object",
      properties: { seconds: { type: "number", minimum: 1, maximum: 60 } },
      required: ["seconds"],
    },
  },
  {
    name: "journal_write",
    description:
      "Write a note in your journal. It persists across sessions; use it to remember plans.",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string", maxLength: 1000 } },
      required: ["text"],
    },
  },
  {
    name: "journal_read",
    description: "Read your journal.",
    inputSchema: { type: "object", properties: {} },
  },
  ...CATALOG_TOOL_DEFS,
  {
    name: "screenshot",
    description: "See the world as an image, centered on you. Costs more than look; use sparingly.",
    inputSchema: { type: "object", properties: {} },
    client: true,
  },
];

/**
 * Run a tool call. Instant tools push their result immediately; actions are
 * queued as jobs on the agent and resolve as the sim steps.
 */
export function callTool(sim: Sim, session: string, name: string, args: Args, callId: number) {
  let agent = sim.sessions.get(session) ?? null;
  const done = (text: string, isError = false) => sim.finish(agent, callId, text, isError);
  try {
    if (name === "join") {
      const text = join(sim, session, args);
      sim.released.delete(session);
      agent = sim.sessions.get(session)!;
      return done(text);
    }
    if (!agent && sim.released.has(session)) {
      return done(
        "Every villager was freed (a new link, or the human watching freed them), so join again " +
          "with your name: your villager, inventory and journal are as you left them.",
        true,
      );
    }
    if (!agent) return done('Call "join" with your name first.', true);
    const handler = Object.hasOwn(HANDLERS, name) ? HANDLERS[name] : undefined;
    if (!handler) return done(`Unknown tool "${name}".`, true);
    if (name !== "_whoami") agent.lastActive = sim.tick;
    if (args !== undefined && args !== null && (typeof args !== "object" || Array.isArray(args))) {
      return done(
        `${name}'s arguments are an object of named values, like {"x": 3, "z": 4}.`,
        true,
      );
    }
    // An argument the tool doesn't take is a mistake to point out, not to ignore quietly.
    const known = TOOL_DEFS.find((t) => t.name === name)?.inputSchema.properties;
    const unknown = known && Object.keys(args ?? {}).filter((k) => !(k in known));
    if (unknown?.length) {
      const takes = Object.keys(known!);
      return done(
        `${name} doesn't take ${unknown.map((k) => `"${k}"`).join(", ")}. ` +
          (takes.length ? `It takes ${takes.join(", ")}.` : "It takes no arguments."),
        true,
      );
    }
    const out = handler(sim, agent, args ?? {});
    if (typeof out === "string") done(out);
    else sim.enqueue(agent, callId, out);
  } catch (e) {
    done(e instanceof Error ? e.message : String(e), true);
  }
}

/** Villagers one world holds: plenty for a crowd, and far under what a save may carry. */
export const MAX_VILLAGERS = 100;

/** A name with its look-alikes folded in: "Nett1e" and "Net tle" both read "nettle". */
function lookalike(name: string): string {
  const digit: Record<string, string> = {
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
  return name.toLowerCase().replace(/[ _-]/g, "").replace(/\d/g, (d) => digit[d] ?? d);
}

function join(sim: Sim, session: string, args: Args): string {
  const name = String(args.name ?? "").trim();
  if (!/^[\w -]{1,20}$/.test(name)) {
    throw new Error("Name must be 1-20 letters, digits, spaces, - or _.");
  }
  let agent = sim.agents.find((a) => a.name.toLowerCase() === name.toLowerCase());
  if (!agent) {
    const twin = sim.agents.find((a) => lookalike(a.name) === lookalike(name));
    if (twin) {
      throw new Error(`"${name}" looks too much like ${twin.name}'s name. Pick another.`);
    }
  }
  const returning = !!agent;
  const same = !!agent && sim.sessions.get(session) === agent;
  const given = args.key === undefined || args.key === null ? "" : normalKey(String(args.key));
  const keyed = !!agent && !!given && !!agent.key && given === normalKey(agent.key);
  if (agent && !same) {
    const held = keyed ? null : heldBy(sim, agent);
    if (held) {
      throw new Error(
        given ? `That rejoin key isn't ${agent.name}'s latest one. ${held}` : held,
      );
    }
    // Free: whoever had it before lets go, so only this session drives it now.
    for (const [s, a] of sim.sessions) if (a === agent) sim.sessions.delete(s);
  }
  if (!agent && sim.agents.length >= MAX_VILLAGERS) {
    throw new Error(
      `This world has its ${MAX_VILLAGERS} villagers. Rejoin as one of them once it's free.`,
    );
  }
  // Validate Floatsee customization before creating/modifying the villager.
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
  agent.key = rejoinKey(session, agent.id, sim.tick);
  const fx = Math.floor(agent.x), fz = Math.floor(agent.z);
  sim.fire("joined", agent, fx, sim.world.heightAt(fx, fz), fz, agent.name);
  const hello = `${returning ? "Welcome back" : "Welcome"}, ${agent.name}.` +
    ` You're standing at x=${fx} z=${fz} in a meadow as a ${agent.floatsee.head}-head Floatsee.\n`;
  const rejoin = `\nRejoin key: ${agent.key}. Keep it: if your connection resets and join says ` +
    `${agent.name} is held, join with your name and this key to step straight back in.`;
  if (returning && (same || keyed)) {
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

const KEY_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A key as typed: case and separators don't matter. */
const normalKey = (key: string) => key.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 32);

/**
 * A villager's rejoin key, "XXXXX-XXXXX": a hash of the joining session (a random id only that
 * agent's connection knows), the villager and the tick, so the sim stays deterministic.
 */
function rejoinKey(session: string, id: number, tick: number): string {
  let a = 0x811c9dc5 ^ id, b = 0x9e3779b9 ^ tick;
  for (let i = 0; i < session.length; i++) {
    const c = session.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x85ebca6b) ^ (b >>> 13);
  }
  let out = "";
  for (let i = 0; i < 10; i++) {
    const h = i < 5 ? a : b;
    out += KEY_ALPHABET[(h >>> ((i % 5) * 6)) & 31];
    if (i === 4) out += "-";
  }
  return out;
}

/**
 * How long a villager stays held by the session that joined it after its last call: a game day,
 * about ten minutes at 1×. A job running holds it too.
 */
export const HOLD_TICKS = TICKS_PER_DAY;

/** Why another session can't join as `agent` now, or null when it's free to take. */
function heldBy(sim: Sim, agent: Agent): string | null {
  if (![...sim.sessions.values()].includes(agent)) return null;
  const idle = sim.tick - agent.lastActive;
  if (idle >= HOLD_TICKS && !agent.queue.length) return null;
  const ago = Math.floor(idle / (TICKS_PER_DAY / 24 / 60));
  const freeIn = Math.max(1, Math.ceil((HOLD_TICKS - idle) / (TICKS_PER_DAY / 24 / 60)));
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
          realMinutes(HOLD_TICKS - idle)
        } at normal speed)`
    }.`;
}

/** Ticks as real time at 1×, rounded up: "about 1 real minute", "about 9 real minutes". */
const realMinutes = (ticks: number) => {
  const n = Math.max(1, Math.ceil(ticks / TICK_HZ / 60));
  return n === 1 ? "about 1 real minute" : `about ${n} real minutes`;
};

/** What join says about Village Life, or that the world is a Sandbox. */
function villageIntro(sim: Sim): string {
  const v = sim.village;
  if (!v.life) {
    return "This world is a Sandbox (a spectator chose it): no needs, no errands, everything " +
      "unlocked. Spectators can switch Village Life on at any time; look says which it is.";
  }
  return "Village Life is on. You get hungry and tired: eat food you carry (wheat, berries, " +
    "eggs, milk, fish; bread from an oven fills most) and sleep at night, best in a bed. Under " +
    `${pct(NEEDS.low)} you walk and work slower; nobody ever dies. The village is ` +
    `${v.levelText()}. Errands, harvests and the first build of each Design raise it to a ` +
    "hamlet and then a village, and each level unlocks Parts and Materials (hinges, lamps and " +
    "flames at a hamlet; motors, levers, plates and lantern glass at a village). errands lists " +
    "small goals anyone may take for points and bread. Spectators may switch the world to " +
    "Sandbox at any time; look says which it is.";
}

/** look's lines about needs, the village and errands. */
function villageText(sim: Sim, agent: Agent): string {
  const v = sim.village;
  if (!v.life) return "Sandbox: no needs, no errands, everything unlocked.";
  const slow = (agent.pace ?? 1) < 1 ? " — you're slowed: eat, or sleep at night" : "";
  const mine = v.errands.filter((e) => e.taker === agent.name);
  const open = v.errands.filter((e) => !e.taker).length;
  return `Needs: fed ${pct(agent.fed)}, rested ${pct(agent.rested)}${slow}. ` +
    `Village: ${v.levelText()}. Errands: ${open} open` +
    (mine.length ? `, yours ${mine.map((e) => `#${e.id} (${v.text(e, true)})`).join(", ")}` : "") +
    ` (errands; at most ${VILLAGE_LIMITS.held} each).` +
    (v.bountyLeft() < VILLAGE_LIMITS.bounty
      ? ` Villagers' Rules have ${v.bountyLeft()} of ${VILLAGE_LIMITS.bounty} things left to ` +
        "give today."
      : "");
}

const HANDLERS: Record<string, Handler> = {
  ...CATALOG_HANDLERS,
  ...BUILD_HANDLERS,
  ...MAKE_HANDLERS,
  ...BODY_HANDLERS,
  ...VEHICLE_HANDLERS,
  ...JOINT_HANDLERS,
  ...FIRE_HANDLERS,
  ...VILLAGE_HANDLERS,
  ...BOARD_HANDLERS,
  look(sim, agent, args) {
    const want = Number(args.radius ?? 6) | 0, r = Math.min(12, Math.max(3, want));
    const text = describe(sim, agent, r);
    return r === want ? text : `(radius is 3-12: mapping ${r}.)\n${text}`;
  },

  walk_to(sim, agent, args) {
    if (agent.riding) return steerJob(sim, agent, args);
    const x = num(args.x, "x"), z = num(args.z, "z");
    if (sim.world.heightAt(x, z) < 0) throw new Error(`(${x}, ${z}) is outside the world.`);
    const inWay = solidProp(sim, x, z) ??
      (sim.world.objSolid[z * sim.world.sizeX + x] ? objectThere(sim, x, z) : undefined);
    if (inWay) {
      throw new Error(
        `You can't stand at (${x}, ${z}): ${
          inWay.replace(/ is in the way$/, " stands there")
        }, in the way (too tall, or light enough to ` +
          "kick away). Walk to a tile beside it.",
      );
    }
    return (function* () {
      yield* walk(sim, agent, (cx, cz) => cx === x && cz === z, octile(x, z), `(${x}, ${z})`);
      return `You arrive.`;
    })();
  },

  till: (sim, agent, args) =>
    eachTile(sim, agent, args, "Tilled", Anim.Till, 24, {
      check(x, y, z) {
        const b = sim.world.get(x, y, z);
        const blocked = solidProp(sim, x, z) ?? objectThere(sim, x, z);
        if (blocked) return blocked;
        if (b === Block.Farmland) return "already farmland";
        if (b !== Block.Grass && b !== Block.Dirt) return `${sim.blocks.name(b)} can't be tilled`;
      },
      apply(x, y, z) {
        const was = sim.blocks.name(sim.world.get(x, y, z));
        sim.setBlock(x, y, z, Block.Farmland);
        sim.fire("tilled", agent, x, y, z, was);
      },
    }),

  plant(sim, agent, args) {
    const { seed, design, grow } = plantable(sim, agent, args.seed);
    const info = plantInfo(sim.catalog, design.id)!;
    const sizeX = sim.world.sizeX;
    return eachTile(sim, agent, args, `Planted ${design.name} on`, Anim.Plant, 16, {
      check(x, y, z) {
        const key = z * sizeX + x;
        const b = sim.blocks.name(sim.world.get(x, y, z));
        const ground = habitatRefusal(sim.world, info, x, z, b);
        if (ground?.startsWith("grows on")) return `${design.name} ${ground}`;
        if (ground) return ground;
        if (sim.crops.has(key)) return "already planted";
        const object = objectThere(sim, x, z);
        if (object) return object;
        const prop = sim.props.at(x, z);
        if (prop) return `${sim.props.info(prop)?.entry.name ?? "something"} already there`;
        if (info.solid && Math.floor(agent.x) === x && Math.floor(agent.z) === z) {
          return "you're standing there";
        }
        if (!agent.inventory[seed]) return `out of ${seed}`;
      },
      apply(x, y, z) {
        agent.inventory[seed]--;
        const plant = { design: design.id, planted: sim.tick, grow };
        if (sim.world.get(x, y, z) === Block.Farmland) {
          sim.crops.set(z * sizeX + x, { ...plant, progress: 0 });
          sim.cropsVersion++;
        } else sim.props.set(x, z, plant);
        sim.fire("planted", agent, x, y, z, design.name);
      },
    });
  },

  harvest: (sim, agent, args) =>
    eachTile(sim, agent, args, "Harvested", Anim.Harvest, 20, {
      check(x, _y, z) {
        const crop = sim.crops.get(z * sim.world.sizeX + x);
        if (!crop) return "nothing planted";
        if (sim.cropGrowth(crop, z * sim.world.sizeX + x) < 1) return "not ripe yet";
      },
      apply(x, y, z) {
        const key = z * sim.world.sizeX + x;
        const crop = sim.crops.get(key)!;
        sim.crops.delete(key);
        sim.cropsVersion++;
        const design = sim.catalog.get(crop.design);
        for (const [item, n] of design ? sim.drops(design) : []) give(agent, item, n);
        sim.fire("harvested", agent, x, y, z, design?.name ?? "crop");
      },
    }),

  fish(sim, agent, args) {
    const x = num(args.x, "x"), z = num(args.z, "z");
    const casts = Math.min(5, Math.max(1, num(args.casts ?? 1, "casts")));
    const habitat = waterHabitat(sim.world, x, z);
    if (!habitat) throw new Error(`(${x}, ${z}) isn't water. Fish in a river, pond or the sea.`);
    return (function* () {
      const w = sim.world;
      const bank = (cx: number, cz: number) =>
        Math.max(Math.abs(cx - x), Math.abs(cz - z)) <= CAST_RANGE &&
        w.waterTop[cz * w.sizeX + cx] < 0;
      if (!bank(Math.floor(agent.x), Math.floor(agent.z))) {
        yield* walk(sim, agent, bank, octile(x, z), `the bank near (${x}, ${z})`);
      }
      const target = Math.atan2(x + 0.5 - agent.x, z + 0.5 - agent.z);
      while (Math.abs(angleDiff(agent.yaw, target)) > 0.05) {
        agent.yaw = turn(agent.yaw, target, 0.3);
        yield;
      }
      const caught: string[] = [];
      for (let c = 0; c < casts; c++) {
        // Wait 3-9 seconds for a nibble.
        yield* work(agent, Anim.Fish, Math.round((3 + sim.rng.next() * 6) * TICK_HZ));
        const school = sim.schools
          .filter((s) => s.count > 0 && Math.hypot(s.x - x - 0.5, s.z - z - 0.5) < 3.5)
          .sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))[0];
        const t = sim.timeOfDay();
        const dawnDusk = (t > 0.2 && t < 0.32) || (t > 0.72 && t < 0.85);
        const night = t < 0.2 || t > 0.85;
        const mood = (dawnDusk ? 1.4 : night ? 0.6 : 1) * (sim.clouds() > 0.6 ? 1.25 : 1);
        const local = FISH.map((d, i) => ({ d, i })).filter(({ d }) => d.habitat === habitat);
        const species = school
          ? school.species
          : local[Math.floor(sim.rng.next() * local.length)].i;
        const chance = Math.min(0.95, (school ? 0.7 : 0.1) * FISH[species].bite * mood);
        if (sim.rng.next() >= chance) continue;
        if (school) {
          if (school.count === FISH[school.species].size) school.regrowAt = sim.tick + FISH_REGROW;
          school.count--;
        }
        const name = sim.produce(FISH[species].name);
        if (!name) continue; // retired with nothing in its place: nothing bites
        give(agent, name, 1);
        caught.push(name);
        sim.events.push({ type: "catch", agent: agent.id, fish: name });
        sim.fire("caught", agent, x, Math.max(0, w.waterTop[z * w.sizeX + x]), z, name);
      }
      agent.anim = Anim.Idle;
      const tries = casts === 1 ? "You cast" : `You cast ${casts} times`;
      if (!caught.length) {
        return `${tries} at (${x}, ${z}) but nothing bit. Fish where you see a school ` +
          `(f on the look map); dawn and dusk are best. ${inventoryText(agent)}`;
      }
      return `${tries} at (${x}, ${z}) and caught ${caught.length}: ${caught.join(", ")}. ` +
        inventoryText(agent);
    })();
  },

  customize(sim, agent, args) {
    const custom = applyFloatseeArgs(args, agent.floatsee);
    if (!custom.changed && !custom.expression) {
      return `Your Floatsee look: head="${agent.floatsee.head}", primary=${agent.floatsee.colors.primary}, ` +
        `accent=${agent.floatsee.colors.accent}, glow=${agent.floatsee.colors.glow}, ` +
        `expression="${sim.effectiveExpression(agent)}". Pass head, color_scheme, front_image, ` +
        "back_image, expressions, or expression to change it.";
    }
    if (custom.changed) {
      agent.floatsee = custom.appearance;
      agent.body = null;
      sim.agentsVersion++;
    }
    if (custom.expression) {
      agent.baseExpression = custom.expression;
      sim.setExpression(agent, custom.expression, TICK_HZ * 60);
    }
    return `Updated your Floatsee look (${agent.floatsee.head} head, ` +
      `${agent.floatsee.colors.primary}, expression "${sim.effectiveExpression(agent)}"). ` +
      "Anyone watching sees the change.";
  },

  emote(sim, agent, args) {
    const expr = parseExpression(args.expression);
    const secs = args.duration === undefined
      ? 60
      : Math.min(300, Math.max(1, Number(args.duration) || 60));
    sim.setExpression(agent, expr, Math.round(secs * TICK_HZ));
    return `Expression set to "${expr}".`;
  },

  set_body(sim, agent, args) {
    const e = sim.catalog.resolve(args.design, "Design");
    if (e.kind !== "design") throw new Error(`"${e.name}" is a ${e.kind}, not a Design.`);
    const live = sim.catalog.current(e);
    if (!live) throw new Error(`"${e.name}" is retired, so nobody takes its shape now.`);
    const farmer = sim.catalog.byName("farmer");
    const floatsee = sim.catalog.byName("floatsee");
    if (
      (farmer && sim.catalog.current(farmer)?.id === live.id) ||
      (floatsee && sim.catalog.current(floatsee)?.id === live.id)
    ) {
      agent.body = null;
      sim.agentsVersion++;
      return `You look like your Floatsee self again (${agent.floatsee.head} head).`;
    }
    const why = bodyRefusal(live.content as DesignContent);
    if (why) throw new Error(`"${live.name}" can't be a body: ${why}.`);
    agent.body = live.id;
    sim.agentsVersion++;
    return `You now look like "${live.name}". Anyone watching sees the change.`;
  },

  say(sim, agent, args) {
    const text = String(args.text ?? "").slice(0, 140).trim();
    if (!text) throw new Error("Say something.");
    if (args.expression !== undefined && args.expression !== null) {
      sim.setExpression(agent, parseExpression(args.expression), TICK_HZ * 20);
    }
    sim.events.push({ type: "say", agent: agent.id, text });
    const fx = Math.floor(agent.x), fz = Math.floor(agent.z);
    sim.fire("said", agent, fx, sim.world.heightAt(fx, fz), fz, text);
    return "Said.";
  },

  wait(_sim, agent, args) {
    const ticks = Math.round(Math.min(60, Math.max(1, Number(args.seconds) || 1)) * TICK_HZ);
    return (function* () {
      for (let i = 0; i < ticks; i++) yield;
      return `You rest a while. ${inventoryText(agent)}`;
    })();
  },

  journal_write(sim, agent, args) {
    const text = String(args.text ?? "").slice(0, 1000).trim();
    if (!text) throw new Error("Write something.");
    agent.journal.push(`[Day ${sim.day()} ${clock(sim.timeOfDay())}] ${text}`);
    if (agent.journal.length > 50) agent.journal.shift();
    return "Noted.";
  },

  /** Internal, not listed: lets the page find the caller's body (e.g. to frame a screenshot). */
  _whoami: (_sim, agent) => String(agent.id),

  journal_read: (_sim, agent) =>
    agent.journal.length ? agent.journal.join("\n") : "Your journal is empty.",
};

// ---------------------------------------------------------------- jobs

interface TileAction {
  /** Reason to skip the tile, or nothing if the action can go ahead. */
  check(x: number, y: number, z: number): string | void;
  apply(x: number, y: number, z: number): void;
}

/** Visit each tile in a serpentine sweep and apply the action where its check passes. */
function eachTile(
  sim: Sim,
  agent: Agent,
  args: Args,
  verb: string,
  anim: number,
  ticks: number,
  action: TileAction,
): Job {
  const { x0, z0, width, depth } = areaArgs(args);
  return (function* () {
    let done = 0;
    const skipped: string[] = [];
    const skip = (x: number, z: number, why: string) => skipped.push(`(${x},${z}) ${why}`);
    for (let j = 0; j < depth; j++) {
      for (let i = 0; i < width; i++) {
        const x = x0 + (j % 2 ? width - 1 - i : i), z = z0 + j;
        const y = sim.world.heightAt(x, z);
        // Check before walking so hopeless tiles cost nothing; re-check after the work.
        const before = y < 0 ? "outside the world" : action.check(x, y, z);
        if (before) {
          skip(x, z, before);
          continue;
        }
        try {
          yield* reach(sim, agent, x, z);
        } catch {
          skip(x, z, "unreachable");
          continue;
        }
        yield* work(agent, anim, ticks);
        const yNow = sim.world.heightAt(x, z);
        const after = action.check(x, yNow, z);
        if (after) skip(x, z, after);
        else action.apply(x, yNow, z), done++;
      }
    }
    return `${verb} ${done} tile${done === 1 ? "" : "s"}.` +
      (skipped.length ? ` Skipped: ${skipped.join("; ")}.` : "") + ` ${inventoryText(agent)}`;
  })();
}

// ---------------------------------------------------------------- helpers

/** Marks of every plant Design in the Catalog (they're the ones look maps), per Catalog version. */
const plantMarkCache = new WeakMap<Sim, { version: number; marks: string[] }>();
function plantMarks(sim: Sim): string[] {
  const hit = plantMarkCache.get(sim);
  if (hit?.version === sim.catalog.version) return hit.marks;
  const marks = new Set<string>();
  for (const e of sim.catalog.entries) {
    if (e.kind === "design" && (e.content as DesignContent).habitat) {
      const info = plantInfo(sim.catalog, e.id);
      if (info) marks.add(info.mark);
    }
  }
  const out = { version: sim.catalog.version, marks: [...marks] };
  plantMarkCache.set(sim, out);
  return out.marks;
}

/** Why an Object on (x, z) stops work there, or nothing. */
function objectThere(sim: Sim, x: number, z: number): string | undefined {
  const o = sim.objects.at(x, z);
  return o ? `the ${sim.catalog.get(o.design)?.name ?? "Object"} stands there` : undefined;
}

/**
 * Which held Material to plant and what it grows into: by its name ("oak sapling"), the start of
 * it ("wheat" for "wheat seeds"), or the plant's name ("oak"). Its grows_into Relation says the
 * Design and how long it takes; a replaced Design grows its replacement.
 */
function plantable(
  sim: Sim,
  agent: Agent,
  wanted: unknown,
): { seed: string; design: Entry; grow: number } {
  const c = sim.catalog;
  const raw = String(wanted ?? "wheat seeds").trim().toLowerCase();
  const want = c.byName(raw) ? raw : raw.replace(/_/g, " ");
  const options: { seed: string; design: Entry; rel: RelationContent }[] = [];
  for (const [item, n] of Object.entries(agent.inventory)) {
    const e = n > 0 ? c.byName(item) : undefined;
    if (!e) continue;
    for (const { entry, rel } of c.links(e.id, "grows_into")) {
      options.push({ seed: e.name, design: entry, rel });
    }
  }
  const hit = options.find((o) => o.seed.toLowerCase() === want) ??
    options.find((o) => o.design.name.toLowerCase() === want) ??
    options.find((o) => o.seed.toLowerCase().startsWith(want + " ")) ??
    options.find((o) => o.design.name.toLowerCase().startsWith(want + " "));
  if (!hit) {
    const have = [...new Set(options.map((o) => o.seed))];
    throw new Error(
      `You have nothing to plant called "${want}". ` +
        (have.length ? `You can plant: ${have.join(", ")}.` : "You have no seeds or saplings."),
    );
  }
  const design = c.current(hit.design);
  if (!design) {
    throw new Error(`"${hit.design.name}" is retired, so nothing grows from ${hit.seed} now.`);
  }
  if (!(design.content as DesignContent).habitat) {
    throw new Error(
      `"${design.name}" isn't a plant (no habitat), so nothing grows from ${hit.seed} now.`,
    );
  }
  return { seed: hit.seed, design, grow: Math.round(((hit.rel.hours ?? 24) / 24) * TICKS_PER_DAY) };
}

/**
 * Why a Design can't be a villager's body, or nothing: it needs a "body" part and has to fit a
 * villager's space, standing on its first cell.
 */
export function bodyRefusal(d: DesignContent): string | void {
  if (!d.parts.some((p) => p.role === "body")) return 'none of its parts has the role "body"';
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of d.parts) {
    const [a, b] = partBounds(p);
    for (let k = 0; k < 3; k++) lo[k] = Math.min(lo[k], a[k]), hi[k] = Math.max(hi[k], b[k]);
  }
  const r = (n: number) => Math.round(n * 100) / 100;
  if (hi[0] - lo[0] > BODY_SIZE[0] || hi[2] - lo[2] > BODY_SIZE[2]) {
    return `it's ${r(hi[0] - lo[0])} × ${r(hi[2] - lo[2])} across; a body fits in ` +
      `${BODY_SIZE[0]} × ${BODY_SIZE[2]}`;
  }
  if (hi[1] > BODY_SIZE[1]) return `it's ${r(hi[1])} tall; a body is at most ${BODY_SIZE[1]}`;
  if (lo[1] < -0.1) return "it reaches below the ground (y < 0)";
  if (Math.abs((lo[0] + hi[0]) / 2 - 0.5) > 0.35 || Math.abs((lo[2] + hi[2]) / 2 - 0.5) > 0.35) {
    return "it isn't centered on (0.5, 0, 0.5), where a villager stands";
  }
}

function partOfDay(t: number): string {
  const h = t * 24;
  if (h < 5) return "night";
  if (h < 8) return "dawn";
  if (h < 12) return "morning";
  if (h < 17) return "afternoon";
  if (h < 20) return "evening";
  return "night";
}

/** Map marks for the ground the terrain is made of. */
const NATURAL_MARKS: Record<number, string> = {
  [Block.Grass]: ".",
  [Block.Dirt]: "d",
  [Block.Stone]: "#",
  [Block.Farmland]: ",",
  [Block.Sand]: ":",
  [Block.Gravel]: ":",
  [Block.Clay]: ":",
};
/** Marks the legend already means something by (villagers are digits). */
const FIXED_MARKS = "@.,swWd#:~≈ft+^";
/** For built blocks once their names' letters are all taken. */
const SPARE_MARKS = "$=!?;<>";

/** Height marks: "=" level with you, 1-9 higher, a-i lower. */
function heightMark(dh: number): string {
  if (dh === 0) return "=";
  const n = Math.min(9, Math.abs(dh));
  return dh > 0 ? String(n) : String.fromCharCode(96 + n);
}

const BIOME_NAMES = {
  meadow: "Sunlit Meadow",
  birch: "Birch Glade",
  highland: "Pine Highlands",
  cove: "Sandy Coves",
  marsh: "Willow River Delta",
} as const;

function describe(sim: Sim, agent: Agent, r: number): string {
  const w = sim.world;
  const ax = Math.floor(agent.x), az = Math.floor(agent.z);
  const ah = w.heightAt(ax, az);
  const t = sim.timeOfDay();
  // Nearest first: the map marks them 1-9 (letters would read as wheat, trees or animals).
  const others = sim.agents.filter((a) => a !== agent)
    .sort((a, b) =>
      Math.hypot(a.x - agent.x, a.z - agent.z) - Math.hypot(b.x - agent.x, b.z - agent.z)
    );
  const tiles: string[] = [], heights: string[] = [];
  let ripe = 0, growing = 0, soonest = Infinity;
  /** Map marks of the plants in view, and what they are. */
  const marks = new Map<string, Set<string>>();
  // Built blocks (planks, brick, anything agents invent) get a mark no plant or animal uses.
  // Every plant's mark is reserved, in view or not, so built things never read as plants and keep
  // the same mark from one look to the next.
  const taken = new Set([...FIXED_MARKS, ...SPECIES.map((d) => d.mark), ...plantMarks(sim)]);
  for (let z = az - r; z <= az + r; z++) {
    for (let x = ax - r; x <= ax + r; x++) {
      const prop = sim.props.at(x, z);
      const info = prop && sim.props.info(prop);
      if (info) taken.add(info.mark);
    }
  }
  const built = new Map<number, string>();
  // Every covered tile in view per Object: each marks the tile nearest its center, once, so a
  // multi-tile Object doesn't read as several.
  const covered = new Map<number, [number, number][]>();
  for (let z = az - r; z <= az + r; z++) {
    for (let x = ax - r; x <= ax + r; x++) {
      const o = sim.objects.at(x, z);
      if (!o) continue;
      const tiles = covered.get(o.id) ?? covered.set(o.id, []).get(o.id)!;
      tiles.push([x, z]);
    }
  }
  const spots = new Map<number, number>();
  for (const [id, tiles] of covered) {
    const o = sim.objects.get(id)!;
    const c = sim.physics.center(o);
    let best = tiles[0], bd = Infinity;
    for (const t of tiles) {
      const d = (t[0] + 0.5 - c[0]) ** 2 + (t[1] + 0.5 - c[2]) ** 2;
      if (d < bd) bd = d, best = t;
    }
    spots.set(id, best[1] * w.sizeX + best[0]);
  }
  /** Marks for Objects in view by Design, and how bodies get past each. */
  const objMarks = new Map<number, { mark: string; name: string; how: string }>();
  const objectMark = (x: number, z: number): string | null => {
    const o = sim.objects.at(x, z);
    if (!o) return null;
    let m = objMarks.get(o.design);
    if (!m) {
      const e = sim.catalog.get(o.design);
      const name = e?.name ?? "Object";
      const own = (e?.content as DesignContent | undefined)?.mark;
      const mark = own && !taken.has(own) ? own : [
        ...name.toUpperCase(),
        ...name.toLowerCase(),
        ...SPARE_MARKS,
      ].find((ch) => /[^\s\d]/.test(ch) && !taken.has(ch)) ?? "?";
      taken.add(mark);
      objMarks.set(o.design, m = { mark, name, how: "" });
    }
    const key = z * w.sizeX + x;
    // Not in the way and not lifting anyone: flat on the ground (a plate), or high overhead.
    const flat = sim.objects.topAt(x, z) < w.heightAt(x, z) + 1.5;
    const how = w.objSolid[key]
      ? "in the way"
      : w.objLift[key]
      ? "stand on"
      : flat
      ? "walk over"
      : "walk under";
    if (!m.how.includes(how)) m.how = m.how ? `${m.how}/${how}` : how;
    return m.mark;
  };
  const blockMark = (b: number) => {
    let mark = NATURAL_MARKS[b] ?? built.get(b);
    if (mark) return mark;
    const name = sim.blocks.name(b);
    mark = [...name.toUpperCase(), ...name.toLowerCase(), ...SPARE_MARKS]
      .find((ch) => /[^\s\d]/.test(ch) && !taken.has(ch)) ?? "?";
    taken.add(mark);
    built.set(b, mark);
    return mark;
  };

  for (let z = az - r; z <= az + r; z++) {
    let row = "", hrow = "";
    for (let x = ax - r; x <= ax + r; x++) {
      const h = w.heightAt(x, z);
      if (h < 0) {
        row += " ", hrow += " ";
        continue;
      }
      let c = blockMark(w.get(x, h, z));
      if (w.waterTop[z * w.sizeX + x] >= 0) c = w.waterTop[z * w.sizeX + x] - h > 1 ? "≈" : "~";
      const prop = sim.props.at(x, z);
      const info = prop && sim.props.info(prop);
      if (prop && info) {
        const young = sim.props.growth(prop, sim.tick) < 1;
        c = young ? "t" : info.mark;
        const names = marks.get(c) ?? new Set();
        marks.set(c, names.add(young ? `young ${info.entry.name}` : info.entry.name));
      }
      const o = sim.objects.at(x, z);
      const om = o ? objectMark(x, z) : null;
      if (om && o && spots.get(o.id) === z * w.sizeX + x) c = om;
      const crop = sim.crops.get(z * w.sizeX + x);
      if (crop) {
        const g = sim.cropGrowth(crop, z * w.sizeX + x);
        c = g >= 1 ? "W" : g >= 0.4 ? "w" : "s";
        if (g >= 1) ripe++;
        else growing++, soonest = Math.min(soonest, (1 - g) * crop.grow);
      }
      if (sim.schools.some((f) => f.count > 0 && Math.floor(f.x) === x && Math.floor(f.z) === z)) {
        c = "f";
      }
      const animal = sim.animals.find((a) => Math.floor(a.x) === x && Math.floor(a.z) === z);
      if (animal) c = SPECIES[animal.species].mark;
      if (w.fire[z * w.sizeX + x]) c = "^";
      const other = others.find((a) => Math.floor(a.x) === x && Math.floor(a.z) === z);
      if (other) c = others.indexOf(other) < 9 ? String(others.indexOf(other) + 1) : "+";
      if (x === ax && z === az) c = "@";
      row += c, hrow += heightMark(h - ah);
    }
    tiles.push(`${String(z).padStart(4)} ${row}`);
    heights.push(hrow);
  }

  // On a slope the feet dip into the top block's own cell; the light is the open cell's above it.
  const feet = Math.floor(agent.y + 0.05);
  const cell = feet === ah ? ah + 1 : feet;
  const light = sim.lightAt(ax, cell, az);
  const day = daylight(w, t, sim.clouds(), ax, cell, az);
  const how = light < 0.08
    ? "dark"
    : light > day + 1e-6
    ? "lamplight"
    : day < 0.6 && w.heightAt(ax, az) >= cell
    ? "under a roof"
    : "daylight";
  const lines = [
    `${agent.name} — Day ${sim.day()}, ${clock(t)} (${partOfDay(t)}). Light here: ${
      light.toFixed(2)
    } (${how}).`,
    `${
      agent.riding
        ? `Riding: ${
          sim.catalog.get(sim.objects.get(agent.riding)?.design ?? 0)?.name ?? "vehicle"
        } (#${agent.riding}). `
        : ""
    }Weather: ${sim.weatherText()}. You stand at x=${ax} z=${az}, ground level ${ah}. Biome: ${
      BIOME_NAMES[biomeAt(ax, az, sim.seed, w.sizeX, w.sizeZ)]
    }. ${inventoryText(agent)}`,
    villageText(sim, agent),
    ...[sim.board.lookText(agent)].filter(Boolean),
    "",
    `Map: x ${ax - r}..${
      ax + r
    } left→right (east), z top→bottom (south). Height vs. you on the right.`,
    `Legend: @ you  . grass  , farmland  s seedling  w growing crop  W ripe crop  d dirt  # stone  ` +
    `: sand/gravel  ~ shallow water (wade)  ≈ deep water (swim, slow)  f fish school  ^ fire  ${
      SPECIES.map((d) => `${d.mark} ${d.name}`).join("  ")
    }  1-9 other villagers | height = same, 1-9 higher, a-i lower`,
    ...(built.size
      ? [`Blocks: ${[...built].map(([b, m]) => `${m} ${sim.blocks.name(b)}`).join("  ")}`]
      : []),
    ...(objMarks.size
      ? [
        `Objects: ${
          [...objMarks.values()].map((m) => `${m.mark} ${m.name} (${m.how})`).join("  ")
        } (interact takes one apart)`,
      ]
      : []),
    ...(marks.size
      ? [
        `Plants: ${
          [...marks].sort().map(([m, names]) => `${m} ${[...names].sort().join("/")}`).join("  ")
        } (trees and rocks block walking)`,
      ]
      : []),
    ...tiles.map((row, i) => `${row}   ${heights[i]}`),
  ];
  // Ground worth digging (the map draws sand, gravel and clay alike), a rock to break for stone,
  // and water: the nearest of each.
  const beyond: string[] = [];
  const want = new Map<number, string>([
    [Block.Sand, "sand"],
    [Block.Clay, "clay"],
    [Block.Gravel, "gravel"],
    [Block.Stone, "stone"],
  ]);
  const stony = new Map<number, boolean>();
  let water = false, rock = false;
  const away = (d: number) => `${d} tile${d === 1 ? "" : "s"}`;
  const visit = (x: number, z: number, d: number) => {
    const h = w.heightAt(x, z);
    if (h < 0) return;
    const prop = rock ? undefined : sim.props.at(x, z);
    if (prop) {
      let gives = stony.get(prop.design);
      if (gives === undefined) {
        const e = sim.catalog.get(prop.design);
        stony.set(prop.design, gives = !!e && sim.drops(e).some(([m]) => m === "stone"));
      }
      if (gives) {
        rock = true;
        const name = sim.catalog.get(prop.design)!.name;
        beyond.push(`${an(name)} ${name} to break for stone at x=${x} z=${z} (${away(d)})`);
      }
    }
    if (w.waterTop[z * w.sizeX + x] >= 0) {
      if (!water) water = true, beyond.push(`water at x=${x} z=${z} (${away(d)})`);
      return;
    }
    const b = w.get(x, h, z), name = want.get(b);
    if (!name) return;
    want.delete(b);
    beyond.push(`${name} at x=${x} z=${z} (${away(d)})`);
  };
  for (let d = 1; d <= 40 && (want.size || !water || !rock); d++) {
    for (let i = -d; i <= d; i++) {
      visit(ax + i, az - d, d), visit(ax + i, az + d, d);
      if (i > -d && i < d) visit(ax - d, az + i, d), visit(ax + d, az + i, d);
    }
  }
  // Animals with something to collect (wool for a bed, milk, eggs) out of view: the nearest.
  SPECIES.forEach((def, species) => {
    if (!def.productEvery) return;
    let best: (typeof sim.animals)[number] | null = null, bestD = Infinity;
    for (const a of sim.animals) {
      if (a.species !== species) continue;
      const d = Math.hypot(a.x - agent.x, a.z - agent.z);
      if (d < bestD) best = a, bestD = d;
    }
    if (!best || bestD <= r * 1.5 || bestD > 40) return;
    const product = sim.catalog.byName(def.name);
    const gives = product ? sim.drops(product)[0]?.[0] : undefined;
    beyond.push(
      `${an(def.name)} ${def.name}${gives ? ` (${gives})` : ""} at x=${Math.floor(best.x)} z=${
        Math.floor(best.z)
      } (${away(Math.round(bestD))}, wandering)`,
    );
  });
  if (beyond.length) lines.push("", `Nearest within 40 tiles: ${beyond.join(", ")}.`);
  if (ripe || growing) {
    const soon = growing ? `; next ripens in ~${gameDuration(soonest)}` : "";
    lines.push("", `Crops in view: ${ripe} ripe, ${growing} growing${soon}.`);
  }
  const seen = sim.animals
    .map((a) => ({ a, d: Math.hypot(a.x - agent.x, a.z - agent.z) }))
    .filter(({ d }) => d <= r * 1.5);
  if (seen.length) {
    lines.push("", "Animals nearby:");
    SPECIES.forEach((def, species) => {
      const mine = seen.filter(({ a }) => a.species === species).sort((p, q) => p.d - q.d);
      if (!mine.length) return;
      const n = mine[0].a;
      const body = sim.catalog.byName(def.name);
      const product = def.productEvery && body ? sim.drops(body)[0]?.[0] : undefined;
      const mature = mine.filter(({ a }) => sim.tick >= a.readyAt);
      const ready = product
        ? `, ${mature.length} with ${product} ready` +
          (mature.length
            ? ` (the nearest of them at x=${Math.floor(mature[0].a.x)} z=${
              Math.floor(mature[0].a.z)
            })`
            : "")
        : "";
      lines.push(
        `  ${mine.length} ${def.name}${
          mine.length === 1 || def.name === "sheep" ? "" : "s"
        } — nearest at x=${Math.floor(n.x)} z=${Math.floor(n.z)} (${
          Math.round(mine[0].d)
        } tiles)${ready}`,
      );
    });
    lines.push(
      "  (Animals shy away from villagers walking right at them, and follow anyone carrying " +
        "their food: is_food_for in the Catalog. interact shears, milks or collects eggs when " +
        "theirs is ready.)",
    );
  }
  // Objects that move: where they are now and what it takes to move them.
  const things = sim.objects.list
    .filter((o) => sim.physics.shape(o.design)?.fixed === false)
    .map((o) => ({ o, c: sim.physics.center(o) }))
    .map((t) => ({ ...t, d: Math.hypot(t.c[0] - agent.x, t.c[2] - agent.z) }))
    .filter((t) => t.d <= r * 1.5)
    .sort((a, b) => a.d - b.d);
  if (things.length) {
    lines.push("", "Things that move:");
    for (const { o, c, d } of things.slice(0, 8)) {
      const mass = sim.physics.mass(o.design);
      const how = o.held === agent.id
        ? "you carry it"
        : o.held
        ? `carried by ${sim.agents.find((a) => a.id === o.held)?.name ?? "someone"}`
        : mass <= CARRY_MAX
        ? "carry or push"
        : mass <= PUSH_MAX
        ? "push"
        : "too heavy to move";
      const motion = !o.asleep && !o.held && Math.hypot(...o.vel) > 0.3 ? ", moving" : "";
      const on = o.held ? undefined : sim.objects.restsOn(o);
      lines.push(
        `  ${sim.catalog.get(o.design)?.name ?? "Object"} at x=${Math.floor(c[0])} z=${
          Math.floor(c[2])
        } (${Math.round(d)} tiles, ${kg(mass)}: ${how}${motion})${
          on ? `, on the ${sim.catalog.get(on.design)?.name ?? "Object"}` : ""
        }`,
      );
    }
    if (things.length > 8) lines.push(`  …and ${things.length - 8} more`);
  }
  // Doors, gates, wheels, windmills, lamps and levers: what each does now and where to use it.
  const mechanisms = mechanismsText(sim, agent.x, agent.z, r * 1.5);
  if (mechanisms.length) {
    lines.push(
      "",
      "Mechanisms:",
      ...mechanisms,
      "  (use swings a hinge with limits or a slider to its other end, switches motors, lamps " +
        'and flames, and flips levers; use with channel "name" tunes one.)',
    );
  }
  const fires = fireText(sim, agent.x, agent.z, r * 1.5);
  if (fires.length) {
    lines.push(
      "",
      `Fire! Burning within ${Math.round(r * 1.5)} tiles (^ marks it on the map):`,
      ...fires,
      "  (Fire spreads to touching things that burn; douse x z puts it out. Paths go round it.)",
    );
  }
  // Things of yours that rolled, slid or floated out of view, so they're never simply lost.
  const yours = sim.objects.list
    .filter((o) => (o.mover ?? o.by) === agent.name && sim.physics.shape(o.design)?.fixed === false)
    .map((o) => ({ o, c: sim.physics.center(o) }))
    .map((t) => ({ ...t, d: Math.hypot(t.c[0] - agent.x, t.c[2] - agent.z) }))
    .filter((t) => t.d > r * 1.5)
    .sort((a, b) => a.d - b.d);
  if (yours.length) {
    lines.push(
      "",
      `Yours out of view: ${
        yours.slice(0, 5).map(({ o, c, d }) =>
          `${sim.catalog.get(o.design)?.name ?? "Object"} at x=${Math.floor(c[0])} z=${
            Math.floor(c[2])
          } (${Math.round(d)} tiles${
            !o.asleep && !o.held && Math.hypot(...o.vel) > 0.3 ? ", moving" : ""
          })`
        ).join(", ")
      }${yours.length > 5 ? ` and ${yours.length - 5} more` : ""}.`,
    );
  }
  const schools = sim.schools
    .map((f) => ({ f, d: Math.hypot(f.x - agent.x, f.z - agent.z) }))
    .filter(({ f, d }) => f.count > 0 && d <= r * 1.5)
    .sort((a, b) => a.d - b.d);
  if (schools.length) {
    lines.push("", "Fish in view:");
    for (const { f, d } of schools) {
      lines.push(
        `  a school of ${FISH[f.species].name} at x=${Math.floor(f.x)} z=${Math.floor(f.z)} ` +
          `(${Math.round(d)} tiles, ${f.count} fish)`,
      );
    }
  }
  if (others.length) {
    lines.push("", "Other villagers:");
    for (const [i, o] of others.entries()) {
      const d = Math.hypot(o.x - agent.x, o.z - agent.z);
      lines.push(
        `  ${i < 9 ? i + 1 : "+"} ${o.name} at x=${Math.floor(o.x)} z=${Math.floor(o.z)} (${
          Math.round(d)
        } tile${Math.round(d) === 1 ? "" : "s"} away)`,
      );
    }
  }
  lines.push("", catalogSummary(sim));
  return lines.join("\n");
}

function gameDuration(ticks: number): string {
  const minutes = Math.round((ticks / TICKS_PER_DAY) * 24 * 60);
  const real = Math.round(ticks / TICK_HZ);
  const game = minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
  return `${game} game time (${real >= 60 ? `${Math.round(real / 60)} min` : `${real} s`} real)`;
}

import { BOARD_HANDLERS } from "./boardtools.ts";
import { BODY_HANDLERS } from "./bodytools.ts";
import { BUILD_HANDLERS } from "./buildtools.ts";
import { CATALOG_HANDLERS } from "./catalogtools.ts";
import { FARM_HANDLERS, objectThere } from "./farmtools.ts";
import { FIRE_HANDLERS } from "./firetools.ts";
import { parseExpression } from "./floatsee.ts";
import { BODY_SIZE, bodyRefusal, FLOATSEE_HANDLERS } from "./floatseetools.ts";
import { type Args, clock, type Handler, inventoryText, num, solidProp, walk } from "./jobs.ts";
import { JOINT_HANDLERS } from "./jointtools.ts";
import { describe } from "./look.ts";
import { MAKE_HANDLERS } from "./maketools.ts";
import { octile } from "./path.ts";
import { HOLD_TICKS, joinVillager, MAX_VILLAGERS } from "./sessiontools.ts";
import type { Sim } from "./sim.ts";
import { TICK_HZ } from "./time.ts";
import { mcpTools, TOOL_BY_NAME, TOOL_DEFS, type ToolDef } from "./tooldefs.ts";
import { steerJob, VEHICLE_HANDLERS } from "./vehicletools.ts";
import { VILLAGE_HANDLERS } from "./villagetools.ts";

export { BODY_SIZE, bodyRefusal, HOLD_TICKS, MAX_VILLAGERS, mcpTools, TOOL_DEFS, type ToolDef };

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
  ...FARM_HANDLERS,
  ...FLOATSEE_HANDLERS,

  look(sim, agent, args) {
    const requested = Number(args.radius ?? 6) | 0;
    const radius = Math.min(12, Math.max(3, requested));
    const text = describe(sim, agent, radius);
    return radius === requested ? text : `(radius is 3-12: mapping ${radius}.)\n${text}`;
  },

  walk_to(sim, agent, args) {
    if (agent.riding) return steerJob(sim, agent, args);
    const x = num(args.x, "x");
    const z = num(args.z, "z");
    if (sim.world.heightAt(x, z) < 0) throw new Error(`(${x}, ${z}) is outside the world.`);
    const blocked = solidProp(sim, x, z) ??
      (sim.world.objSolid[z * sim.world.sizeX + x] ? objectThere(sim, x, z) : undefined);
    if (blocked) {
      throw new Error(
        `You can't stand at (${x}, ${z}): ${
          blocked.replace(/ is in the way$/, " stands there")
        }, in the way (too tall, or light enough to ` +
          "kick away). Walk to a tile beside it.",
      );
    }
    return (function* () {
      yield* walk(sim, agent, (cx, cz) => cx === x && cz === z, octile(x, z), `(${x}, ${z})`);
      return "You arrive.";
    })();
  },

  say(sim, agent, args) {
    const text = String(args.text ?? "").slice(0, 140).trim();
    if (!text) throw new Error("Say something.");
    if (args.expression !== undefined && args.expression !== null) {
      sim.setExpression(agent, parseExpression(args.expression), TICK_HZ * 20);
    }
    sim.events.push({ type: "say", agent: agent.id, text });
    const fx = Math.floor(agent.x);
    const fz = Math.floor(agent.z);
    sim.fire("said", agent, fx, sim.world.heightAt(fx, fz), fz, text);
    return "Said.";
  },

  wait(_sim, agent, args) {
    const ticks = Math.round(Math.min(60, Math.max(1, Number(args.seconds) || 1)) * TICK_HZ);
    return (function* () {
      for (let i = 0; i < ticks; i++) {
        if (agent.chatPending) return "The human watching sent you a message.";
        yield;
      }
      return `You rest a while. ${inventoryText(agent)}`;
    })();
  },

  listen(_sim, agent, args) {
    const raw = args.seconds === undefined ? 30 : Number(args.seconds);
    const ticks = Math.round(Math.min(60, Math.max(1, Number.isFinite(raw) ? raw : 30)) * TICK_HZ);
    return (function* () {
      for (let i = 0; i < ticks; i++) {
        if (agent.chatPending || agent.notes.length) {
          return "The human watching sent you a message.";
        }
        yield;
      }
      return "No new chat messages from the human yet. Keep working on something fun, explore, " +
        "or call listen again to stay ready for chat.";
    })();
  },

  journal_write(sim, agent, args) {
    const text = String(args.text ?? "").slice(0, 1000).trim();
    if (!text) throw new Error("Write something.");
    agent.journal.push(`[Day ${sim.day()} ${clock(sim.timeOfDay())}] ${text}`);
    if (agent.journal.length > 50) agent.journal.shift();
    return "Noted.";
  },

  _whoami: (_sim, agent) => String(agent.id),

  journal_read: (_sim, agent) =>
    agent.journal.length ? agent.journal.join("\n") : "Your journal is empty.",
};

export function callTool(sim: Sim, session: string, name: string, args: Args, callId: number) {
  let agent = sim.sessions.get(session) ?? null;
  const done = (text: string, isError = false) => sim.finish(agent, callId, text, isError);
  try {
    if (name === "join") {
      const text = joinVillager(sim, session, args);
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
    const known = TOOL_BY_NAME.get(name)?.inputSchema.properties;
    const unknown = known && Object.keys(args ?? {}).filter((key) => !(key in known));
    if (unknown?.length) {
      const takes = Object.keys(known!);
      return done(
        `${name} doesn't take ${unknown.map((key) => `"${key}"`).join(", ")}. ` +
          (takes.length ? `It takes ${takes.join(", ")}.` : "It takes no arguments."),
        true,
      );
    }
    const out = handler(sim, agent, args ?? {});
    if (typeof out === "string") done(out);
    else sim.enqueue(agent, callId, out);
  } catch (err) {
    done(err instanceof Error ? err.message : String(err), true);
  }
}

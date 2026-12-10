import { FIRE_LIMITS, type Target } from "./fire.ts";
import { areaArgs, type Handler, num, reach, work } from "./jobs.ts";
import type { Sim } from "./sim.ts";
import { Anim } from "./sim_types.ts";
import { TICK_HZ } from "./time.ts";

export function fireText(sim: Sim, x: number, z: number, radius: number): string[] {
  const fire = sim.wildfire;
  const nearby = [...fire.burning.values()]
    .map((burn) => {
      const [x0, x1, , , z0, z1] = fire.box(burn);
      const cx = (x0 + x1) / 2;
      const cz = (z0 + z1) / 2;
      return { burn, cx, cz, dist: Math.hypot(cx - x, cz - z) };
    })
    .filter((entry) => entry.dist <= radius)
    .sort((a, b) => a.dist - b.dist);
  if (!nearby.length) return [];
  const lines = nearby.slice(0, 8).map(({ burn, cx, cz, dist }) => {
    const [, y] = fire.place(burn);
    const secondsLeft = Math.max(1, Math.round((burn.until - sim.tick) / TICK_HZ));
    return `  ${fire.nameOf(burn)} at x=${Math.floor(cx)} z=${Math.floor(cz)}${
      burn.kind === "block" ? ` y=${y}` : ""
    } (${Math.round(dist)} tile${
      Math.round(dist) === 1 ? "" : "s"
    }; burnt through in ~${secondsLeft} s)`;
  });
  if (nearby.length > 8) lines.push(`  …and ${nearby.length - 8} more`);
  return lines;
}

export const FIRE_HANDLERS: Record<string, Handler> = {
  ignite(sim, agent, args) {
    const x = num(args.x, "x");
    const z = num(args.z, "z");
    const y = args.y === undefined || args.y === null ? undefined : num(args.y, "y");
    if (sim.world.heightAt(x, z) < 0) throw new Error(`(${x}, ${z}) is outside the world.`);
    const fire = sim.wildfire;
    const pickTarget = (): Target | string => {
      const targets = fire.targetsAt(x, z, y);
      let reason = "";
      for (const target of targets) {
        const refusal = fire.refusal(target);
        if (!refusal) return target;
        reason ||= refusal;
      }
      return reason || "there's nothing there to burn";
    };
    const initial = pickTarget();
    if (typeof initial === "string" && initial.includes("already burning")) {
      throw new Error(`${initial[0].toUpperCase()}${initial.slice(1)} at (${x}, ${z}).`);
    }
    if (typeof initial === "string") {
      throw new Error(
        `Nothing at (${x}, ${z}) will catch: ${initial}. Logs, planks, thatch, trees, crops and ` +
          "Objects made of them burn; grass, dirt, sand and stone don't.",
      );
    }
    if (fire.burning.size >= FIRE_LIMITS.burning) {
      throw new Error(
        `${FIRE_LIMITS.burning} things are burning already, as many as a world allows at once. ` +
          "Wait for some to burn out, or douse them.",
      );
    }
    return (function* () {
      yield* reach(sim, agent, x, z, y);
      yield* work(agent, Anim.Build, 20);
      const target = pickTarget();
      if (typeof target === "string") throw new Error(`It won't catch now: ${target}.`);
      const refusal = fire.light(target, agent.name, false);
      if (refusal) throw new Error(`It won't catch: ${refusal}.`);
      return `You set the ${target.name} at (${x}, ${z}) alight. Fire spreads slowly to touching ` +
        "things that burn and burns them away; douse puts it out (look lists what's burning). " +
        `${fire.burning.size} thing${fire.burning.size === 1 ? "" : "s"} burning in the world.`;
    })();
  },

  douse(sim, agent, args) {
    const { x0, z0, width, depth } = areaArgs(args);
    const fire = sim.wildfire;
    const firesInArea = () =>
      [...fire.burning].filter(([, burn]) => {
        const [bx0, bx1, , , bz0, bz1] = fire.box(burn);
        return bx1 > x0 && bx0 < x0 + width && bz1 > z0 && bz0 < z0 + depth;
      });
    if (!firesInArea().length) {
      const nearest = [...fire.burning.values()]
        .map((burn) => {
          const [bx0, bx1, , , bz0, bz1] = fire.box(burn);
          const cx = (bx0 + bx1) / 2;
          const cz = (bz0 + bz1) / 2;
          return { burn, cx, cz, dist: Math.hypot(cx - x0 - width / 2, cz - z0 - depth / 2) };
        })
        .sort((a, b) => a.dist - b.dist)[0];
      throw new Error(
        "Nothing is burning there." +
          (nearest
            ? ` The nearest fire is the ${fire.nameOf(nearest.burn)} at x=${
              Math.floor(nearest.cx)
            } z=${Math.floor(nearest.cz)}.`
            : " Nothing is burning anywhere."),
      );
    }
    return (function* () {
      const extinguished: string[] = [];
      const unreachable = new Set<string>();
      for (let guard = 0; guard < 64; guard++) {
        const remaining = firesInArea()
          .filter(([key]) => !unreachable.has(key))
          .map(([key, burn]) => {
            const [bx0, bx1, , , bz0, bz1] = fire.box(burn);
            const cx = (bx0 + bx1) / 2;
            const cz = (bz0 + bz1) / 2;
            return { key, burn, cx, cz, dist: Math.hypot(cx - agent.x, cz - agent.z) };
          })
          .sort((a, b) => a.dist - b.dist);
        if (!remaining.length) break;
        const { key, burn, cx, cz } = remaining[0];
        const name = fire.nameOf(burn);
        try {
          yield* reach(sim, agent, Math.floor(cx), Math.floor(cz));
        } catch {
          unreachable.add(key);
          continue;
        }
        yield* work(agent, Anim.Harvest, 16);
        if (fire.burning.has(key)) {
          fire.out(key);
          extinguished.push(name);
        }
      }
      const remaining = firesInArea().length;
      return (extinguished.length
        ? `You put out ${extinguished.length}: ${extinguished.join(", ")}.`
        : "The fire was out.") +
        (unreachable.size ? ` You couldn't get near ${unreachable.size} of them.` : "") +
        (remaining ? ` ${remaining} still burning in that area.` : "") +
        (fire.burning.size ? ` ${fire.burning.size} burning in the world (look lists them).` : "");
    })();
  },
};

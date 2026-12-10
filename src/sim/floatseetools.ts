import type { DesignContent } from "./catalog_types.ts";
import { applyFloatseeArgs, parseExpression } from "./floatsee.ts";
import type { Handler } from "./jobs.ts";
import { partBounds } from "./objects.ts";
import { TICK_HZ } from "./time.ts";
import { BODY_SIZE } from "./tooltypes.ts";

export { BODY_SIZE };

export function bodyRefusal(design: DesignContent): string | void {
  if (!design.parts.some((part) => part.role === "body")) {
    return 'none of its parts has the role "body"';
  }
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const part of design.parts) {
    const [minCorner, maxCorner] = partBounds(part);
    for (let axis = 0; axis < 3; axis++) {
      lo[axis] = Math.min(lo[axis], minCorner[axis]);
      hi[axis] = Math.max(hi[axis], maxCorner[axis]);
    }
  }
  const round2 = (value: number) => Math.round(value * 100) / 100;
  if (hi[0] - lo[0] > BODY_SIZE[0] || hi[2] - lo[2] > BODY_SIZE[2]) {
    return `it's ${round2(hi[0] - lo[0])} × ${round2(hi[2] - lo[2])} across; a body fits in ` +
      `${BODY_SIZE[0]} × ${BODY_SIZE[2]}`;
  }
  if (hi[1] > BODY_SIZE[1]) {
    return `it's ${round2(hi[1])} tall; a body is at most ${BODY_SIZE[1]}`;
  }
  if (lo[1] < -0.1) return "it reaches below the ground (y < 0)";
  if (Math.abs((lo[0] + hi[0]) / 2 - 0.5) > 0.35 || Math.abs((lo[2] + hi[2]) / 2 - 0.5) > 0.35) {
    return "it isn't centered on (0.5, 0, 0.5), where a villager stands";
  }
}

export const FLOATSEE_HANDLERS: Record<string, Handler> = {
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
    const expression = parseExpression(args.expression);
    const seconds = args.duration === undefined
      ? 60
      : Math.min(300, Math.max(1, Number(args.duration) || 60));
    sim.setExpression(agent, expression, Math.round(seconds * TICK_HZ));
    return `Expression set to "${expression}".`;
  },

  set_body(sim, agent, args) {
    const entry = sim.catalog.resolve(args.design, "Design");
    if (entry.kind !== "design") {
      throw new Error(`"${entry.name}" is a ${entry.kind}, not a Design.`);
    }
    const live = sim.catalog.current(entry);
    if (!live) throw new Error(`"${entry.name}" is retired, so nobody takes its shape now.`);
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
    const refusal = bodyRefusal(live.content as DesignContent);
    if (refusal) throw new Error(`"${live.name}" can't be a body: ${refusal}.`);
    agent.body = live.id;
    sim.agentsVersion++;
    return `You now look like "${live.name}". Anyone watching sees the change.`;
  },
};

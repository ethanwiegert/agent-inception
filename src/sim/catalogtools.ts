import {
  type DesignContent,
  ENGINE_RELATIONS,
  type Entry,
  KINDS,
  LEVELS,
  LIMITS,
  type MaterialContent,
  NATURE,
  type Proposal,
  type RelationContent,
} from "./catalog_types.ts";
import { type Args, clock, gameMinutes, type Handler } from "./jobs.ts";
import { costText, designCost } from "./objects.ts";
import type { RuleContent } from "./rule_schema.ts";
import type { Sim } from "./sim.ts";
import type { Agent } from "./sim_types.ts";
import { TICK_HZ } from "./time.ts";
import { AUTHOR_LIMITS, CATALOG_PAGE_SIZE } from "./tooltypes.ts";
import { food, fraction, lockedIn, unlockLevel, worth } from "./worth.ts";

export { AUTHOR_LIMITS };

export const CATALOG_HANDLERS: Record<string, Handler> = {
  catalog_find: (sim, _agent, args) => findEntries(sim, args),
  catalog_get: (sim, _agent, args) => describeEntry(sim, sim.catalog.resolve(args.entry)),

  catalog_add(sim, agent, args) {
    ensureAuthoringBudget(sim, agent);
    const entry = sim.catalog.add(
      { kind: args.kind, name: args.name, description: args.description, content: args.content },
      agent.name,
      sim.tick,
    );
    recordAuthoring(sim, agent, `added ${entry.kind} "${entry.name}"`);
    return `Added #${entry.id} ${entry.kind} "${entry.name}". ${postAddHint(sim, entry)} ${
      authoringBudgetText(sim, agent)
    }`;
  },

  catalog_fork(sim, agent, args) {
    const source = sim.catalog.resolve(args.from);
    ensureAuthoringBudget(sim, agent);
    const entry = sim.catalog.fork(
      source,
      { name: args.name, description: args.description, changes: args.changes },
      agent.name,
      sim.tick,
    );
    recordAuthoring(sim, agent, `forked "${source.name}" into "${entry.name}"`);
    return `Forked #${source.id} "${source.name}" into #${entry.id} "${entry.name}". ${
      postAddHint(sim, entry)
    } ${authoringBudgetText(sim, agent)}`;
  },

  propose(sim, agent, args) {
    const catalog = sim.catalog;
    const entry = catalog.resolve(args.entry);
    const replacement = args.replacement === undefined || args.replacement === null ||
        args.replacement === ""
      ? null
      : catalog.resolve(args.replacement, "replacement");
    const proposal = catalog.propose(
      agent.name,
      entry,
      args.action,
      replacement,
      args.reason,
      sim.tick,
      sim.tick + sim.ticksPerDay,
    );
    sim.events.push({
      type: "catalog",
      agent: agent.id,
      text: `proposes to ${proposalSummary(sim, proposal)}: “${proposal.reason}”`,
    });
    sim.settleProposals();
    if (proposal.status !== "open") {
      return `Proposal #${proposal.id} ${proposal.status} at once (${proposal.outcome}): every active villager has ` +
        "voted.";
    }
    return `Proposal #${proposal.id} is open until ${
      formatTickTime(sim, proposal.closes)
    }. Other villagers can vote ` +
      "with vote; it closes early once everyone active has voted.";
  },

  vote(sim, agent, args) {
    const proposal = sim.catalog.vote(agent.name, args.proposal, args.yes, args.reason);
    const reason = proposal.votes.find(([voter]) => voter === agent.name)![2];
    sim.events.push({
      type: "catalog",
      agent: agent.id,
      text: `votes ${args.yes ? "yes" : "no"} on #${proposal.id} (${
        proposalSummary(sim, proposal)
      })${reason ? `: “${reason}”` : ""}`,
    });
    sim.settleProposals();
    return proposal.status === "open"
      ? `Voted ${args.yes ? "yes" : "no"} on #${proposal.id} (a new vote replaces your old one). ${
        voteTally(proposal)
      }; open until ${formatTickTime(sim, proposal.closes)}.`
      : `Voted. Proposal #${proposal.id} ${proposal.status} (${proposal.outcome}).`;
  },

  proposals(sim) {
    const all = sim.catalog.proposals;
    const open = all.filter((p) => p.status === "open");
    const closed = all.filter((p) => p.status !== "open").slice(-8).reverse();
    const lines = [open.length ? "Open:" : "No open proposals."];
    for (const proposal of open) {
      lines.push(
        `  #${proposal.id} ${proposal.by}: ${proposalSummary(sim, proposal)} (${
          voteTally(proposal)
        }; until ${formatTickTime(sim, proposal.closes)})`,
        ...proposal.votes.map(([voter, yes, why]) =>
          `    ${voter} ${yes ? "yes" : "no"}${why ? `: “${why}”` : ""}`
        ),
      );
    }
    if (closed.length) {
      lines.push("Recent decisions:");
      for (const proposal of closed) {
        lines.push(
          `  #${proposal.id} ${
            proposalSummary(sim, proposal)
          }: ${proposal.status} (${proposal.outcome}), by ${proposal.by}`,
        );
      }
    }
    lines.push(
      `Active villagers (vote counts wait for them): ${sim.activeVillagers().join(", ")}.`,
    );
    return lines.join("\n");
  },
};

export function catalogSummary(sim: Sim): string {
  const catalog = sim.catalog;
  const entries = catalog.entries;
  let villagerEntries = 0;
  let latest: Entry | undefined;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (!entry || entry.author === NATURE) continue;
    villagerEntries++;
    if (!latest && entry.kind !== "relation") latest = entry;
  }
  const openCount = catalog.open().length;
  return `Catalog: ${entries.length} entries (${villagerEntries} by villagers)` +
    (latest ? `, newest ${latest.kind} "${latest.name}" by ${latest.author}` : "") +
    (openCount ? `; ${openCount} open proposal${openCount === 1 ? "" : "s"} — see proposals` : "") +
    ". Browse with catalog_find.";
}

function ensureAuthoringBudget(sim: Sim, agent: Agent) {
  const hour = sim.ticksPerDay / 24;
  agent.authored = agent.authored.filter((tick) => sim.tick - tick < sim.ticksPerDay);
  const lastHour = agent.authored.filter((tick) => sim.tick - tick < hour);
  if (lastHour.length >= AUTHOR_LIMITS.hour) {
    const wait = Math.ceil((lastHour[0] + hour - sim.tick) / (sim.ticksPerDay / 1440));
    throw new Error(
      `You've added ${AUTHOR_LIMITS.hour} entries this game hour. Try again in ~${wait} game ` +
        "minutes.",
    );
  }
  if (agent.authored.length >= AUTHOR_LIMITS.day) {
    throw new Error(`You've added ${AUTHOR_LIMITS.day} entries today. Try again tomorrow.`);
  }
}

function authoringBudgetText(sim: Sim, agent: Agent): string {
  const used = agent.authored.filter((tick) => sim.tick - tick < sim.ticksPerDay / 24).length;
  return `(${used} of ${AUTHOR_LIMITS.hour} adds used this game hour; a game hour is ` +
    `${Math.round(sim.ticksPerDay / 24 / TICK_HZ)} real seconds at 1×.)`;
}

function recordAuthoring(sim: Sim, agent: Agent, text: string) {
  agent.authored.push(sim.tick);
  sim.events.push({ type: "catalog", agent: agent.id, text });
}

function postAddHint(sim: Sim, entry: Entry): string {
  if (entry.kind === "rule") return "It's live now; check how it fires with catalog_get.";
  if (entry.kind === "relation") {
    const rel = entry.content as RelationContent;
    if (rel.type !== "made_from") return "";
    const made = sim.catalog.get(rel.from)!.name;
    const from = sim.catalog.get(rel.to)!.name;
    return `A recipe: craft "${made}" makes ${rel.count} from each ${from}.`;
  }
  return "Anyone can read it with catalog_get.";
}

function formatTickTime(sim: Sim, tick: number): string {
  const day = Math.floor((tick + sim.dayOffset) / sim.ticksPerDay) + 1;
  const at = `Day ${day} ${clock(((tick + sim.dayOffset) % sim.ticksPerDay) / sim.ticksPerDay)}`;
  if (tick <= sim.tick) return at;
  const minutes = Math.ceil((tick - sim.tick) / TICK_HZ / 60);
  return `${at} (~${minutes} real min at 1×)`;
}

function voteTally(proposal: Proposal): string {
  const yes = proposal.votes.filter(([, votedYes]) => votedYes).length;
  return `${yes} yes, ${proposal.votes.length - yes} no`;
}

function proposalSummary(sim: Sim, proposal: Proposal): string {
  const entry = sim.catalog.get(proposal.entry)!;
  return proposal.action === "retire"
    ? `retire #${entry.id} "${entry.name}"`
    : `replace #${entry.id} "${entry.name}" with #${proposal.replacement} "${
      sim.catalog.get(proposal.replacement!)!.name
    }"`;
}

function retirementTag(sim: Sim, entry: Entry): string {
  if (!entry.retired) return "";
  if (entry.replacedBy === null) return " [retired]";
  return ` [replaced by #${entry.replacedBy} "${sim.catalog.get(entry.replacedBy)!.name}"]`;
}

function formatEntryLine(sim: Sim, entry: Entry): string {
  let extra = "";
  if (entry.kind === "material") {
    const material = entry.content as MaterialContent;
    const fills = food(sim.catalog, entry);
    extra = ` (density ${material.density}, hardness ${material.hardness}${
      material.burns ? ", burns" : ""
    }${material.glows ? `, glows ${material.glows}` : ""}${
      fills ? `, food ${Math.round(fills * 100)}%` : ""
    })`;
  }
  const level = entry.kind === "relation" || entry.kind === "rule"
    ? 0
    : unlockLevel(sim.catalog, entry);
  if (level) extra += ` [unlocks at a ${LEVELS[level]}]`;
  const author = entry.author === NATURE ? NATURE : entry.author;
  const desc = entry.description ? ` — ${entry.description}` : "";
  return `#${entry.id} ${entry.kind} "${entry.name}" by ${author}${extra}${
    retirementTag(sim, entry)
  }${desc}`;
}

function compilePropertyFilter(expr: string): (entry: Entry) => boolean {
  const match = /^\s*([a-z_]+)\s*(?:(<=|>=|!=|=|<|>)\s*(.+?))?\s*$/i.exec(expr);
  if (!match) throw new Error('property looks like "burns", "density>2" or "pattern=planks".');
  const [, key, op, rawValue] = match;
  if (op && !/^[\w .#-]+$/.test(rawValue)) {
    throw new Error('property looks like "burns", "density>2" or "pattern=planks".');
  }
  if (op && op !== "=" && op !== "!=" && !Number.isFinite(Number(rawValue))) {
    throw new Error(`"${op}" compares numbers, like "density${op}2".`);
  }
  return (entry) => {
    const raw = (entry.content as unknown as Record<string, unknown>)[key];
    if (!op) return Boolean(raw);
    if (raw === undefined) return false;
    if (typeof raw === "boolean" && rawValue !== "true" && rawValue !== "false") {
      throw new Error(`"${key}" is true or false.`);
    }
    const target = typeof raw === "number"
      ? Number(rawValue)
      : typeof raw === "boolean"
      ? rawValue === "true"
      : rawValue.toLowerCase();
    const value = typeof raw === "string" ? raw.toLowerCase() : raw;
    switch (op) {
      case "=":
        return value === target;
      case "!=":
        return value !== target;
      case "<":
        return (value as number) < (target as number);
      case "<=":
        return (value as number) <= (target as number);
      case ">":
        return (value as number) > (target as number);
      default:
        return (value as number) >= (target as number);
    }
  };
}

function findEntries(sim: Sim, args: Args): string {
  const catalog = sim.catalog;
  const filters: ((entry: Entry) => boolean)[] = [];
  const criteria: string[] = [];
  if (args.kind !== undefined && args.kind !== "") {
    const kind = String(args.kind).toLowerCase();
    if (!(KINDS as readonly string[]).includes(kind)) {
      throw new Error(`kind must be one of ${KINDS.join(", ")}.`);
    }
    filters.push((entry) => entry.kind === kind);
    criteria.push(`kind ${kind}`);
  }
  if (typeof args.text === "string" && args.text.trim()) {
    const words = args.text.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
    filters.push((entry) => {
      const haystack = `${entry.name} ${entry.description} ${JSON.stringify(entry.content)}`
        .toLowerCase();
      return words.every((word) => haystack.includes(word));
    });
    criteria.push(`text "${args.text.trim().slice(0, 40)}"`);
  }
  if (typeof args.author === "string" && args.author.trim()) {
    const author = args.author.trim().toLowerCase();
    filters.push((entry) => entry.author.toLowerCase() === author);
    criteria.push(`author ${author}`);
  }
  if (typeof args.property === "string" && args.property.trim()) {
    filters.push(compilePropertyFilter(args.property.slice(0, 60)));
    criteria.push(`property ${args.property.trim().slice(0, 60)}`);
  }
  if (args.related_to !== undefined && args.related_to !== "") {
    const hub = catalog.resolve(args.related_to);
    const connected = new Set<number>();
    for (const relation of catalog.relationsOf(hub.id)) {
      const content = relation.content as RelationContent;
      connected.add(relation.id).add(content.from).add(content.to);
    }
    connected.delete(hub.id);
    filters.push((entry) => connected.has(entry.id));
    criteria.push(`related to "${hub.name}"`);
  }
  if (!args.include_retired) filters.push((entry) => !entry.retired);
  if (!criteria.length) return catalogOverview(sim);

  const matches = catalog.entries.filter((entry) => entry && filters.every((fn) => fn(entry)));
  const page = Math.max(1, Math.floor(Number(args.page) || 1));
  const shown = matches.slice((page - 1) * CATALOG_PAGE_SIZE, page * CATALOG_PAGE_SIZE);
  if (!matches.length) return `No entries match ${criteria.join(", ")}.`;
  const more = matches.length > page * CATALOG_PAGE_SIZE ? `\nMore with page ${page + 1}.` : "";
  return `${matches.length} match ${criteria.join(", ")}:\n${
    shown.map((entry) => formatEntryLine(sim, entry)).join("\n")
  }${more}`;
}

function catalogOverview(sim: Sim): string {
  const catalog = sim.catalog;
  const counts = KINDS.map((kind) => {
    const n = catalog.entries.filter((entry) => entry && entry.kind === kind && !entry.retired)
      .length;
    return `${n} ${kind}${n === 1 ? "" : "s"}`;
  });
  const recent = catalog.entries.filter((entry) => entry && entry.author !== NATURE).slice(-8)
    .reverse();
  return [
    `The Catalog holds ${counts.join(", ")} (retired ones hidden).`,
    "Materials are what things are made of; Parts are shapes the engine simulates; Designs are " +
    "recipes of blocks and parts; Rules say when something happens and what the engine does; " +
    "Relations connect entries. Filter with kind, text, author, property or related_to.",
    recent.length ? "Newest by villagers:" : "Villagers haven't added anything yet. Be the first.",
    ...recent.map((entry) => `  ${formatEntryLine(sim, entry)}`),
  ].join("\n");
}

function addedLine(sim: Sim, entry: Entry): string {
  if (entry.author === NATURE) return "Added by nature with the world.";
  const age = gameMinutes(((sim.tick - entry.created) / sim.ticksPerDay) * 24 * 60);
  return `Added ${age === "just now" ? age : `${age} ago`} by ${entry.author}.`;
}

function describeEntry(sim: Sim, entry: Entry): string {
  const catalog = sim.catalog;
  const lines = [formatEntryLine(sim, entry), addedLine(sim, entry)];
  if (entry.forkedFrom !== null) {
    const parent = catalog.get(entry.forkedFrom)!;
    lines.push(`Forked from #${parent.id} "${parent.name}" by ${parent.author}.`);
  }
  const content = entry.kind === "relation" ? formatRelation(sim, entry) : JSON.stringify(
    entry.content,
    (key, value) => (key === "if" && value === null ? undefined : value),
  );
  lines.push(`Content: ${content}`);
  if (entry.kind === "material") {
    const fills = food(catalog, entry);
    const declared = (entry.content as MaterialContent).food ?? 0;
    lines.push(
      `Worth ${
        fraction(worth(catalog, entry))
      } of a log (recipes pass worth along; nothing is worth less ` +
        `than ${fraction(LIMITS.worthFloor)}).` +
        (fills
          ? ` Food: one fills ${Math.round(fills * 100)}% of a villager's hunger` +
            (fills < declared - 1e-9 ? " (no more than what it's made of)." : ".")
          : declared
          ? " It says it's food, but what it's made of feeds nobody, so it fills nothing."
          : ""),
    );
  }
  if (entry.kind === "material" || entry.kind === "part" || entry.kind === "design") {
    const locked = lockedIn(catalog, entry, -1).filter((name) =>
      unlockLevel(catalog, catalog.byName(name)!) > 0
    );
    if (locked.length) {
      lines.push(
        `Village Life: ${
          locked.map((name) =>
            `${name} unlocks at a ${LEVELS[unlockLevel(catalog, catalog.byName(name)!)]}`
          ).join(", ")
        }; the village is ${sim.village.levelText()}${
          sim.village.life ? "" : " (Sandbox: all open)"
        }.`,
      );
    }
  }
  if (entry.kind === "design" && !(entry.content as DesignContent).habitat) {
    lines.push(`To build it: ${costText(designCost(entry.content as DesignContent))}.`);
  }
  const forks = catalog.forksOf(entry.id);
  if (forks.length) {
    lines.push(
      `Forks: ${
        forks.slice(0, 12).map((fork) => `#${fork.id} "${fork.name}" by ${fork.author}`).join(", ")
      }`,
    );
  }
  if (entry.kind !== "relation") {
    const relations = catalog.relationsOf(entry.id).filter((rel) => !rel.retired);
    if (relations.length) {
      lines.push(
        "Relations:",
        ...relations.slice(0, 20).map((rel) => `  #${rel.id} ${formatRelation(sim, rel)}`),
      );
    }
  }
  const proposals = catalog.proposals.filter((p) =>
    p.entry === entry.id || p.replacement === entry.id
  );
  if (proposals.length) {
    lines.push(
      "Proposals:",
      ...proposals.slice(-5).map((proposal) =>
        `  #${proposal.id} ${
          proposalSummary(sim, proposal)
        } by ${proposal.by}: ${proposal.status}` +
        (proposal.status === "open" ? ` (${voteTally(proposal)})` : ` (${proposal.outcome})`)
      ),
    );
  }
  if (entry.kind === "rule") {
    const stat = sim.rules.stats.get(entry.id);
    const rule = entry.content as RuleContent;
    const trigger = "event" in rule.when
      ? `on ${rule.when.event}${rule.when.what ? ` of "${rule.when.what}"` : ""}`
      : "every" in rule.when
      ? `every ${rule.when.every} game minutes`
      : `daily at ${rule.when.daily}:00`;
    lines.push(
      `Runs ${trigger}. Fired ${stat?.fired ?? 0} time${stat?.fired === 1 ? "" : "s"}, for anyone` +
        (stat?.dropped ? `, ${stat.dropped} dropped by the limits` : "") +
        (stat?.skipped ? `; last skipped effect: ${stat.skipped}` : "") + ".",
    );
  }
  return lines.join("\n");
}

function formatRelation(sim: Sim, entry: Entry): string {
  const rel = entry.content as RelationContent;
  const from = sim.catalog.get(rel.from)!;
  const to = sim.catalog.get(rel.to)!;
  const freeLabel = (ENGINE_RELATIONS as readonly string[]).includes(rel.type)
    ? ""
    : " (free label)";
  const count = rel.count !== 1 ? `${rel.count} × ` : "";
  const hours = rel.hours !== undefined ? ` in ${rel.hours} game hours` : "";
  return `${count}"${from.name}" ${rel.type} "${to.name}"${hours}${freeLabel}`;
}

import { CatalogMirror } from "./catalog_store.ts";
import {
  AUTHORED_KINDS,
  type CatalogSave,
  type Entry,
  type Kind,
  KINDS,
  LIMITS,
  NATURE,
  type Proposal,
  type RelationContent,
} from "./catalog_types.ts";
import { validateCatalogContent } from "./catalog_validate.ts";
import { seedNature } from "./nature.ts";
import {
  cleanName as cleanBoundedName,
  cleanText,
  isPlainObject as isObject,
  numberInRange as numberIn,
  onlyAllowedKeys as onlyKeys,
} from "./text.ts";

export * from "./catalog_types.ts";
export { CatalogMirror } from "./catalog_store.ts";
export { cleanText, isObject, numberIn, onlyKeys };

const MAX_OPEN_PROPOSALS_PER_VILLAGER = 3;

export function cleanName(value: unknown): string {
  return cleanBoundedName(value, LIMITS.name);
}

let pristineNatureCatalog: Catalog | null = null;

export function natureCatalog(): Catalog {
  return pristineNatureCatalog ??= Catalog.create();
}

export class Catalog extends CatalogMirror {
  static create(): Catalog {
    const catalog = new Catalog();
    seedNature(catalog);
    return catalog;
  }

  add(
    draft: { kind: unknown; name?: unknown; description?: unknown; content: unknown },
    author: string,
    tick: number,
    forkedFrom: number | null = null,
  ): Entry {
    if (this.entries.length >= LIMITS.entries) {
      throw new Error(`The Catalog is full (${LIMITS.entries} entries).`);
    }
    const kind = String(draft.kind ?? "").toLowerCase() as Kind;
    if (!KINDS.includes(kind)) {
      throw new Error(`kind must be one of ${AUTHORED_KINDS.join(", ")}.`);
    }
    if (kind === "part" && author !== NATURE) {
      throw new Error("Only the engine adds Parts. Use the existing ones in your Designs.");
    }
    let raw = draft.content;
    if (typeof raw === "string") {
      try {
        raw = JSON.parse(raw);
      } catch {
        throw new Error("content must be a JSON object.");
      }
    }
    if (!isObject(raw)) throw new Error("content must be a JSON object.");
    if (JSON.stringify(raw).length > LIMITS.content) {
      throw new Error(`content is too big (at most ${LIMITS.content} characters of JSON).`);
    }
    const content = validateCatalogContent(kind, raw, this, author);
    let name: string;
    if (kind === "relation") {
      const relation = content as RelationContent;
      const duplicate = this.relationsOf(relation.from).some((existing) => {
        const other = existing.content as RelationContent;
        return !existing.retired && other.type === relation.type &&
          other.from === relation.from && other.to === relation.to;
      });
      if (duplicate) throw new Error("That relation is already in the Catalog.");
      name = `${this.get(relation.from)!.name} ${relation.type} ${this.get(relation.to)!.name}`;
    } else {
      name = cleanName(draft.name);
    }
    const taken = this.byName(name);
    if (taken) {
      throw new Error(`"${taken.name}" is taken (#${taken.id}). Pick another name or fork it.`);
    }
    const entry: Entry = {
      id: this.entries.length + 1,
      kind,
      name,
      description: cleanText(draft.description, "description", LIMITS.description),
      author,
      created: tick,
      forkedFrom,
      content,
      retired: false,
      replacedBy: null,
    };
    this.insertEntry(entry);
    this.version++;
    return entry;
  }

  fork(
    from: Entry,
    draft: { name?: unknown; description?: unknown; changes?: unknown },
    author: string,
    tick: number,
  ): Entry {
    if (from.kind === "part") throw new Error("Parts belong to the engine and can't be forked.");
    let changes = draft.changes ?? {};
    if (typeof changes === "string") {
      try {
        changes = JSON.parse(changes);
      } catch {
        throw new Error("changes must be a JSON object.");
      }
    }
    if (!isObject(changes)) throw new Error("changes must be a JSON object.");
    const content = { ...structuredClone(from.content), ...structuredClone(changes) };
    return this.add(
      {
        kind: from.kind,
        name: draft.name,
        description: draft.description ?? from.description,
        content,
      },
      author,
      tick,
      from.id,
    );
  }

  open(): Proposal[] {
    return this.proposals.filter((proposal) => proposal.status === "open");
  }

  propose(
    by: string,
    entry: Entry,
    action: unknown,
    replacement: Entry | null,
    reason: unknown,
    tick: number,
    closes: number,
  ): Proposal {
    if (action !== "retire" && action !== "replace") {
      throw new Error('action must be "retire" or "replace".');
    }
    const why = cleanText(reason, "reason", LIMITS.reason);
    if (!why) throw new Error("Give a reason, so the other villagers know why.");
    const clash = this.open().find((proposal) => proposal.entry === entry.id);
    if (clash) throw new Error(`Proposal #${clash.id} about "${entry.name}" is already open.`);
    const openByAuthor = this.open().filter((proposal) => proposal.by === by).length;
    if (openByAuthor >= MAX_OPEN_PROPOSALS_PER_VILLAGER) {
      throw new Error(
        `You already have ${MAX_OPEN_PROPOSALS_PER_VILLAGER} open proposals. Wait for one to close.`,
      );
    }
    if (action === "retire") {
      if (entry.retired) throw new Error(`"${entry.name}" is already retired.`);
      if (replacement) throw new Error('Leave out replacement to retire, or use action "replace".');
    } else {
      if (!replacement) throw new Error("Say which entry replaces it (replacement).");
      if (entry.replacedBy !== null) throw new Error(`"${entry.name}" is already replaced.`);
      this.checkReplacement(entry, replacement);
    }
    const proposal: Proposal = {
      id: this.proposals.length + 1,
      by,
      entry: entry.id,
      action,
      replacement: replacement?.id ?? null,
      reason: why,
      opened: tick,
      closes,
      votes: [[by, true, why]],
      status: "open",
      closed: null,
      outcome: "",
    };
    this.proposals.push(proposal);
    this.version++;
    return proposal;
  }

  vote(voter: string, ref: unknown, yes: unknown, reason?: unknown): Proposal {
    const proposal = this.proposals[Number(String(ref ?? "").replace("#", "")) - 1];
    if (!proposal) throw new Error(`There is no proposal #${ref}. See proposals.`);
    if (proposal.status !== "open") {
      throw new Error(`Proposal #${proposal.id} already ${proposal.status}.`);
    }
    if (typeof yes !== "boolean") throw new Error("yes must be true or false.");
    const why = cleanText(reason, "reason", LIMITS.reason);
    const existingVote = proposal.votes.find(([name]) => name === voter);
    if (existingVote) {
      existingVote[1] = yes;
      existingVote[2] = why;
    } else {
      proposal.votes.push([voter, yes, why]);
    }
    this.version++;
    return proposal;
  }

  settle(tick: number, active: string[]): Proposal[] {
    const closed: Proposal[] = [];
    for (const proposal of this.proposals) {
      if (proposal.status !== "open") continue;
      const voted = new Set(proposal.votes.map(([name]) => name));
      if (tick < proposal.closes && !active.every((name) => voted.has(name))) continue;
      const yesCount = proposal.votes.filter(([, voteYes]) => voteYes).length;
      const noCount = proposal.votes.length - yesCount;
      const entry = this.get(proposal.entry)!;
      const replacement = proposal.replacement === null ? null : this.get(proposal.replacement)!;
      proposal.closed = tick;
      proposal.status = "failed";
      if (yesCount <= noCount) {
        proposal.outcome = `${yesCount} yes, ${noCount} no`;
      } else if (proposal.action === "retire" && entry.retired) {
        proposal.outcome = "it was already retired";
      } else if (replacement && (replacement.retired || entry.replacedBy !== null)) {
        proposal.outcome = "the replacement was retired meanwhile";
      } else {
        proposal.status = "passed";
        proposal.outcome = `${yesCount} yes, ${noCount} no`;
        entry.retired = true;
        entry.replacedBy = replacement?.id ?? null;
        this.statusVersion++;
      }
      this.version++;
      closed.push(proposal);
    }
    return closed;
  }

  addMissingNature(tick: number) {
    const nature = natureCatalog();
    for (const entry of nature.entries) {
      const existing = entry.name ? this.byName(entry.name) : undefined;
      if (existing?.author === NATURE && existing.kind === entry.kind) {
        const source = entry.content as unknown as Record<string, unknown>;
        const target = existing.content as unknown as Record<string, unknown>;
        for (const field of ["food", "unlock"]) {
          if (source[field] !== undefined && target[field] === undefined) {
            target[field] = source[field];
          }
        }
      }
      if (!entry.name || existing) continue;
      let content = entry.content;
      if (entry.kind === "relation") {
        const relation = entry.content as RelationContent;
        const from = this.byName(nature.get(relation.from)!.name);
        const to = this.byName(nature.get(relation.to)!.name);
        if (!from || !to) continue;
        content = { ...relation, from: from.id, to: to.id };
      }
      try {
        this.add(
          { kind: entry.kind, name: entry.name, description: entry.description, content },
          NATURE,
          tick,
        );
      } catch {
        continue;
      }
    }
  }

  save(): CatalogSave {
    return structuredClone({ entries: this.entries, proposals: this.proposals });
  }

  static load(data: CatalogSave): Catalog {
    const catalog = new Catalog();
    for (const entry of structuredClone(data.entries)) catalog.insertEntry(entry);
    catalog.proposals = structuredClone(data.proposals);
    return catalog;
  }

  private checkReplacement(entry: Entry, replacement: Entry) {
    if (replacement.id === entry.id) throw new Error("An entry can't replace itself.");
    if (replacement.kind !== entry.kind) {
      throw new Error(`A ${entry.kind} can only be replaced by another ${entry.kind}.`);
    }
    if (replacement.retired) {
      throw new Error(`"${replacement.name}" is retired, so it can't replace anything.`);
    }
  }
}

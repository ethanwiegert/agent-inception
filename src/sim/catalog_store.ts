import type {
  CatalogLookup,
  CatalogSave,
  Entry,
  Kind,
  Proposal,
  RelationContent,
} from "./catalog_types.ts";

const MAX_REPLACEMENT_CHAIN = 16;

export class CatalogMirror implements CatalogLookup {
  entries: Entry[] = [];
  proposals: Proposal[] = [];
  version = 0;
  statusVersion = 0;
  private names = new Map<string, Entry>();
  private relationIndex = new Map<number, Entry[]>();

  static fromSave(data: CatalogSave): CatalogMirror {
    const mirror = new CatalogMirror();
    for (const entry of data.entries) mirror.insertEntry(entry);
    mirror.proposals = data.proposals;
    return mirror;
  }

  get(id: number): Entry | undefined {
    return this.entries[id - 1];
  }

  byName(name: string): Entry | undefined {
    return this.names.get(name.trim().toLowerCase());
  }

  resolve(ref: unknown, what = "entry"): Entry {
    if (typeof ref === "number" || (typeof ref === "string" && /^#?\d+$/.test(ref.trim()))) {
      const entry = this.get(Number(String(ref).trim().replace("#", "")));
      if (!entry) throw new Error(`There is no ${what} #${ref}. Search with catalog_find.`);
      return entry;
    }
    if (typeof ref !== "string" || !ref.trim()) {
      throw new Error(`Name the ${what} by id (like 12) or by name.`);
    }
    const entry = this.byName(ref);
    if (!entry) {
      throw new Error(`Nothing called "${ref}" in the Catalog. Search with catalog_find.`);
    }
    return entry;
  }

  relationsOf(id: number): Entry[] {
    return this.relationIndex.get(id) ?? [];
  }

  links(id: number, type: string, into = false): { entry: Entry; rel: RelationContent }[] {
    const out: { entry: Entry; rel: RelationContent }[] = [];
    for (const relation of this.relationsOf(id)) {
      const content = relation.content as RelationContent;
      if (relation.retired || content.type !== type || (into ? content.to : content.from) !== id) {
        continue;
      }
      out.push({ entry: this.get(into ? content.from : content.to)!, rel: content });
    }
    return out;
  }

  forksOf(id: number): Entry[] {
    return this.entries.filter((entry) => entry.forkedFrom === id);
  }

  current(entry: Entry): Entry | null {
    for (let step = 0; step < MAX_REPLACEMENT_CHAIN && entry.retired; step++) {
      if (entry.replacedBy === null) return null;
      entry = this.get(entry.replacedBy)!;
    }
    return entry.retired ? null : entry;
  }

  live(ref: unknown, kind: Kind, where: string): Entry {
    const entry = this.resolve(ref, kind);
    if (entry.kind !== kind) {
      throw new Error(`${where}: "${entry.name}" is a ${entry.kind}, not a ${kind}.`);
    }
    if (entry.retired) throw new Error(`${where}: "${entry.name}" is retired.`);
    return entry;
  }

  mirror(entries: Entry[], status: [number, boolean, number | null][], proposals?: Proposal[]) {
    for (const entry of entries) {
      if (!this.get(entry.id)) this.insertEntry(entry);
    }
    for (const [id, retired, replacedBy] of status) {
      const entry = this.get(id);
      if (entry) {
        entry.retired = retired;
        entry.replacedBy = replacedBy;
      }
    }
    if (proposals) this.proposals = proposals;
    this.version++;
  }

  statuses(): [number, boolean, number | null][] {
    return this.entries
      .filter((entry) => entry.retired)
      .map((entry) => [entry.id, entry.retired, entry.replacedBy]);
  }

  protected insertEntry(entry: Entry) {
    this.entries[entry.id - 1] = entry;
    if (entry.name) this.names.set(entry.name.toLowerCase(), entry);
    if (entry.kind === "relation") {
      const content = entry.content as RelationContent;
      const endpoints = content.from === content.to ? [content.from] : [content.from, content.to];
      for (const id of endpoints) {
        const list = this.relationIndex.get(id) ?? [];
        list.push(entry);
        this.relationIndex.set(id, list);
      }
    }
  }
}

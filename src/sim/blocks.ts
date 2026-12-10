import {
  type CatalogLookup,
  type MaterialContent,
  NATURE,
  Pattern,
  type PatternName,
} from "./catalog_types.ts";
import { parseHexColor } from "./text.ts";

export { Pattern, type PatternName };

export const Block = {
  Air: 0,
  Grass: 1,
  Dirt: 2,
  Stone: 3,
  Farmland: 4,
  Water: 5,
  Sand: 6,
  Gravel: 7,
  Clay: 8,
  Log: 9,
  Planks: 10,
  Cobble: 11,
  Brick: 12,
  Thatch: 13,
  Tiles: 14,
} as const;
export type BlockId = number;

export const BUILTIN_BLOCKS = [
  "air",
  "grass",
  "dirt",
  "stone",
  "farmland",
  "water",
  "sand",
  "gravel",
  "clay",
  "log",
  "planks",
  "cobble",
  "brick",
  "thatch",
  "tiles",
] as const;

export interface BlockDef {
  id: number;
  name: string;
  entry: number;
  color: number;
  pattern: PatternName;
  glows: number;
  burns: boolean;
}

export const FIRST_CUSTOM_BLOCK = 64;
export const MAX_BLOCKS = 256;

export const slopes = (block: BlockId) =>
  block === Block.Grass || block === Block.Dirt || block === Block.Sand ||
  block === Block.Gravel || block === Block.Clay;

export const solid = (block: BlockId) => block !== Block.Air && block !== Block.Water;

const AIR: BlockDef = {
  id: 0,
  name: "air",
  entry: 0,
  color: 0,
  pattern: "plain",
  glows: 0,
  burns: false,
};

export class BlockRegistry {
  readonly defs: (BlockDef | undefined)[] = [AIR];
  version = 0;
  private catalog: CatalogLookup | null = null;
  private syncedCount = 0;
  private names = new Map<string, BlockDef>([["air", AIR]]);

  sync(catalog: CatalogLookup): this {
    if (catalog !== this.catalog) {
      this.catalog = catalog;
      this.syncedCount = 0;
      this.defs.length = 1;
      this.names = new Map([["air", AIR]]);
      this.version++;
    }
    const entries = catalog.entries;
    if (this.syncedCount === entries.length) return this;
    for (; this.syncedCount < entries.length; this.syncedCount++) {
      const entry = entries[this.syncedCount];
      if (!entry || entry.kind !== "material") continue;
      const material = entry.content as MaterialContent;
      if (material.form === "item") continue;
      let id = entry.author === NATURE ? BUILTIN_BLOCKS.indexOf(entry.name as "air") : -1;
      if (id <= 0 || this.defs[id]) {
        id = FIRST_CUSTOM_BLOCK;
        while (this.defs[id]) id++;
        if (id >= MAX_BLOCKS) continue;
      }
      const def: BlockDef = {
        id,
        name: entry.name,
        entry: entry.id,
        color: parseHexColor(material.color),
        pattern: material.pattern,
        glows: material.glows ?? 0,
        burns: material.burns,
      };
      this.defs[id] = def;
      this.names.set(entry.name.toLowerCase(), def);
    }
    this.version++;
    return this;
  }

  get(id: number): BlockDef | undefined {
    return this.defs[id];
  }

  byName(name: string): BlockDef | undefined {
    return this.names.get(name.trim().toLowerCase());
  }

  name(id: number): string {
    return this.defs[id]?.name ?? "unknown";
  }
}

export const Pattern = {
  plain: 0,
  grass: 1,
  farmland: 2,
  stone: 3,
  sand: 4,
  planks: 5,
  bricks: 6,
  log: 7,
  thatch: 8,
  cobble: 9,
  tiles: 10,
  dirt: 11,
  leaves: 12,
  fleece: 13,
} as const;
export type PatternName = keyof typeof Pattern;

export const KINDS = ["material", "part", "design", "rule", "relation"] as const;
export type Kind = (typeof KINDS)[number];
export const AUTHORED_KINDS: Kind[] = ["material", "design", "rule", "relation"];

export const FORMS = ["block", "item", "liquid"] as const;
export type Form = (typeof FORMS)[number];

export const LEVELS = ["camp", "hamlet", "village"] as const;
export type LevelName = (typeof LEVELS)[number];

export interface MaterialContent {
  form: Form;
  color: string;
  pattern: PatternName;
  density: number;
  hardness: number;
  burns: boolean;
  glows: number;
  food?: number;
  unlock?: LevelName;
}

export const PART_SHAPES = ["box", "sphere", "cylinder", "cone"] as const;
export type PartShapeName = (typeof PART_SHAPES)[number];

export const JOINTS = ["hinge", "axle", "slider", "motor", "spring"] as const;
export type JointKind = (typeof JOINTS)[number];
export const JOINT_SHAPES: Record<JointKind, PartShapeName> = {
  hinge: "cylinder",
  axle: "cylinder",
  slider: "box",
  motor: "cylinder",
  spring: "cylinder",
};

export const DEVICES = ["lamp", "flame", "lever", "plate"] as const;
export type DeviceKind = (typeof DEVICES)[number];
export const DEVICE_SHAPES: Record<DeviceKind, PartShapeName> = {
  lamp: "sphere",
  flame: "cone",
  lever: "box",
  plate: "box",
};

export const FURNITURE = ["mattress", "seat"] as const;
export type FurnitureKind = (typeof FURNITURE)[number];
export const FURNITURE_SHAPES: Record<FurnitureKind, PartShapeName> = {
  mattress: "box",
  seat: "box",
};

export const MAIN_PIECE = "main";

export interface PartContent {
  shape: PartShapeName;
  joint?: JointKind;
  device?: DeviceKind;
  furniture?: FurnitureKind;
  unlock?: LevelName;
}

export type Vec3 = [number, number, number];

export const ROLES = [
  "body",
  "head",
  "eyes",
  "tail",
  "product",
  "left arm",
  "right arm",
  "left leg",
  "right leg",
  "front left leg",
  "front right leg",
  "back left leg",
  "back right leg",
] as const;
export type Role = (typeof ROLES)[number];

export const ZONES = [
  "forest",
  "highland",
  "forest edge",
  "birch glade",
  "marsh",
  "cove",
  "meadow",
  "shore",
  "shallows",
  "slope",
  "scattered",
  "riverbed",
] as const;
export type Zone = (typeof ZONES)[number];

export interface DesignPart {
  part: string;
  material: string;
  at: Vec3;
  size: Vec3;
  turn: number;
  tilt: number;
  role?: Role;
  piece?: string;
  joins?: [string, string];
  limits?: [number, number];
  speed?: number;
  channel?: string;
}

export interface Habitat {
  on: string[];
  zones: Zone[];
  share: number;
}

export interface DesignContent {
  blocks: { palette: Record<string, string>; layers: string[][] } | null;
  parts: DesignPart[];
  joints?: Partial<Record<Role, Vec3>>;
  mark?: string;
  habitat?: Habitat;
  look?: "blades";
  anchored?: boolean;
}

export interface Rig {
  pieces: string[];
  pieceOf: number[];
  joints: { part: number; kind: JointKind; a: number; b: number }[];
}

export const ENGINE_RELATIONS = [
  "made_from",
  "drops",
  "grows_into",
  "opens",
  "fuels",
  "is_food_for",
  "needs",
] as const;

export interface RelationContent {
  type: string;
  from: number;
  to: number;
  count: number;
  hours?: number;
  ingredients?: { material: string; count: number }[];
}

export interface RuleContentShape {
  cooldown_minutes?: number;
  when: unknown;
  if: unknown;
  do: unknown[];
}

export type Content =
  | MaterialContent
  | PartContent
  | DesignContent
  | RuleContentShape
  | RelationContent;

export interface Entry {
  id: number;
  kind: Kind;
  name: string;
  description: string;
  author: string;
  created: number;
  forkedFrom: number | null;
  content: Content;
  retired: boolean;
  replacedBy: number | null;
}

export interface Proposal {
  id: number;
  by: string;
  entry: number;
  action: "retire" | "replace";
  replacement: number | null;
  reason: string;
  opened: number;
  closes: number;
  votes: [string, boolean, string][];
  status: "open" | "passed" | "failed";
  closed: number | null;
  outcome: string;
}

export interface CatalogSave {
  entries: Entry[];
  proposals: Proposal[];
}

export interface CatalogLookup {
  readonly entries: Entry[];
  readonly proposals: Proposal[];
  readonly version: number;
  readonly statusVersion: number;
  get(id: number): Entry | undefined;
  byName(name: string): Entry | undefined;
  resolve(ref: unknown, what?: string): Entry;
  live(ref: unknown, kind: Kind, where: string): Entry;
  relationsOf(id: number): Entry[];
  links(id: number, type: string, into?: boolean): { entry: Entry; rel: RelationContent }[];
  forksOf(id: number): Entry[];
  current(entry: Entry): Entry | null;
}

export interface CatalogWriter extends CatalogLookup {
  add(
    draft: { kind: unknown; name?: unknown; description?: unknown; content: unknown },
    author: string,
    tick: number,
    forkedFrom?: number | null,
  ): Entry;
}

export const NATURE = "nature";

export const LIMITS = {
  name: 40,
  description: 280,
  reason: 280,
  content: 8192,
  entries: 5000,
  designSize: 16,
  designParts: 32,
  relationCount: 64,
  growHours: 720,
  recipeCount: 4,
  worthFloor: 1 / 16,
  joints: 8,
  motorSpeed: 360,
} as const;

const PIECE_NAME_RE = /^[a-z0-9][a-z0-9 '_-]*$/;
const rigCache = new WeakMap<DesignContent, Rig>();

export function shapeOf(part: string): PartShapeName {
  return (JOINT_SHAPES as Record<string, PartShapeName>)[part] ??
    (DEVICE_SHAPES as Record<string, PartShapeName>)[part] ??
    (FURNITURE_SHAPES as Record<string, PartShapeName>)[part] ??
    part as PartShapeName;
}

export function deviceKind(part: string): DeviceKind | null {
  return (DEVICES as readonly string[]).includes(part) ? part as DeviceKind : null;
}

export function jointKind(part: string): JointKind | null {
  return (JOINTS as readonly string[]).includes(part) ? part as JointKind : null;
}

export function rigOf(design: DesignContent): Rig {
  let rig = rigCache.get(design);
  if (rig) return rig;
  const pieces: string[] = [];
  const pieceIndex = (name: string) => {
    let index = pieces.indexOf(name);
    if (index < 0) index = pieces.push(name) - 1;
    return index;
  };
  const ownerOf = (part: DesignPart) =>
    jointKind(part.part) && part.joins ? part.joins[0] : part.piece ?? MAIN_PIECE;
  if (design.blocks || design.parts.some((part) => !part.joins && !part.piece)) {
    pieceIndex(MAIN_PIECE);
  }
  for (const part of design.parts) {
    if (!part.joins) pieceIndex(ownerOf(part));
  }
  const pieceOf = design.parts.map((part) => pieceIndex(ownerOf(part)));
  const joints: Rig["joints"] = [];
  design.parts.forEach((part, index) => {
    const kind = jointKind(part.part);
    if (kind && part.joins) {
      joints.push({
        part: index,
        kind,
        a: pieceIndex(part.joins[0]),
        b: pieceIndex(part.joins[1]),
      });
    }
  });
  rig = { pieces: pieces.length ? pieces : [MAIN_PIECE], pieceOf, joints };
  rigCache.set(design, rig);
  return rig;
}

export function pieceName(value: unknown, where: string): string {
  const normalized = typeof value === "string"
    ? value.trim().toLowerCase().replace(/\s+/g, " ")
    : "";
  if (!normalized || normalized.length > 24 || !PIECE_NAME_RE.test(normalized)) {
    throw new Error(
      `${where} names a piece: 1-24 letters, digits, spaces, ' _ - ("door", "wheel").`,
    );
  }
  return normalized;
}

export function channelName(value: unknown, where: string): string {
  const normalized = typeof value === "string"
    ? value.trim().toLowerCase().replace(/\s+/g, " ")
    : "";
  const why = !normalized
    ? "it's empty"
    : normalized.length > 24
    ? `it's ${normalized.length} characters long`
    : !PIECE_NAME_RE.test(normalized)
    ? "it has characters other than letters, digits, spaces, ' _ -, or doesn't start with a " +
      "letter or digit"
    : "";
  if (why) {
    throw new Error(
      `${where} names a signal channel, 1-24 letters, digits, spaces, ' _ - ("gate", "street ` +
        `lamps"), but ${why}.`,
    );
  }
  return normalized;
}

export function hasChannel(part: DesignPart): boolean {
  const joint = jointKind(part.part);
  return !!deviceKind(part.part) ||
    joint === "motor" ||
    ((joint === "hinge" || joint === "slider") && !!part.limits);
}

export function lookupMaterialByName(catalog: CatalogLookup, rawName: string): Entry | undefined {
  const normalized = rawName.trim().toLowerCase();
  return catalog.byName(normalized) ?? catalog.byName(normalized.replace(/_/g, " "));
}

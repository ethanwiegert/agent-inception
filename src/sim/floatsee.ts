export const HEAD_SHAPES = ["sphere", "cube", "star", "teacup", "cloud", "horned"] as const;
export type HeadShape = (typeof HEAD_SHAPES)[number];

export const EXPRESSIONS = ["happy", "sad", "angry", "excited"] as const;
export type Expression = (typeof EXPRESSIONS)[number];

export const TEE_PRESETS = [
  "sprout",
  "sun",
  "tree",
  "campfire",
  "stars",
  "shield",
  "flower",
  "heart",
  "none",
] as const;
export type TeePreset = (typeof TEE_PRESETS)[number];

export const EXPRESSION_PRESETS = ["classic", "minimal", "kawaii"] as const;
export type ExpressionPreset = (typeof EXPRESSION_PRESETS)[number];

export interface FloatseeColors {
  primary: string;
  accent: string;
  glow: string;
}

export const COLOR_PRESETS: Record<string, FloatseeColors> = {
  mint: { primary: "#9fd8c2", accent: "#5ba493", glow: "#fff8d6" },
  terracotta: { primary: "#de8f69", accent: "#b65a3c", glow: "#ffea9a" },
  lavender: { primary: "#b8a8dc", accent: "#7c6bb3", glow: "#edf4ff" },
  indigo: { primary: "#4c568e", accent: "#2d3461", glow: "#ffe69c" },
  amber: { primary: "#eaa85b", accent: "#c56b32", glow: "#fff3b0" },
  rose: { primary: "#db6f7e", accent: "#9e3f52", glow: "#ffdfe4" },
};
export const COLOR_PRESET_NAMES = Object.keys(COLOR_PRESETS);

export interface PixelArt {
  palette: Record<string, string>;
  pixels: string[];
}

export type FloatseeArt = string | PixelArt;

export interface FloatseeAppearance {
  head: HeadShape;
  colors: FloatseeColors;
  frontTee: FloatseeArt;
  backTee: FloatseeArt;
  expressions: Partial<Record<Expression, FloatseeArt>>;
}

export const MAX_GRID = 16;
export const MAX_PALETTE = 16;
export const MAX_DATA_URL_BYTES = 16 * 1024;

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const PNG_PREFIX = "data:image/png;base64,";
const SVG_PREFIX = "data:image/svg+xml;base64,";
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const STANDARD_SVG_XMLNS_RE =
  /\bxmlns(?::xlink)?\s*=\s*["']https?:\/\/www\.w3\.org\/[0-9]{4}\/(?:svg|xlink)["']/gi;
const UNSAFE_SVG_RE =
  /<\s*(script|foreignObject|iframe|object|embed|applet|link|meta|base)\b|on[a-z]+\s*=|javascript:|vbscript:|data\s*:\s*text\/html|@import|href\s*=\s*["']\s*https?:|src\s*=\s*["']\s*https?:|url\s*\(\s*["']?\s*https?:/i;

const DEFAULT_LINEUP: {
  head: HeadShape;
  preset: string;
  front: TeePreset;
  back: TeePreset;
}[] = [
  { head: "sphere", preset: "mint", front: "sprout", back: "tree" },
  { head: "cube", preset: "terracotta", front: "sprout", back: "stars" },
  { head: "star", preset: "amber", front: "campfire", back: "stars" },
  { head: "teacup", preset: "mint", front: "sun", back: "tree" },
  { head: "cloud", preset: "lavender", front: "tree", back: "stars" },
  { head: "horned", preset: "indigo", front: "shield", back: "stars" },
];

export function expressionIndex(expression: Expression): number {
  const idx = EXPRESSIONS.indexOf(expression);
  return idx >= 0 ? idx : 0;
}

export function expressionFromIndex(index: number): Expression {
  return EXPRESSIONS[Math.max(0, Math.min(EXPRESSIONS.length - 1, Math.round(index)))] ?? "happy";
}

export function defaultFloatsee(slot: number): FloatseeAppearance {
  const pick = DEFAULT_LINEUP[
    ((slot % DEFAULT_LINEUP.length) + DEFAULT_LINEUP.length) % DEFAULT_LINEUP.length
  ];
  return {
    head: pick.head,
    colors: { ...COLOR_PRESETS[pick.preset] },
    frontTee: pick.front,
    backTee: pick.back,
    expressions: {},
  };
}

function normalizeHex(value: unknown, label: string): string {
  if (typeof value !== "string" || !HEX_COLOR_RE.test(value.trim())) {
    throw new Error(`${label} must be a "#rrggbb" hex color.`);
  }
  return value.trim().toLowerCase();
}

export function parseHeadShape(value: unknown): HeadShape {
  if (typeof value !== "string") {
    throw new Error(`head must be one of: ${HEAD_SHAPES.join(", ")}.`);
  }
  const normalized = value.trim().toLowerCase();
  if ((HEAD_SHAPES as readonly string[]).includes(normalized)) return normalized as HeadShape;
  throw new Error(`Unknown head "${value}". Choose from: ${HEAD_SHAPES.join(", ")}.`);
}

export function parseExpression(value: unknown): Expression {
  if (typeof value !== "string") {
    throw new Error(`expression must be one of: ${EXPRESSIONS.join(", ")}.`);
  }
  const normalized = value.trim().toLowerCase();
  if ((EXPRESSIONS as readonly string[]).includes(normalized)) return normalized as Expression;
  throw new Error(`Unknown expression "${value}". Choose from: ${EXPRESSIONS.join(", ")}.`);
}

export function parseColorScheme(value: unknown, base: FloatseeColors): FloatseeColors {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.startsWith("{")) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        throw new Error("color_scheme JSON could not be parsed.");
      }
      return parseColorScheme(parsed, base);
    }
    const key = trimmed.toLowerCase();
    const preset = COLOR_PRESETS[key];
    if (preset) return { ...preset };
    if (HEX_COLOR_RE.test(key)) return { ...base, primary: key };
    throw new Error(
      `Unknown color_scheme "${value}". Use a preset (${
        COLOR_PRESET_NAMES.join(", ")
      }) or { primary, accent, glow }.`,
    );
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("color_scheme must be a preset name or { primary, accent, glow } object.");
  }
  const obj = value as Record<string, unknown>;
  const allowed = new Set(["preset", "primary", "accent", "glow"]);
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) throw new Error(`Unknown color_scheme field "${key}".`);
  }
  let out: FloatseeColors = { ...base };
  if (obj.preset !== undefined) {
    const key = String(obj.preset).trim().toLowerCase();
    const preset = COLOR_PRESETS[key];
    if (!preset) {
      throw new Error(
        `Unknown color preset "${obj.preset}". Choose from: ${COLOR_PRESET_NAMES.join(", ")}.`,
      );
    }
    out = { ...preset };
  }
  if (obj.primary !== undefined) out.primary = normalizeHex(obj.primary, "color_scheme.primary");
  if (obj.accent !== undefined) out.accent = normalizeHex(obj.accent, "color_scheme.accent");
  if (obj.glow !== undefined) out.glow = normalizeHex(obj.glow, "color_scheme.glow");
  return out;
}

function decodeBase64Bytes(base64: string, label: string): Uint8Array {
  const compact = base64.replace(/\s+/g, "");
  if (!compact.length || compact.length % 4 === 1 || !/^[A-Za-z0-9+/]*={0,2}$/.test(compact)) {
    throw new Error(`${label} has invalid base64 data.`);
  }
  if (Math.ceil((compact.length * 3) / 4) > MAX_DATA_URL_BYTES + 4) {
    throw new Error(`${label} is too large (max ${MAX_DATA_URL_BYTES} bytes).`);
  }
  let binary: string;
  try {
    binary = atob(compact);
  } catch {
    throw new Error(`${label} has invalid base64 data.`);
  }
  if (binary.length === 0 || binary.length > MAX_DATA_URL_BYTES) {
    throw new Error(`${label} must be 1-${MAX_DATA_URL_BYTES} bytes.`);
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function validateDataUrl(url: string, label: string): string {
  const trimmed = url.trim();
  if (trimmed.startsWith(PNG_PREFIX)) {
    const payload = trimmed.slice(PNG_PREFIX.length);
    const bytes = decodeBase64Bytes(payload, label);
    if (bytes.length < 8 || PNG_SIGNATURE.some((byte, i) => bytes[i] !== byte)) {
      throw new Error(`${label} is not a valid PNG image.`);
    }
    return PNG_PREFIX + payload.replace(/\s+/g, "");
  }
  if (trimmed.startsWith(SVG_PREFIX)) {
    const payload = trimmed.slice(SVG_PREFIX.length);
    const bytes = decodeBase64Bytes(payload, label);
    const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    if (!/<svg[\s>]/i.test(text) || !/<\/svg\s*>/i.test(text)) {
      throw new Error(`${label} must be a complete <svg> document.`);
    }
    const withoutStandardXmlns = text.replace(STANDARD_SVG_XMLNS_RE, "");
    if (UNSAFE_SVG_RE.test(withoutStandardXmlns) || /https?:\/\//i.test(withoutStandardXmlns)) {
      throw new Error(`${label} contains disallowed SVG scripting or external references.`);
    }
    return SVG_PREFIX + payload.replace(/\s+/g, "");
  }
  throw new Error(
    `${label} data URL must start with "${PNG_PREFIX}" or "${SVG_PREFIX}" (external URLs are not allowed).`,
  );
}

export function isPixelArt(art: FloatseeArt | undefined): art is PixelArt {
  return typeof art === "object" && art !== null && Array.isArray(art.pixels);
}

function parsePixelArt(raw: Record<string, unknown>, label: string): PixelArt {
  const allowed = new Set(["palette", "pixels"]);
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) throw new Error(`Unknown ${label} field "${key}".`);
  }
  if (typeof raw.palette !== "object" || raw.palette === null || Array.isArray(raw.palette)) {
    throw new Error(`${label}.palette must map single characters to "#rrggbb" colors.`);
  }
  const rawPalette = raw.palette as Record<string, unknown>;
  const keys = Object.keys(rawPalette);
  if (keys.length === 0 || keys.length > MAX_PALETTE) {
    throw new Error(`${label}.palette must have 1-${MAX_PALETTE} entries.`);
  }
  const palette: Record<string, string> = {};
  for (const key of keys) {
    if (key.length !== 1 || key === "." || key === " ") {
      throw new Error(`${label}.palette keys must be single characters (not "." or space).`);
    }
    palette[key] = normalizeHex(rawPalette[key], `${label}.palette["${key}"]`);
  }
  if (!Array.isArray(raw.pixels) || raw.pixels.length < 1 || raw.pixels.length > MAX_GRID) {
    throw new Error(`${label}.pixels must be an array of 1-${MAX_GRID} rows.`);
  }
  const width = typeof raw.pixels[0] === "string" ? raw.pixels[0].length : 0;
  if (width < 1 || width > MAX_GRID) {
    throw new Error(`${label}.pixels rows must be 1-${MAX_GRID} characters wide.`);
  }
  const pixels: string[] = [];
  for (let rowIndex = 0; rowIndex < raw.pixels.length; rowIndex++) {
    const row: unknown = raw.pixels[rowIndex];
    if (typeof row !== "string" || row.length !== width) {
      throw new Error(`${label}.pixels row ${rowIndex} must be a string of length ${width}.`);
    }
    for (let col = 0; col < row.length; col++) {
      const ch = row[col];
      if (ch !== "." && ch !== " " && !palette[ch]) {
        throw new Error(`${label}.pixels uses "${ch}" which is not in palette.`);
      }
    }
    pixels.push(row);
  }
  return { palette, pixels };
}

export function parseArt(
  value: unknown,
  presets: readonly string[],
  label: string,
): FloatseeArt {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.startsWith("data:")) return validateDataUrl(trimmed, label);
    if (trimmed.startsWith("{")) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        throw new Error(`${label} JSON pixel art could not be parsed.`);
      }
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new Error(`${label} JSON must be a { palette, pixels } object.`);
      }
      return parsePixelArt(parsed as Record<string, unknown>, label);
    }
    const lower = trimmed.toLowerCase();
    if (presets.includes(lower)) return lower;
    throw new Error(
      `Invalid ${label} "${value}". Use a preset (${
        presets.join(", ")
      }), a { palette, pixels } grid, or a base64 PNG/SVG data URL.`,
    );
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return parsePixelArt(value as Record<string, unknown>, label);
  }
  throw new Error(
    `${label} must be a preset name, a { palette, pixels } grid, or a base64 PNG/SVG data URL.`,
  );
}

export function applyFloatseeArgs(
  args: Record<string, unknown>,
  current: FloatseeAppearance,
): { appearance: FloatseeAppearance; expression?: Expression; changed: boolean } {
  const next: FloatseeAppearance = {
    head: current.head,
    colors: { ...current.colors },
    frontTee: typeof current.frontTee === "string"
      ? current.frontTee
      : { palette: { ...current.frontTee.palette }, pixels: [...current.frontTee.pixels] },
    backTee: typeof current.backTee === "string"
      ? current.backTee
      : { palette: { ...current.backTee.palette }, pixels: [...current.backTee.pixels] },
    expressions: { ...current.expressions },
  };
  let changed = false;
  let expression: Expression | undefined;

  if (args.head !== undefined && args.head !== null) {
    next.head = parseHeadShape(args.head);
    changed = true;
  }
  if (args.color_scheme !== undefined && args.color_scheme !== null) {
    next.colors = parseColorScheme(args.color_scheme, next.colors);
    changed = true;
  }
  if (args.front_image !== undefined && args.front_image !== null) {
    next.frontTee = parseArt(args.front_image, TEE_PRESETS, "front_image");
    changed = true;
  }
  if (args.back_image !== undefined && args.back_image !== null) {
    next.backTee = parseArt(args.back_image, TEE_PRESETS, "back_image");
    changed = true;
  }
  if (args.expressions !== undefined && args.expressions !== null) {
    if (typeof args.expressions !== "object" || Array.isArray(args.expressions)) {
      throw new Error("expressions must be an object keyed by happy, sad, angry, excited.");
    }
    const raw = args.expressions as Record<string, unknown>;
    for (const [key, val] of Object.entries(raw)) {
      const mood = parseExpression(key);
      if (val === null) {
        delete next.expressions[mood];
      } else {
        next.expressions[mood] = parseArt(val, EXPRESSION_PRESETS, `expressions.${mood}`);
      }
      changed = true;
    }
  }
  if (args.expression !== undefined && args.expression !== null) {
    expression = parseExpression(args.expression);
  }
  return { appearance: next, expression, changed };
}

export function sanitizeFloatsee(raw: unknown, slot: number): FloatseeAppearance {
  const fallback = defaultFloatsee(slot);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return fallback;
  const record = raw as Record<string, unknown>;
  try {
    const head = record.head !== undefined ? parseHeadShape(record.head) : fallback.head;
    const colors = record.colors !== undefined
      ? parseColorScheme(record.colors, fallback.colors)
      : fallback.colors;
    const frontTee = record.frontTee !== undefined
      ? parseArt(record.frontTee, TEE_PRESETS, "frontTee")
      : fallback.frontTee;
    const backTee = record.backTee !== undefined
      ? parseArt(record.backTee, TEE_PRESETS, "backTee")
      : fallback.backTee;
    const expressions: Partial<Record<Expression, FloatseeArt>> = {};
    if (
      typeof record.expressions === "object" &&
      record.expressions !== null &&
      !Array.isArray(record.expressions)
    ) {
      for (const [key, val] of Object.entries(record.expressions as Record<string, unknown>)) {
        if ((EXPRESSIONS as readonly string[]).includes(key) && val !== undefined && val !== null) {
          expressions[key as Expression] = parseArt(val, EXPRESSION_PRESETS, `expressions.${key}`);
        }
      }
    }
    return { head, colors, frontTee, backTee, expressions };
  } catch {
    return fallback;
  }
}

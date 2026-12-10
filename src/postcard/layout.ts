import type { Expression, FloatseeColors, HeadShape } from "../sim/floatsee.ts";

export type PostcardAspect = "3:2" | "16:9" | "1:1" | "9:16";
export type PostcardTheme = "botanical" | "twilight" | "clean";

export const POSTCARD_ASPECTS: readonly PostcardAspect[] = ["3:2", "16:9", "1:1", "9:16"];
export const POSTCARD_THEMES: readonly PostcardTheme[] = ["botanical", "twilight", "clean"];

export interface PostcardVillager {
  name: string;
  head: HeadShape;
  colors: FloatseeColors;
  expression?: Expression;
}

export interface PostcardData {
  worldName: string;
  day: number;
  timeOfDay: number;
  clouds: number;
  rain: number;
  levelLabel: string;
  greetingLabel: string;
  dayLabel: string;
  seedLabel?: string;
  seed: number;
  caption: string;
  aspect: PostcardAspect;
  theme: PostcardTheme;
  showSeed: boolean;
  showVillagers: boolean;
  villagers: PostcardVillager[];
  rtl?: boolean;
  credit?: string;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PostcardLayout {
  width: number;
  height: number;
  frame: Rect;
  photo: Rect;
  header: Rect | null;
  footer: Rect;
  stamp: Rect;
  postmark: { cx: number; cy: number; r: number };
  portraits: Rect | null;
  maxPortraits: number;
  textArea: Rect;
}

export interface Palette {
  paperTop: string;
  paperBottom: string;
  grainDark: string;
  grainLight: string;
  borderOuter: string;
  borderInner: string;
  filigree: string;
  leaf: string;
  matBg: string;
  photoShadow: string;
  inkPrimary: string;
  inkSecondary: string;
  inkMuted: string;
  eyebrow: string;
  stampPaper: string;
  stampFrame: string;
  stampInk: string;
  postmarkInk: string;
  pillBg: string;
  pillBorder: string;
}

export const PALETTES: Record<PostcardTheme, Palette> = {
  botanical: {
    paperTop: "#faf3e6",
    paperBottom: "#eee0c8",
    grainDark: "rgba(116, 86, 54, 0.045)",
    grainLight: "rgba(255, 252, 244, 0.22)",
    borderOuter: "rgba(148, 118, 78, 0.45)",
    borderInner: "rgba(182, 152, 108, 0.42)",
    filigree: "#b98a42",
    leaf: "#65875c",
    matBg: "#fdf9f1",
    photoShadow: "rgba(62, 42, 24, 0.22)",
    inkPrimary: "#35261c",
    inkSecondary: "#5d4738",
    inkMuted: "#87715c",
    eyebrow: "#8e6238",
    stampPaper: "#fbf5e8",
    stampFrame: "#a86b42",
    stampInk: "#6b3e26",
    postmarkInk: "rgba(146, 62, 46, 0.68)",
    pillBg: "rgba(120, 92, 58, 0.08)",
    pillBorder: "rgba(148, 118, 78, 0.24)",
  },
  twilight: {
    paperTop: "#252236",
    paperBottom: "#171524",
    grainDark: "rgba(8, 6, 16, 0.14)",
    grainLight: "rgba(248, 224, 168, 0.04)",
    borderOuter: "rgba(232, 192, 106, 0.42)",
    borderInner: "rgba(232, 192, 106, 0.22)",
    filigree: "#e5b862",
    leaf: "#86b58c",
    matBg: "#2e2a42",
    photoShadow: "rgba(0, 0, 0, 0.48)",
    inkPrimary: "#faf2e2",
    inkSecondary: "#dfd2bc",
    inkMuted: "#a89d8e",
    eyebrow: "#e7be6a",
    stampPaper: "#2d2940",
    stampFrame: "#d9ac59",
    stampInk: "#f4d78b",
    postmarkInk: "rgba(235, 190, 98, 0.72)",
    pillBg: "rgba(255, 242, 212, 0.08)",
    pillBorder: "rgba(232, 192, 106, 0.26)",
  },
  clean: {
    paperTop: "#fcfbf7",
    paperBottom: "#f6f2ea",
    grainDark: "rgba(80, 68, 52, 0.02)",
    grainLight: "rgba(255, 255, 255, 0.25)",
    borderOuter: "rgba(120, 108, 92, 0.22)",
    borderInner: "rgba(120, 108, 92, 0.14)",
    filigree: "#9c8d7a",
    leaf: "#6b8865",
    matBg: "#ffffff",
    photoShadow: "rgba(28, 24, 18, 0.14)",
    inkPrimary: "#241f1a",
    inkSecondary: "#52483e",
    inkMuted: "#867a6d",
    eyebrow: "#7a6e60",
    stampPaper: "#faf6ed",
    stampFrame: "#8c7b68",
    stampInk: "#574a3e",
    postmarkInk: "rgba(92, 78, 66, 0.48)",
    pillBg: "rgba(60, 50, 40, 0.05)",
    pillBorder: "rgba(60, 50, 40, 0.14)",
  },
};

const SECRET_LINK_RE =
  /(?:https?:\/\/|wss?:\/\/)?[^\s]*\/(?:mcp|tab|bridge)\/[^\s]+|(?:\b(?:mcp|tab)\/[A-Za-z0-9_-]{4,}\b)/gi;
const CTRL_AND_BIDI_RE = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu;

export function sanitizePostcardText(raw: string, maxLen = 96): string {
  const cleaned = raw
    .replace(SECRET_LINK_RE, "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(CTRL_AND_BIDI_RE, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return cleaned.slice(0, Math.max(0, maxLen - 1)).trimEnd() + "…";
}

export function postcardFilename(
  worldName: string,
  day: number,
  aspect: PostcardAspect,
  ext: "png" | "mp4" | "webm" = "png",
  suffix = "postcard",
): string {
  const safeName = sanitizePostcardText(worldName, 40)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "island";
  const clampedDay = Math.max(1, Math.floor(Number.isFinite(day) ? day : 1));
  const ratioSlug = aspect.replace(":", "x");
  return `${safeName}-day${clampedDay}-${suffix}-${ratioSlug}.${ext}`;
}

export function captureDimensionsFor(aspect: PostcardAspect): [number, number] {
  const layout = computePostcardLayout(aspect, false, "botanical");
  const scale = aspect === "9:16" ? 0.9 : 1;
  return [
    Math.max(320, Math.round((layout.photo.w * scale) / 2) * 2),
    Math.max(320, Math.round((layout.photo.h * scale) / 2) * 2),
  ];
}

export function computePostcardLayout(
  aspect: PostcardAspect,
  hasVillagers: boolean,
  theme: PostcardTheme,
): PostcardLayout {
  const pad = theme === "clean" ? 36 : 44;
  if (aspect === "9:16") {
    const width = 1080;
    const height = 1920;
    const frame: Rect = { x: 24, y: 24, w: width - 48, h: height - 48 };
    const header: Rect = { x: pad, y: pad + 10, w: width - pad * 2, h: 158 };
    const stampW = 148;
    const stampH = 176;
    const stamp: Rect = {
      x: width - pad - stampW - 8,
      y: header.y - 4,
      w: stampW,
      h: stampH,
    };
    const postmark = { cx: stamp.x - 18, cy: stamp.y + stamp.h * 0.62, r: 54 };
    const footerH = hasVillagers ? 330 : 210;
    const photoY = header.y + header.h + 22;
    const photoH = height - pad - footerH - photoY - 18;
    const photo: Rect = { x: pad, y: photoY, w: width - pad * 2, h: photoH };
    const footer: Rect = {
      x: pad,
      y: photo.y + photo.h + 22,
      w: width - pad * 2,
      h: footerH - 22,
    };
    const portraits: Rect | null = hasVillagers
      ? { x: footer.x, y: footer.y + 114, w: footer.w, h: 130 }
      : null;
    const textArea: Rect = { x: footer.x, y: footer.y + 6, w: footer.w, h: 102 };
    return {
      width,
      height,
      frame,
      photo,
      header,
      footer,
      stamp,
      postmark,
      portraits,
      maxPortraits: 5,
      textArea,
    };
  }

  const dims: Record<Exclude<PostcardAspect, "9:16">, [number, number, number]> = {
    "3:2": [1500, 1000, hasVillagers ? 258 : 210],
    "16:9": [1600, 900, hasVillagers ? 242 : 196],
    "1:1": [1200, 1200, hasVillagers ? 314 : 244],
  };
  const [width, height, footerH] = dims[aspect];
  const frame: Rect = { x: 20, y: 20, w: width - 40, h: height - 40 };
  const photo: Rect = {
    x: pad,
    y: pad,
    w: width - pad * 2,
    h: height - pad * 2 - footerH - 14,
  };
  const footer: Rect = {
    x: pad,
    y: photo.y + photo.h + 18,
    w: width - pad * 2,
    h: footerH - 4,
  };
  const stampW = aspect === "1:1" ? 132 : 126;
  const stampH = aspect === "1:1" ? 156 : 148;
  const stamp: Rect = {
    x: footer.x + footer.w - stampW - 6,
    y: footer.y + Math.max(4, Math.round((footer.h - stampH) * 0.34)),
    w: stampW,
    h: stampH,
  };
  const postmark = {
    cx: stamp.x - 24,
    cy: stamp.y + stamp.h * 0.56,
    r: aspect === "1:1" ? 48 : 45,
  };
  const stampZoneLeft = theme === "clean"
    ? footer.x + footer.w - 170
    : postmark.cx - postmark.r - 48;
  const textW = Math.max(260, stampZoneLeft - footer.x - 16);
  const portraits: Rect | null = hasVillagers
    ? {
      x: footer.x,
      y: footer.y + footer.h - 104,
      w: aspect === "1:1" ? footer.w : Math.max(360, stamp.x - footer.x - 18),
      h: 92,
    }
    : null;
  const textArea: Rect = {
    x: footer.x,
    y: footer.y + 4,
    w: textW,
    h: portraits ? Math.max(96, portraits.y - footer.y - 8) : footer.h - 24,
  };
  return {
    width,
    height,
    frame,
    photo,
    header: null,
    footer,
    stamp,
    postmark,
    portraits,
    maxPortraits: aspect === "1:1" ? 5 : 6,
    textArea,
  };
}

export function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

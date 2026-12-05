/**
 * Painterly miniature postcard composer: zero-dependency Canvas 2D renderer, layout math,
 * vintage island postage stamp, circular postmark cancellation, glazed Floatsee villager
 * portraits, and strict secret-stripping sanitization (SECURITY.md).
 */

import type { Expression, FloatseeColors, HeadShape } from "./sim/floatsee.ts";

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
  /** 0-1 game clock (0.5 = noon). Drives the miniature postage stamp's sky and lantern glow. */
  timeOfDay: number;
  clouds: number;
  rain: number;
  /** Localized short level label, e.g. "CAMP", "HAMLET", "VILLAGE", "SANDBOX". */
  levelLabel: string;
  /** Localized greeting eyebrow, e.g. "Greetings from". */
  greetingLabel: string;
  /** Localized day stamp text, e.g. "DAY 4". */
  dayLabel: string;
  /** Optional localized seed text when `showSeed` is true, e.g. "SEED 42". */
  seedLabel?: string;
  seed: number;
  caption: string;
  aspect: PostcardAspect;
  theme: PostcardTheme;
  showSeed: boolean;
  showVillagers: boolean;
  villagers: PostcardVillager[];
  /** Right-to-left text direction (Arabic). */
  rtl?: boolean;
  /** Optional public origin/brand credit (never a secret `/mcp/` link). */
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

/** Patterns that could leak an agent pairing link or bearer secret into shared media. */
const SECRET_LINK_RE =
  /(?:https?:\/\/|wss?:\/\/)?[^\s]*\/(?:mcp|tab|bridge)\/[^\s]+|(?:\b(?:mcp|tab)\/[A-Za-z0-9_-]{4,}\b)/gi;
const CTRL_AND_BIDI_RE = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu;

/** Strip secret MCP/relay links, control chars, and BiDi override spoofing from postcard text. */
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

/** Build a safe, descriptive download filename (never containing URLs or secrets). */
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
  const d = Math.max(1, Math.floor(Number.isFinite(day) ? day : 1));
  const a = aspect.replace(":", "x");
  return `${safeName}-day${d}-${suffix}-${a}.${ext}`;
}

/** Target offscreen WebGPU capture resolution matching the postcard's inner photo viewport. */
export function captureDimensionsFor(aspect: PostcardAspect): [number, number] {
  const layout = computePostcardLayout(aspect, false, "botanical");
  // Keep capture crisp (~1.0-1.4 MP) while matching exact inner photo aspect ratio.
  const scale = aspect === "9:16" ? 0.9 : 1;
  return [
    Math.max(320, Math.round((layout.photo.w * scale) / 2) * 2),
    Math.max(320, Math.round((layout.photo.h * scale) / 2) * 2),
  ];
}

/** Deterministic postcard geometry per aspect ratio so stamps, text, and portraits never overlap. */
export function computePostcardLayout(
  aspect: PostcardAspect,
  hasVillagers: boolean,
  theme: PostcardTheme,
): PostcardLayout {
  const pad = theme === "clean" ? 36 : 44;
  if (aspect === "9:16") {
    const width = 1080, height = 1920;
    const frame: Rect = { x: 24, y: 24, w: width - 48, h: height - 48 };
    const header: Rect = { x: pad, y: pad + 10, w: width - pad * 2, h: 158 };
    const stampW = 148, stampH = 176;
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

interface Palette {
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

const PALETTES: Record<PostcardTheme, Palette> = {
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

function seededRand(seed: number) {
  let s = (seed >>> 0) || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/** Paint tactile archival cardstock paper, subtle fibers, double rule, and corner filigree. */
function drawPaperCard(
  ctx: CanvasRenderingContext2D,
  layout: PostcardLayout,
  pal: Palette,
  theme: PostcardTheme,
  seed: number,
) {
  const { width, height, frame } = layout;
  const grad = ctx.createLinearGradient(0, 0, width * 0.25, height);
  grad.addColorStop(0, pal.paperTop);
  grad.addColorStop(1, pal.paperBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle deterministic paper grain + cotton fibers (lightweight and repeatable).
  const rand = seededRand(seed ^ 0x5f3759df);
  ctx.save();
  const specks = theme === "clean" ? 320 : 750;
  for (let i = 0; i < specks; i++) {
    const x = rand() * width;
    const y = rand() * height;
    const r = 0.6 + rand() * 1.4;
    ctx.fillStyle = rand() > 0.35 ? pal.grainDark : pal.grainLight;
    ctx.fillRect(x, y, r, r);
  }
  if (theme !== "clean") {
    ctx.strokeStyle = pal.grainDark;
    ctx.lineWidth = 0.7;
    for (let i = 0; i < 90; i++) {
      const x = rand() * width;
      const y = rand() * height;
      const a = rand() * Math.PI * 2;
      const len = 5 + rand() * 14;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
      ctx.stroke();
    }
  }
  if (theme === "twilight") {
    // Delicate warm stardust flecks in the outer twilight border.
    for (let i = 0; i < 42; i++) {
      const x = rand() * width;
      const y = rand() * height;
      const r = 0.8 + rand() * 1.5;
      ctx.fillStyle = `rgba(252, 224, 152, ${(0.14 + rand() * 0.25).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  // Outer & inner hairline frame rules.
  ctx.save();
  ctx.strokeStyle = pal.borderOuter;
  ctx.lineWidth = theme === "clean" ? 1.25 : 2;
  roundRectPath(ctx, frame.x, frame.y, frame.w, frame.h, 16);
  ctx.stroke();

  if (theme !== "clean") {
    ctx.strokeStyle = pal.borderInner;
    ctx.lineWidth = 1;
    roundRectPath(ctx, frame.x + 8, frame.y + 8, frame.w - 16, frame.h - 16, 11);
    ctx.stroke();
    drawCornerFiligree(ctx, frame, pal);
  }
  ctx.restore();
}

/** Delicate botanical corner brackets + miniature leaves at all four frame corners. */
function drawCornerFiligree(ctx: CanvasRenderingContext2D, frame: Rect, pal: Palette) {
  const corners: [number, number, number, number][] = [
    [frame.x + 14, frame.y + 14, 1, 1],
    [frame.x + frame.w - 14, frame.y + 14, -1, 1],
    [frame.x + 14, frame.y + frame.h - 14, 1, -1],
    [frame.x + frame.w - 14, frame.y + frame.h - 14, -1, -1],
  ];
  for (const [cx, cy, sx, sy] of corners) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(sx, sy);
    ctx.strokeStyle = pal.filigree;
    ctx.lineWidth = 1.6;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(0, 22);
    ctx.quadraticCurveTo(2, 2, 22, 0);
    ctx.stroke();

    // Two tiny paired leaves cradling the corner curve.
    ctx.fillStyle = pal.leaf;
    ctx.save();
    ctx.translate(9, 4);
    ctx.rotate(-0.35);
    ctx.beginPath();
    ctx.ellipse(0, 0, 4.5, 2.1, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(4, 9);
    ctx.rotate(1.2);
    ctx.beginPath();
    ctx.ellipse(0, 0, 4.5, 2.1, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = pal.filigree;
    ctx.beginPath();
    ctx.arc(3.5, 3.5, 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

/** Draw the island capture with cover-crop, warm recessed photo mount, and gentle edge depth. */
function drawPhotoMount(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource & { width: number; height: number },
  photo: Rect,
  pal: Palette,
  theme: PostcardTheme,
) {
  ctx.save();
  // Soft lifted photo mat behind the image.
  ctx.shadowColor = pal.photoShadow;
  ctx.shadowBlur = theme === "clean" ? 14 : 22;
  ctx.shadowOffsetY = theme === "clean" ? 4 : 7;
  ctx.fillStyle = pal.matBg;
  roundRectPath(ctx, photo.x - 5, photo.y - 5, photo.w + 10, photo.h + 10, 12);
  ctx.fill();
  ctx.restore();

  // Cover-crop source image into the exact viewport rectangle (never stretched).
  const targetRatio = photo.w / photo.h;
  const srcW = image.width || 1;
  const srcH = image.height || 1;
  const srcRatio = srcW / srcH;
  let sw = srcW, sh = srcH, sx = 0, sy = 0;
  if (srcRatio > targetRatio) {
    sw = srcH * targetRatio;
    sx = (srcW - sw) * 0.5;
  } else {
    sh = srcW / targetRatio;
    sy = (srcH - sh) * 0.5;
  }

  ctx.save();
  roundRectPath(ctx, photo.x, photo.y, photo.w, photo.h, 8);
  ctx.clip();
  ctx.drawImage(image, sx, sy, sw, sh, photo.x, photo.y, photo.w, photo.h);

  // Subtle warm vignette inside the viewport corners to blend photo into archival paper.
  if (theme !== "clean") {
    const rad = Math.hypot(photo.w, photo.h) * 0.58;
    const vg = ctx.createRadialGradient(
      photo.x + photo.w * 0.5,
      photo.y + photo.h * 0.48,
      rad * 0.62,
      photo.x + photo.w * 0.5,
      photo.y + photo.h * 0.5,
      rad,
    );
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(
      1,
      theme === "twilight" ? "rgba(12, 10, 22, 0.24)" : "rgba(54, 38, 22, 0.14)",
    );
    ctx.fillStyle = vg;
    ctx.fillRect(photo.x, photo.y, photo.w, photo.h);
  }
  ctx.restore();

  // Crisp hairline bezel around the inset photo.
  ctx.save();
  ctx.strokeStyle = pal.borderOuter;
  ctx.lineWidth = 1.25;
  roundRectPath(ctx, photo.x, photo.y, photo.w, photo.h, 8);
  ctx.stroke();
  ctx.restore();
}

/**
 * Draw a vintage perforated-edge postage stamp with a miniature procedural island vignette
 * reflecting the island's live time-of-day and weather mood.
 */
function drawPostageStamp(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  data: PostcardData,
  pal: Palette,
) {
  const cx = rect.x + rect.w * 0.5;
  const cy = rect.y + rect.h * 0.5;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(0.036); // Jaunty hand-affixed tilt

  const hw = rect.w * 0.5;
  const hh = rect.h * 0.5;

  // Soft drop shadow beneath stamp.
  ctx.save();
  ctx.shadowColor = pal.photoShadow;
  ctx.shadowBlur = 10;
  ctx.shadowOffsetX = 1.5;
  ctx.shadowOffsetY = 3;
  ctx.fillStyle = pal.stampPaper;
  ctx.fillRect(-hw, -hh, rect.w, rect.h);
  ctx.restore();

  // Clip out scalloped stamp perforations around all 4 edges using evenodd rule.
  ctx.save();
  ctx.beginPath();
  ctx.rect(-hw, -hh, rect.w, rect.h);
  const step = 12;
  const holeR = 3.2;
  for (let x = -hw + step * 0.5; x <= hw - step * 0.5; x += step) {
    ctx.moveTo(x + holeR, -hh);
    ctx.arc(x, -hh, holeR, 0, Math.PI * 2);
    ctx.moveTo(x + holeR, hh);
    ctx.arc(x, hh, holeR, 0, Math.PI * 2);
  }
  for (let y = -hh + step * 0.5; y <= hh - step * 0.5; y += step) {
    ctx.moveTo(-hw + holeR, y);
    ctx.arc(-hw, y, holeR, 0, Math.PI * 2);
    ctx.moveTo(hw + holeR, y);
    ctx.arc(hw, y, holeR, 0, Math.PI * 2);
  }
  ctx.clip("evenodd");

  ctx.fillStyle = pal.stampPaper;
  ctx.fillRect(-hw, -hh, rect.w, rect.h);

  // Inner illustrated artwork frame inside the stamp.
  const m = 11;
  const ax = -hw + m, ay = -hh + m + 13;
  const aw = rect.w - m * 2, ah = rect.h - m * 2 - 28;

  // Sky mood from timeOfDay & weather.
  const night = data.timeOfDay < 0.22 || data.timeOfDay > 0.8;
  const golden = (data.timeOfDay >= 0.22 && data.timeOfDay < 0.34) ||
    (data.timeOfDay >= 0.67 && data.timeOfDay <= 0.8);
  const rainy = data.rain > 0.2;

  ctx.save();
  roundRectPath(ctx, ax, ay, aw, ah, 3);
  ctx.clip();
  const sky = ctx.createLinearGradient(0, ay, 0, ay + ah);
  if (night) {
    sky.addColorStop(0, "#1d2240");
    sky.addColorStop(0.65, "#33385d");
    sky.addColorStop(1, "#4a4e73");
  } else if (rainy) {
    sky.addColorStop(0, "#687b8c");
    sky.addColorStop(0.65, "#94a6b0");
    sky.addColorStop(1, "#bac6c4");
  } else if (golden) {
    sky.addColorStop(0, "#7f8eb3");
    sky.addColorStop(0.48, "#e6a574");
    sky.addColorStop(1, "#f7d493");
  } else {
    sky.addColorStop(0, "#6ba8c8");
    sky.addColorStop(0.6, "#a8d4de");
    sky.addColorStop(1, "#e5efd8");
  }
  ctx.fillStyle = sky;
  ctx.fillRect(ax, ay, aw, ah);

  // Sun, crescent moon, or rain/rainbow motif.
  if (night) {
    // Glowing crescent moon + tiny stars.
    ctx.fillStyle = "#fce7a2";
    ctx.beginPath();
    ctx.arc(ax + aw * 0.74, ay + ah * 0.25, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#262b4c";
    ctx.beginPath();
    ctx.arc(ax + aw * 0.74 + 4, ay + ah * 0.25 - 2, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255, 245, 210, 0.85)";
    for (
      const [sx, sy, sr] of [[0.2, 0.18, 1.3], [0.42, 0.12, 1], [0.56, 0.26, 1.1], [
        0.28,
        0.34,
        0.9,
      ]]
    ) {
      ctx.beginPath();
      ctx.arc(ax + aw * sx, ay + ah * sy, sr, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (rainy) {
    // Soft clouds + delicate slanted rain lines.
    ctx.fillStyle = "rgba(235, 242, 246, 0.78)";
    drawTinyCloud(ctx, ax + aw * 0.36, ay + ah * 0.24, 15);
    drawTinyCloud(ctx, ax + aw * 0.68, ay + ah * 0.3, 12);
    ctx.strokeStyle = "rgba(232, 244, 255, 0.65)";
    ctx.lineWidth = 1.1;
    for (let i = 0; i < 6; i++) {
      const rx = ax + aw * (0.2 + i * 0.12);
      const ry = ay + ah * (0.34 + (i % 2) * 0.1);
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx - 3, ry + 11);
      ctx.stroke();
    }
  } else {
    // Warm sunlit orb + soft cloud puff.
    const sunY = golden ? ay + ah * 0.42 : ay + ah * 0.24;
    const sunGrad = ctx.createRadialGradient(
      ax + aw * 0.72,
      sunY,
      2,
      ax + aw * 0.72,
      sunY,
      19,
    );
    sunGrad.addColorStop(0, "#fff8d8");
    sunGrad.addColorStop(0.5, golden ? "rgba(255, 198, 112, 0.75)" : "rgba(255, 236, 170, 0.65)");
    sunGrad.addColorStop(1, "rgba(255, 224, 140, 0)");
    ctx.fillStyle = sunGrad;
    ctx.beginPath();
    ctx.arc(ax + aw * 0.72, sunY, 19, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#fff8dc";
    ctx.beginPath();
    ctx.arc(ax + aw * 0.72, sunY, 7.5, 0, Math.PI * 2);
    ctx.fill();
    if (data.clouds > 0.2) {
      ctx.fillStyle = "rgba(255, 252, 244, 0.8)";
      drawTinyCloud(ctx, ax + aw * 0.3, ay + ah * 0.25, 13);
    }
  }

  // Teal ocean strip at bottom of stamp.
  const seaY = ay + ah * 0.68;
  ctx.fillStyle = night ? "#20475c" : rainy ? "#4c7d87" : "#4ea5a9";
  ctx.fillRect(ax, seaY, aw, ay + ah - seaY);
  // Shimmering wave highlights.
  ctx.strokeStyle = night ? "rgba(180, 220, 235, 0.32)" : "rgba(255, 250, 224, 0.48)";
  ctx.lineWidth = 1;
  for (let i = 0; i < 3; i++) {
    const wy = seaY + 7 + i * 7;
    ctx.beginPath();
    ctx.moveTo(ax + 10 + i * 8, wy);
    ctx.lineTo(ax + 30 + i * 10, wy);
    ctx.stroke();
  }

  // Miniature rolling green island hill.
  ctx.fillStyle = night ? "#355744" : rainy ? "#597e57" : "#78a45c";
  ctx.beginPath();
  ctx.moveTo(ax + aw * 0.08, seaY + 4);
  ctx.quadraticCurveTo(ax + aw * 0.48, seaY - 34, ax + aw * 0.92, seaY + 4);
  ctx.closePath();
  ctx.fill();

  // Warm sand shore rim.
  ctx.strokeStyle = night ? "#8d8167" : "#e9d4a6";
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(ax + aw * 0.12, seaY + 3);
  ctx.quadraticCurveTo(ax + aw * 0.5, seaY + 7, ax + aw * 0.88, seaY + 3);
  ctx.stroke();

  // Cozy miniature timber cottage + glowing lantern window on the hill!
  const hx = ax + aw * 0.46;
  const hy = seaY - 17;
  ctx.fillStyle = night ? "#7c5b43" : "#b87e52";
  ctx.fillRect(hx - 8, hy, 16, 12);
  ctx.fillStyle = night ? "#603a30" : "#9c4d3a";
  ctx.beginPath();
  ctx.moveTo(hx - 11, hy + 1);
  ctx.lineTo(hx, hy - 8);
  ctx.lineTo(hx + 11, hy + 1);
  ctx.closePath();
  ctx.fill();
  // Warm lantern-lit window.
  ctx.fillStyle = night || golden ? "#ffe28a" : "#fff5cf";
  ctx.fillRect(hx - 2.5, hy + 4, 5, 5);
  // Tiny tree beside the cottage.
  ctx.fillStyle = night ? "#284735" : "#4d7a44";
  ctx.beginPath();
  ctx.arc(hx + 15, hy + 1, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#7a5338";
  ctx.fillRect(hx + 14, hy + 7, 2.2, 5);

  ctx.restore();

  // Stamp inner border & micro lettering.
  ctx.strokeStyle = pal.stampFrame;
  ctx.lineWidth = 1.4;
  roundRectPath(ctx, ax, ay, aw, ah, 3);
  ctx.stroke();

  ctx.fillStyle = pal.stampInk;
  ctx.font = "700 9px ui-sans-serif, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("ISLAND POST", 0, -hh + m + 5);

  ctx.font = "700 10px ui-monospace, monospace";
  ctx.fillText(`D·${Math.max(1, Math.floor(data.day))}`, 0, hh - m - 6);

  ctx.restore();
  ctx.restore();
}

function drawTinyCloud(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x - r * 0.55, y + r * 0.1, r * 0.52, 0, Math.PI * 2);
  ctx.arc(x, y - r * 0.1, r * 0.66, 0, Math.PI * 2);
  ctx.arc(x + r * 0.58, y + r * 0.12, r * 0.48, 0, Math.PI * 2);
  ctx.fill();
}

/** Draw the translucent angled rubber-stamp postmark + 3 wavy cancellation lines. */
function drawPostmark(
  ctx: CanvasRenderingContext2D,
  center: { cx: number; cy: number; r: number },
  data: PostcardData,
  pal: Palette,
) {
  const { cx, cy, r } = center;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.19);
  ctx.strokeStyle = pal.postmarkInk;
  ctx.fillStyle = pal.postmarkInk;

  // Wavy postal cancellation lines trailing to the left (and slightly across stamp on the right).
  ctx.lineWidth = 1.6;
  ctx.lineCap = "round";
  for (let row = -1; row <= 1; row++) {
    const oy = row * 9;
    ctx.beginPath();
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      const x = -r - 48 + t * 44;
      const y = oy + Math.sin(t * Math.PI * 3.5 + row * 0.5) * 3.1;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Concentric double ink ring.
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, r - 6, 0, Math.PI * 2);
  ctx.stroke();

  // Horizontal ink rules framing the center emblem.
  ctx.beginPath();
  ctx.moveTo(-r + 12, -11);
  ctx.lineTo(r - 12, -11);
  ctx.moveTo(-r + 12, 11);
  ctx.lineTo(r - 12, 11);
  ctx.stroke();

  // Top & bottom stamp text (kept crisp and readable).
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "700 10.5px ui-monospace, monospace";
  ctx.fillText(sanitizePostcardText(data.dayLabel, 14).toUpperCase(), 0, -22, r * 1.45);
  ctx.font = "700 9.5px ui-sans-serif, system-ui, sans-serif";
  ctx.fillText(sanitizePostcardText(data.levelLabel, 16).toUpperCase(), 0, 22, r * 1.45);

  // Tiny 4-point compass star in the center.
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const ang = (i * Math.PI) / 4;
    const rad = i % 2 === 0 ? 7.5 : 2.6;
    const px = Math.cos(ang) * rad;
    const py = Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Draw a miniature glazed ceramic Floatsee portrait using the villager's real head shape,
 * colors (primary/accent/glow), and expression — matching mockup 04!
 */
function drawFloatseeHead(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  v: PostcardVillager,
) {
  const { primary, accent, glow } = v.colors;
  ctx.save();
  ctx.translate(cx, cy);

  // Tiny floating ceramic collar ring below the head (signature Floatsee silhouette).
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.ellipse(0, r * 1.05, r * 0.44, r * 0.16, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = primary;
  ctx.beginPath();
  ctx.ellipse(0, r * 1.0, r * 0.34, r * 0.1, 0, 0, Math.PI * 2);
  ctx.fill();

  // Teacup handle sits behind/beside the mug body.
  if (v.head === "teacup") {
    ctx.strokeStyle = accent;
    ctx.lineWidth = r * 0.24;
    ctx.beginPath();
    ctx.arc(r * 0.78, -r * 0.02, r * 0.34, -Math.PI * 0.45, Math.PI * 0.45);
    ctx.stroke();
    ctx.strokeStyle = primary;
    ctx.lineWidth = r * 0.14;
    ctx.beginPath();
    ctx.arc(r * 0.78, -r * 0.02, r * 0.34, -Math.PI * 0.45, Math.PI * 0.45);
    ctx.stroke();
  }

  // Horned cube horns.
  if (v.head === "horned") {
    for (const side of [-1, 1]) {
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.moveTo(side * r * 0.48, -r * 0.62);
      ctx.quadraticCurveTo(side * r * 1.08, -r * 0.82, side * r * 0.84, -r * 1.24);
      ctx.quadraticCurveTo(side * r * 0.56, -r * 0.94, side * r * 0.24, -r * 0.74);
      ctx.closePath();
      ctx.fill();
    }
  }

  // Build head shape path.
  ctx.beginPath();
  switch (v.head) {
    case "cube":
    case "horned":
      roundRectPath(ctx, -r * 0.86, -r * 0.84, r * 1.72, r * 1.68, r * 0.36);
      break;
    case "teacup":
      roundRectPath(ctx, -r * 0.82, -r * 0.74, r * 1.64, r * 1.56, r * 0.32);
      break;
    case "star": {
      const pts = 5;
      for (let i = 0; i < pts * 2; i++) {
        const ang = (i * Math.PI) / pts - Math.PI / 2;
        const rad = i % 2 === 0 ? r * 1.08 : r * 0.58;
        const px = Math.cos(ang) * rad;
        const py = Math.sin(ang) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      break;
    }
    case "cloud":
      ctx.arc(-r * 0.46, r * 0.1, r * 0.54, 0, Math.PI * 2);
      ctx.arc(r * 0.46, r * 0.1, r * 0.54, 0, Math.PI * 2);
      ctx.arc(0, -r * 0.24, r * 0.62, 0, Math.PI * 2);
      ctx.arc(0, r * 0.22, r * 0.58, 0, Math.PI * 2);
      break;
    default:
      ctx.arc(0, 0, r * 0.9, 0, Math.PI * 2);
      break;
  }

  // Glazed ceramic gradient fill.
  const glaze = ctx.createRadialGradient(-r * 0.3, -r * 0.36, r * 0.12, 0, 0, r * 1.12);
  glaze.addColorStop(0, "#ffffff");
  glaze.addColorStop(0.24, primary);
  glaze.addColorStop(0.84, primary);
  glaze.addColorStop(1, accent);
  ctx.fillStyle = glaze;
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.lineWidth = Math.max(1.2, r * 0.08);
  ctx.stroke();

  // Teacup rim ellipse.
  if (v.head === "teacup") {
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.ellipse(0, -r * 0.66, r * 0.68, r * 0.16, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Glossy ceramic specular dot.
  ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
  ctx.beginPath();
  ctx.ellipse(-r * 0.32, -r * 0.38, r * 0.22, r * 0.12, -0.5, 0, Math.PI * 2);
  ctx.fill();

  // Expressive glowing face (uses dark ink on pale glazes, glowing tint on deep glazes).
  const darkBody = relativeLuminance(primary) < 0.34;
  const faceInk = darkBody ? glow : "#2f241d";
  const expr = v.expression ?? "happy";
  ctx.strokeStyle = faceInk;
  ctx.fillStyle = faceInk;
  ctx.lineWidth = Math.max(1.4, r * 0.1);
  ctx.lineCap = "round";

  if (expr === "excited") {
    for (const sx of [-0.3, 0.3]) {
      drawMiniStar(ctx, sx * r, -r * 0.05, r * 0.2, darkBody ? glow : "#d9822b");
    }
    ctx.beginPath();
    ctx.arc(0, r * 0.24, r * 0.16, 0, Math.PI);
    ctx.fill();
  } else if (expr === "angry") {
    ctx.beginPath();
    ctx.moveTo(-r * 0.42, -r * 0.18);
    ctx.lineTo(-r * 0.16, -r * 0.04);
    ctx.moveTo(r * 0.42, -r * 0.18);
    ctx.lineTo(r * 0.16, -r * 0.04);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, r * 0.36, r * 0.18, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
  } else if (expr === "sad") {
    for (const sx of [-0.28, 0.28]) {
      ctx.beginPath();
      ctx.arc(sx * r, -r * 0.02, r * 0.09, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(0, r * 0.34, r * 0.16, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
  } else {
    // Cozy default happy smile (^ ^ + tiny rosy cheeks).
    for (const sx of [-0.28, 0.28]) {
      ctx.beginPath();
      ctx.arc(sx * r, r * 0.02, r * 0.13, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, r * 0.16, r * 0.14, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
    ctx.fillStyle = "rgba(235, 126, 114, 0.38)";
    ctx.beginPath();
    ctx.arc(-r * 0.44, r * 0.16, r * 0.11, 0, Math.PI * 2);
    ctx.arc(r * 0.44, r * 0.16, r * 0.11, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawMiniStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  color: string,
) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const rad = i % 2 === 0 ? r : r * 0.42;
    const px = cx + Math.cos(a) * rad;
    const py = cy + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function relativeLuminance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 0.5;
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Draw the Floatsee villager portrait strip cleanly inside `rect`. */
function drawVillagerStrip(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  villagers: PostcardVillager[],
  maxCount: number,
  pal: Palette,
  centered = false,
) {
  const shown = villagers.slice(0, maxCount);
  const extra = Math.max(0, villagers.length - shown.length);
  const slots = shown.length + (extra > 0 ? 1 : 0);
  if (!slots) return;

  const chipH = Math.min(72, rect.h - 6);
  const gap = 10;
  const extraW = extra > 0 ? 66 : 0;
  const availForShown = rect.w - (extra > 0 ? extraW + gap : 0) -
    Math.max(0, shown.length - 1) * gap;
  const chipW = Math.max(96, Math.min(184, availForShown / Math.max(1, shown.length)));
  const totalW = shown.length * chipW + Math.max(0, shown.length - 1) * gap +
    (extra > 0 ? gap + extraW : 0);
  let x = centered ? rect.x + Math.max(0, (rect.w - totalW) * 0.5) : rect.x;
  const y = rect.y + (rect.h - chipH) * 0.5;

  for (const v of shown) {
    if (x + chipW > rect.x + rect.w + 1) break;
    ctx.save();
    ctx.fillStyle = pal.pillBg;
    ctx.strokeStyle = pal.pillBorder;
    ctx.lineWidth = 1.2;
    roundRectPath(ctx, x, y, chipW, chipH, 14);
    ctx.fill();
    ctx.stroke();

    const r = Math.min(20, chipH * 0.31);
    drawFloatseeHead(ctx, x + r + 14, y + chipH * 0.48, r, v);

    ctx.fillStyle = pal.inkPrimary;
    ctx.font = "600 17px ui-sans-serif, system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const name = sanitizePostcardText(v.name, 16) || "Villager";
    const textX = x + r * 2 + 24;
    const avail = Math.max(24, chipW - (textX - x) - 10);
    ctx.fillText(name, textX, y + chipH * 0.52, avail);
    ctx.restore();
    x += chipW + gap;
  }

  if (extra > 0 && x + 64 <= rect.x + rect.w + 1) {
    ctx.save();
    ctx.fillStyle = pal.pillBg;
    ctx.strokeStyle = pal.pillBorder;
    ctx.lineWidth = 1.2;
    roundRectPath(ctx, x, y, 66, chipH, 14);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = pal.inkSecondary;
    ctx.font = "700 18px ui-monospace, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`+${extra}`, x + 33, y + chipH * 0.52);
    ctx.restore();
  }
}

/** Word-wrap caption into at most `maxLines` lines within `maxWidth`. */
function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const cand = line ? `${line} ${w}` : w;
    if (ctx.measureText(cand).width <= maxWidth || !line) {
      line = cand;
    } else {
      lines.push(line);
      line = w;
      if (lines.length === maxLines - 1) break;
    }
  }
  const used = lines.join(" ").split(/\s+/).filter(Boolean).length;
  if (used < words.length) {
    const rest = words.slice(used).join(" ");
    lines.push(rest);
  }
  return lines.slice(0, maxLines);
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/**
 * Render the complete handcrafted painterly postcard onto `ctx`, resizing `ctx.canvas` to the
 * exact social aspect-ratio dimensions for `data.aspect`.
 */
export function renderPostcard(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource & { width: number; height: number },
  data: PostcardData,
): PostcardLayout {
  const hasVillagers = data.showVillagers && data.villagers.length > 0;
  const layout = computePostcardLayout(data.aspect, hasVillagers, data.theme);
  ctx.canvas.width = layout.width;
  ctx.canvas.height = layout.height;

  const pal = PALETTES[data.theme];
  drawPaperCard(ctx, layout, pal, data.theme, data.seed);
  drawPhotoMount(ctx, image, layout.photo, pal, data.theme);

  const worldName = sanitizePostcardText(data.worldName, 42) || "Agent Island";
  const greeting = sanitizePostcardText(data.greetingLabel, 36) || "Greetings from";
  const caption = sanitizePostcardText(data.caption, 96);
  const credit = sanitizePostcardText(data.credit ?? "agent-inception", 40) || "agent-inception";

  ctx.save();
  ctx.direction = data.rtl ? "rtl" : "ltr";

  if (layout.header) {
    // 9:16 vertical postcard: dedicated vintage header above the portrait viewport.
    const hx = data.rtl ? layout.header.x + layout.header.w : layout.header.x + 8;
    const maxTitleW = layout.stamp.x - layout.header.x - 78;
    ctx.textAlign = data.rtl ? "right" : "left";
    ctx.textBaseline = "top";
    ctx.fillStyle = pal.eyebrow;
    ctx.font = "700 18px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText(greeting.toUpperCase(), hx, layout.header.y + 12, maxTitleW);

    ctx.fillStyle = pal.inkPrimary;
    ctx.font = '700 54px Georgia, "Palatino Linotype", "Times New Roman", serif';
    ctx.fillText(worldName, hx, layout.header.y + 42, maxTitleW);

    const meta = [
      sanitizePostcardText(data.dayLabel, 18),
      sanitizePostcardText(data.levelLabel, 18),
      ...(data.showSeed && data.seedLabel ? [sanitizePostcardText(data.seedLabel, 20)] : []),
    ].filter(Boolean).join("  ·  ");
    ctx.fillStyle = pal.inkMuted;
    ctx.font = "600 17px ui-monospace, monospace";
    ctx.fillText(meta, hx, layout.header.y + 114, maxTitleW);

    if (data.theme !== "clean") {
      drawPostageStamp(ctx, layout.stamp, data, pal);
      drawPostmark(ctx, layout.postmark, data, pal);
    }

    // Caption centered in vertical footer.
    if (caption) {
      ctx.fillStyle = pal.inkSecondary;
      ctx.font = 'italic 30px Georgia, "Palatino Linotype", serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      const lines = wrapText(ctx, `“${caption}”`, layout.textArea.w - 24, 2);
      lines.forEach((ln, i) => {
        ctx.fillText(ln, layout.width * 0.5, layout.textArea.y + 8 + i * 38, layout.textArea.w);
      });
    }
  } else {
    // Landscape (3:2, 16:9) & Square (1:1): warm title, caption & stamp band below photo.
    const tx = data.rtl ? layout.textArea.x + layout.textArea.w : layout.textArea.x + 4;
    ctx.textAlign = data.rtl ? "right" : "left";
    ctx.textBaseline = "top";

    ctx.fillStyle = pal.eyebrow;
    ctx.font = "700 14px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText(greeting.toUpperCase(), tx, layout.textArea.y + 2, layout.textArea.w);

    const titleSize = data.aspect === "16:9" ? 40 : 44;
    ctx.fillStyle = pal.inkPrimary;
    ctx.font = `700 ${titleSize}px Georgia, "Palatino Linotype", "Times New Roman", serif`;
    ctx.fillText(worldName, tx, layout.textArea.y + 22, layout.textArea.w);

    if (caption) {
      ctx.fillStyle = pal.inkSecondary;
      const capSize = data.aspect === "16:9" ? 21 : 23;
      ctx.font = `italic ${capSize}px Georgia, "Palatino Linotype", serif`;
      const lines = wrapText(ctx, `“${caption}”`, layout.textArea.w, layout.portraits ? 1 : 2);
      lines.forEach((ln, i) => {
        ctx.fillText(
          ln,
          tx,
          layout.textArea.y + titleSize + 30 + i * (capSize + 7),
          layout.textArea.w,
        );
      });
    }

    if (data.theme === "clean") {
      // Minimalist archival stamp text in bottom-right corner.
      const meta = [
        sanitizePostcardText(data.dayLabel, 18),
        sanitizePostcardText(data.levelLabel, 18),
        ...(data.showSeed && data.seedLabel ? [sanitizePostcardText(data.seedLabel, 20)] : []),
      ].filter(Boolean).join(" · ");
      ctx.fillStyle = pal.inkMuted;
      ctx.font = "600 15px ui-monospace, monospace";
      ctx.textAlign = "right";
      ctx.fillText(meta, layout.footer.x + layout.footer.w, layout.textArea.y + 14, 300);
    } else {
      drawPostageStamp(ctx, layout.stamp, data, pal);
      drawPostmark(ctx, layout.postmark, data, pal);
    }
  }
  ctx.restore();

  // Floatsee villager portrait strip!
  if (layout.portraits && hasVillagers) {
    drawVillagerStrip(
      ctx,
      layout.portraits,
      data.villagers,
      layout.maxPortraits,
      pal,
      layout.header !== null,
    );
  }

  // Tiny colophon & optional seed serial along the bottom frame edge, clear of corner filigree.
  ctx.save();
  ctx.fillStyle = pal.inkMuted;
  ctx.font = "600 13px ui-monospace, monospace";
  ctx.textBaseline = "bottom";
  const bottomY = layout.height - (data.theme === "clean" ? 16 : 36);
  ctx.textAlign = "right";
  const rightMeta = data.showSeed && data.seedLabel && !layout.header && data.theme !== "clean"
    ? `${sanitizePostcardText(data.seedLabel, 20)}  ·  ${credit}`
    : credit;
  ctx.fillText(rightMeta, layout.width - (data.theme === "clean" ? 42 : 70), bottomY, 420);
  ctx.restore();

  return layout;
}

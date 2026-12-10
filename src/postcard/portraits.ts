import {
  type Palette,
  type PostcardVillager,
  type Rect,
  roundRectPath,
  sanitizePostcardText,
} from "./layout.ts";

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

  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.ellipse(0, r * 1.05, r * 0.44, r * 0.16, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = primary;
  ctx.beginPath();
  ctx.ellipse(0, r * 1.0, r * 0.34, r * 0.1, 0, 0, Math.PI * 2);
  ctx.fill();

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

  if (v.head === "teacup") {
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.ellipse(0, -r * 0.66, r * 0.68, r * 0.16, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
  ctx.beginPath();
  ctx.ellipse(-r * 0.32, -r * 0.38, r * 0.22, r * 0.12, -0.5, 0, Math.PI * 2);
  ctx.fill();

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

export function drawVillagerStrip(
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

import {
  computePostcardLayout,
  PALETTES,
  type PostcardData,
  type PostcardLayout,
  sanitizePostcardText,
} from "./layout.ts";
import { drawPaperCard, drawPhotoMount, drawPostageStamp, drawPostmark } from "./motifs.ts";
import { drawVillagerStrip } from "./portraits.ts";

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
    const candidate = line ? `${line} ${w}` : w;
    if (ctx.measureText(candidate).width <= maxWidth || !line) {
      line = candidate;
    } else {
      lines.push(line);
      line = w;
      if (lines.length === maxLines - 1) break;
    }
  }
  const used = lines.join(" ").split(/\s+/).filter(Boolean).length;
  if (used < words.length) lines.push(words.slice(used).join(" "));
  return lines.slice(0, maxLines);
}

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

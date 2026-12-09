import {
  type Palette,
  type PostcardData,
  type PostcardLayout,
  type PostcardTheme,
  type Rect,
  roundRectPath,
  sanitizePostcardText,
} from "./layout.ts";

function seededRand(seed: number) {
  let state = (seed >>> 0) || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

export function drawPaperCard(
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
      const angle = rand() * Math.PI * 2;
      const len = 5 + rand() * 14;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(angle) * len, y + Math.sin(angle) * len);
      ctx.stroke();
    }
  }
  if (theme === "twilight") {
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

export function drawPhotoMount(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource & { width: number; height: number },
  photo: Rect,
  pal: Palette,
  theme: PostcardTheme,
) {
  ctx.save();
  ctx.shadowColor = pal.photoShadow;
  ctx.shadowBlur = theme === "clean" ? 14 : 22;
  ctx.shadowOffsetY = theme === "clean" ? 4 : 7;
  ctx.fillStyle = pal.matBg;
  roundRectPath(ctx, photo.x - 5, photo.y - 5, photo.w + 10, photo.h + 10, 12);
  ctx.fill();
  ctx.restore();

  const targetRatio = photo.w / photo.h;
  const srcW = image.width || 1;
  const srcH = image.height || 1;
  const srcRatio = srcW / srcH;
  let sw = srcW;
  let sh = srcH;
  let sx = 0;
  let sy = 0;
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

  ctx.save();
  ctx.strokeStyle = pal.borderOuter;
  ctx.lineWidth = 1.25;
  roundRectPath(ctx, photo.x, photo.y, photo.w, photo.h, 8);
  ctx.stroke();
  ctx.restore();
}

export function drawPostageStamp(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  data: PostcardData,
  pal: Palette,
) {
  const cx = rect.x + rect.w * 0.5;
  const cy = rect.y + rect.h * 0.5;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(0.036);

  const hw = rect.w * 0.5;
  const hh = rect.h * 0.5;

  ctx.save();
  ctx.shadowColor = pal.photoShadow;
  ctx.shadowBlur = 10;
  ctx.shadowOffsetX = 1.5;
  ctx.shadowOffsetY = 3;
  ctx.fillStyle = pal.stampPaper;
  ctx.fillRect(-hw, -hh, rect.w, rect.h);
  ctx.restore();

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

  const m = 11;
  const ax = -hw + m;
  const ay = -hh + m + 13;
  const aw = rect.w - m * 2;
  const ah = rect.h - m * 2 - 28;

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

  if (night) {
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

  const seaY = ay + ah * 0.68;
  ctx.fillStyle = night ? "#20475c" : rainy ? "#4c7d87" : "#4ea5a9";
  ctx.fillRect(ax, seaY, aw, ay + ah - seaY);
  ctx.strokeStyle = night ? "rgba(180, 220, 235, 0.32)" : "rgba(255, 250, 224, 0.48)";
  ctx.lineWidth = 1;
  for (let i = 0; i < 3; i++) {
    const wy = seaY + 7 + i * 7;
    ctx.beginPath();
    ctx.moveTo(ax + 10 + i * 8, wy);
    ctx.lineTo(ax + 30 + i * 10, wy);
    ctx.stroke();
  }

  ctx.fillStyle = night ? "#355744" : rainy ? "#597e57" : "#78a45c";
  ctx.beginPath();
  ctx.moveTo(ax + aw * 0.08, seaY + 4);
  ctx.quadraticCurveTo(ax + aw * 0.48, seaY - 34, ax + aw * 0.92, seaY + 4);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = night ? "#8d8167" : "#e9d4a6";
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(ax + aw * 0.12, seaY + 3);
  ctx.quadraticCurveTo(ax + aw * 0.5, seaY + 7, ax + aw * 0.88, seaY + 3);
  ctx.stroke();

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
  ctx.fillStyle = night || golden ? "#ffe28a" : "#fff5cf";
  ctx.fillRect(hx - 2.5, hy + 4, 5, 5);
  ctx.fillStyle = night ? "#284735" : "#4d7a44";
  ctx.beginPath();
  ctx.arc(hx + 15, hy + 1, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#7a5338";
  ctx.fillRect(hx + 14, hy + 7, 2.2, 5);

  ctx.restore();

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

export function drawPostmark(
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

  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, r - 6, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(-r + 12, -11);
  ctx.lineTo(r - 12, -11);
  ctx.moveTo(-r + 12, 11);
  ctx.lineTo(r - 12, 11);
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "700 10.5px ui-monospace, monospace";
  ctx.fillText(sanitizePostcardText(data.dayLabel, 14).toUpperCase(), 0, -22, r * 1.45);
  ctx.font = "700 9.5px ui-sans-serif, system-ui, sans-serif";
  ctx.fillText(sanitizePostcardText(data.levelLabel, 16).toUpperCase(), 0, 22, r * 1.45);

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

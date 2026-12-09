import type { Expression } from "../sim/floatsee.ts";

export function drawTeePreset(ctx: CanvasRenderingContext2D, name: string, s: number) {
  const verticalGradient = (y0: number, y1: number, c0: string, c1: string) => {
    const gradient = ctx.createLinearGradient(0, y0, 0, y1);
    gradient.addColorStop(0, c0);
    gradient.addColorStop(1, c1);
    return gradient;
  };
  switch (name) {
    case "sprout":
      ctx.fillStyle = verticalGradient(0, s, "#f7ecd2", "#e8d3a9");
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = "#8a5a36";
      ctx.beginPath();
      ctx.ellipse(s * 0.5, s * 0.88, s * 0.44, s * 0.18, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#6e4326";
      ctx.fillRect(0, s * 0.82, s, s * 0.18);
      ctx.strokeStyle = "#3f7d32";
      ctx.lineWidth = s * 0.075;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(s * 0.5, s * 0.78);
      ctx.quadraticCurveTo(s * 0.48, s * 0.5, s * 0.52, s * 0.34);
      ctx.stroke();
      ctx.fillStyle = "#5ba63b";
      ctx.beginPath();
      ctx.ellipse(s * 0.35, s * 0.45, s * 0.16, s * 0.095, -0.55, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#76c449";
      ctx.beginPath();
      ctx.ellipse(s * 0.65, s * 0.38, s * 0.17, s * 0.1, 0.5, 0, Math.PI * 2);
      ctx.fill();
      break;

    case "sun":
      ctx.fillStyle = verticalGradient(0, s, "#2d5d8c", "#4b8ab5");
      ctx.fillRect(0, 0, s, s);
      ctx.save();
      ctx.translate(s * 0.5, s * 0.5);
      ctx.strokeStyle = "#ffd66b";
      ctx.lineCap = "round";
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const r1 = i % 2 === 0 ? s * 0.42 : s * 0.35;
        ctx.lineWidth = i % 2 === 0 ? s * 0.055 : s * 0.038;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * s * 0.23, Math.sin(a) * s * 0.23);
        ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
        ctx.stroke();
      }
      ctx.fillStyle = "#ffbe3b";
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fff1a8";
      ctx.beginPath();
      ctx.arc(-s * 0.04, -s * 0.04, s * 0.11, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      break;

    case "tree": {
      ctx.fillStyle = verticalGradient(0, s * 0.78, "#9c47b8", "#f6a65b");
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = "#4d8a3f";
      ctx.beginPath();
      ctx.ellipse(s * 0.5, s * 0.92, s * 0.65, s * 0.26, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#4a2a24";
      ctx.lineWidth = s * 0.11;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(s * 0.5, s * 0.84);
      ctx.lineTo(s * 0.5, s * 0.48);
      ctx.stroke();
      const puffs: readonly (readonly [number, number, number, string])[] = [
        [0.32, 0.38, 0.19, "#8e349e"],
        [0.68, 0.4, 0.18, "#8e349e"],
        [0.5, 0.28, 0.23, "#c44ec7"],
        [0.38, 0.3, 0.17, "#e268cb"],
        [0.62, 0.32, 0.16, "#f28ad0"],
      ];
      for (const [x, y, r, col] of puffs) {
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(s * x, s * y, s * r, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    case "campfire":
      ctx.fillStyle = verticalGradient(0, s, "#f5e7c9", "#e4cda3");
      ctx.fillRect(0, 0, s, s);
      ctx.strokeStyle = "#7a4726";
      ctx.lineWidth = s * 0.1;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(s * 0.22, s * 0.82);
      ctx.lineTo(s * 0.78, s * 0.68);
      ctx.moveTo(s * 0.78, s * 0.82);
      ctx.lineTo(s * 0.22, s * 0.68);
      ctx.stroke();
      ctx.fillStyle = "#f26b26";
      ctx.beginPath();
      ctx.moveTo(s * 0.5, s * 0.15);
      ctx.quadraticCurveTo(s * 0.8, s * 0.45, s * 0.68, s * 0.7);
      ctx.quadraticCurveTo(s * 0.5, s * 0.76, s * 0.32, s * 0.7);
      ctx.quadraticCurveTo(s * 0.2, s * 0.45, s * 0.5, s * 0.15);
      ctx.fill();
      ctx.fillStyle = "#ffdd57";
      ctx.beginPath();
      ctx.moveTo(s * 0.5, s * 0.34);
      ctx.quadraticCurveTo(s * 0.66, s * 0.54, s * 0.58, s * 0.68);
      ctx.quadraticCurveTo(s * 0.5, s * 0.72, s * 0.42, s * 0.68);
      ctx.quadraticCurveTo(s * 0.34, s * 0.54, s * 0.5, s * 0.34);
      ctx.fill();
      break;

    case "stars": {
      ctx.fillStyle = verticalGradient(0, s, "#1f2e66", "#3b569c");
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = "#263569";
      ctx.beginPath();
      ctx.ellipse(s * 0.28, s * 0.92, s * 0.48, s * 0.22, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#1c2854";
      ctx.beginPath();
      ctx.ellipse(s * 0.75, s * 0.96, s * 0.52, s * 0.25, 0, 0, Math.PI * 2);
      ctx.fill();
      const draw4Star = (x: number, y: number, r: number) => {
        ctx.fillStyle = "#fff199";
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          const rr = i % 2 === 0 ? r : r * 0.32;
          const px = x + Math.cos(a) * rr;
          const py = y + Math.sin(a) * rr;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
      };
      draw4Star(s * 0.3, s * 0.28, s * 0.13);
      draw4Star(s * 0.72, s * 0.34, s * 0.11);
      draw4Star(s * 0.52, s * 0.52, s * 0.085);
      ctx.fillStyle = "#ffe896";
      for (const [x, y] of [[0.56, 0.2], [0.22, 0.54], [0.8, 0.58]]) {
        ctx.beginPath();
        ctx.arc(s * x, s * y, s * 0.03, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    case "shield":
      ctx.fillStyle = verticalGradient(0, s, "#313b6e", "#22294f");
      ctx.fillRect(0, 0, s, s);
      ctx.beginPath();
      ctx.moveTo(s * 0.22, s * 0.18);
      ctx.lineTo(s * 0.78, s * 0.18);
      ctx.lineTo(s * 0.78, s * 0.5);
      ctx.quadraticCurveTo(s * 0.76, s * 0.76, s * 0.5, s * 0.86);
      ctx.quadraticCurveTo(s * 0.24, s * 0.76, s * 0.22, s * 0.5);
      ctx.closePath();
      ctx.fillStyle = "#485999";
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.fillStyle = "#d9e2f2";
      ctx.fillRect(s * 0.5, 0, s * 0.5, s);
      ctx.restore();
      ctx.strokeStyle = "#e6dcc8";
      ctx.lineWidth = s * 0.06;
      ctx.stroke();
      break;

    case "flower":
      ctx.fillStyle = verticalGradient(0, s, "#f7ecd2", "#e7d4af");
      ctx.fillRect(0, 0, s, s);
      ctx.strokeStyle = "#4a8b3b";
      ctx.lineWidth = s * 0.07;
      ctx.beginPath();
      ctx.moveTo(s * 0.5, s * 0.88);
      ctx.lineTo(s * 0.5, s * 0.5);
      ctx.stroke();
      ctx.fillStyle = "#ec6d88";
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(
          s * 0.5 + Math.cos(a) * s * 0.16,
          s * 0.42 + Math.sin(a) * s * 0.16,
          s * 0.11,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
      ctx.fillStyle = "#ffd659";
      ctx.beginPath();
      ctx.arc(s * 0.5, s * 0.42, s * 0.11, 0, Math.PI * 2);
      ctx.fill();
      break;

    case "heart":
    default:
      ctx.fillStyle = verticalGradient(0, s, "#faf0dc", "#edd7b4");
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = "#df5668";
      ctx.beginPath();
      ctx.moveTo(s * 0.5, s * 0.78);
      ctx.bezierCurveTo(s * 0.14, s * 0.56, s * 0.16, s * 0.24, s * 0.36, s * 0.24);
      ctx.bezierCurveTo(s * 0.46, s * 0.24, s * 0.5, s * 0.33, s * 0.5, s * 0.36);
      ctx.bezierCurveTo(s * 0.5, s * 0.33, s * 0.54, s * 0.24, s * 0.64, s * 0.24);
      ctx.bezierCurveTo(s * 0.84, s * 0.24, s * 0.86, s * 0.56, s * 0.5, s * 0.78);
      ctx.fill();
      break;
  }
}

export function drawExpression(
  ctx: CanvasRenderingContext2D,
  mood: Expression,
  style: string,
  glowHex: string,
  s: number,
) {
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const glowStroke = (lw: number, drawPath: () => void, coreColor = glowHex) => {
    ctx.save();
    ctx.shadowColor = "rgba(28, 20, 34, 0.55)";
    ctx.shadowBlur = s * 0.04;
    ctx.strokeStyle = "rgba(38, 28, 46, 0.84)";
    ctx.lineWidth = lw * 1.65;
    drawPath();
    ctx.stroke();
    ctx.shadowColor = coreColor;
    ctx.shadowBlur = s * 0.08;
    ctx.strokeStyle = coreColor;
    ctx.lineWidth = lw;
    drawPath();
    ctx.stroke();
    ctx.restore();
  };

  const glowFill = (drawPath: () => void, coreColor = glowHex, pad = s * 0.048) => {
    ctx.save();
    ctx.shadowColor = "rgba(28, 20, 34, 0.55)";
    ctx.shadowBlur = s * 0.04;
    ctx.strokeStyle = "rgba(38, 28, 46, 0.84)";
    ctx.lineWidth = pad;
    drawPath();
    ctx.stroke();
    ctx.shadowColor = coreColor;
    ctx.shadowBlur = s * 0.08;
    ctx.fillStyle = coreColor;
    drawPath();
    ctx.fill();
    ctx.restore();
  };

  if (style === "minimal") {
    const dot = (x: number, y: number, r: number) =>
      glowFill(() => {
        ctx.beginPath();
        ctx.arc(s * x, s * y, s * r, 0, Math.PI * 2);
      });
    if (mood === "happy") {
      dot(0.32, 0.44, 0.055);
      dot(0.68, 0.44, 0.055);
      glowStroke(s * 0.06, () => {
        ctx.beginPath();
        ctx.arc(s * 0.5, s * 0.52, s * 0.09, 0.15 * Math.PI, 0.85 * Math.PI);
      });
    } else if (mood === "sad") {
      dot(0.32, 0.46, 0.055);
      dot(0.68, 0.46, 0.055);
      glowStroke(s * 0.06, () => {
        ctx.beginPath();
        ctx.arc(s * 0.5, s * 0.66, s * 0.09, 1.2 * Math.PI, 1.8 * Math.PI);
      });
    } else if (mood === "angry") {
      glowStroke(s * 0.06, () => {
        ctx.beginPath();
        ctx.moveTo(s * 0.24, s * 0.35);
        ctx.lineTo(s * 0.4, s * 0.43);
        ctx.moveTo(s * 0.76, s * 0.35);
        ctx.lineTo(s * 0.6, s * 0.43);
      });
      dot(0.33, 0.49, 0.045);
      dot(0.67, 0.49, 0.045);
      glowStroke(s * 0.055, () => {
        ctx.beginPath();
        ctx.moveTo(s * 0.41, s * 0.63);
        ctx.lineTo(s * 0.59, s * 0.63);
      });
    } else {
      dot(0.32, 0.42, 0.068);
      dot(0.68, 0.42, 0.068);
      glowFill(() => {
        ctx.beginPath();
        ctx.arc(s * 0.5, s * 0.56, s * 0.11, 0, Math.PI);
      });
    }
    ctx.restore();
    return;
  }

  const blush = (y: number) => {
    ctx.save();
    ctx.shadowBlur = s * 0.07;
    ctx.shadowColor = "#f2788f";
    ctx.fillStyle = "rgba(244, 118, 138, 0.82)";
    ctx.beginPath();
    ctx.ellipse(s * 0.19, s * y, s * 0.088, s * 0.052, 0, 0, Math.PI * 2);
    ctx.ellipse(s * 0.81, s * y, s * 0.088, s * 0.052, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  switch (mood) {
    case "happy":
      blush(0.57);
      glowStroke(s * 0.078, () => {
        ctx.beginPath();
        ctx.arc(s * 0.3, s * 0.49, s * 0.1, Math.PI * 1.12, Math.PI * 1.88);
      });
      glowStroke(s * 0.078, () => {
        ctx.beginPath();
        ctx.arc(s * 0.7, s * 0.49, s * 0.1, Math.PI * 1.12, Math.PI * 1.88);
      });
      glowStroke(s * 0.072, () => {
        if (style === "kawaii") {
          ctx.beginPath();
          ctx.arc(s * 0.44, s * 0.56, s * 0.065, 0.08 * Math.PI, 0.92 * Math.PI);
          ctx.arc(s * 0.56, s * 0.56, s * 0.065, 0.08 * Math.PI, 0.92 * Math.PI);
        } else {
          ctx.beginPath();
          ctx.arc(s * 0.5, s * 0.54, s * 0.09, 0.12 * Math.PI, 0.88 * Math.PI);
        }
      });
      break;

    case "sad": {
      glowStroke(s * 0.076, () => {
        ctx.beginPath();
        ctx.moveTo(s * 0.21, s * 0.49);
        ctx.quadraticCurveTo(s * 0.31, s * 0.44, s * 0.4, s * 0.35);
        ctx.moveTo(s * 0.79, s * 0.49);
        ctx.quadraticCurveTo(s * 0.69, s * 0.44, s * 0.6, s * 0.35);
      });
      const tear = (x: number, y: number) =>
        glowFill(
          () => {
            ctx.beginPath();
            ctx.moveTo(s * x, s * (y - 0.075));
            ctx.quadraticCurveTo(s * (x + 0.072), s * (y + 0.04), s * x, s * (y + 0.075));
            ctx.quadraticCurveTo(s * (x - 0.072), s * (y + 0.04), s * x, s * (y - 0.075));
            ctx.closePath();
          },
          "#b8f0ff",
          s * 0.04,
        );
      tear(0.24, 0.59);
      tear(0.76, 0.59);
      glowStroke(s * 0.072, () => {
        ctx.beginPath();
        ctx.arc(s * 0.5, s * 0.71, s * 0.1, Math.PI * 1.18, Math.PI * 1.82);
      });
      break;
    }

    case "angry":
      glowStroke(s * 0.068, () => {
        ctx.beginPath();
        ctx.moveTo(s * 0.22, s * 0.33);
        ctx.lineTo(s * 0.38, s * 0.44);
        ctx.lineTo(s * 0.23, s * 0.51);
        ctx.moveTo(s * 0.78, s * 0.33);
        ctx.lineTo(s * 0.62, s * 0.44);
        ctx.lineTo(s * 0.77, s * 0.51);
      });
      glowStroke(s * 0.068, () => {
        ctx.beginPath();
        ctx.arc(s * 0.5, s * 0.71, s * 0.115, Math.PI * 1.2, Math.PI * 1.8);
      });
      break;

    case "excited": {
      blush(0.6);
      const star = (cx: number, cy: number, outer: number, inner: number) =>
        glowFill(
          () => {
            ctx.beginPath();
            for (let i = 0; i < 10; i++) {
              const a = -Math.PI / 2 + (i / 10) * Math.PI * 2;
              const r = i % 2 === 0 ? outer : inner;
              const x = cx + Math.cos(a) * r;
              const y = cy + Math.sin(a) * r;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.closePath();
          },
          glowHex,
          s * 0.05,
        );
      star(s * 0.29, s * 0.41, s * 0.155, s * 0.068);
      star(s * 0.71, s * 0.41, s * 0.155, s * 0.068);
      ctx.save();
      ctx.fillStyle = "#4d1920";
      ctx.beginPath();
      ctx.moveTo(s * 0.36, s * 0.57);
      ctx.lineTo(s * 0.64, s * 0.57);
      ctx.quadraticCurveTo(s * 0.63, s * 0.8, s * 0.5, s * 0.8);
      ctx.quadraticCurveTo(s * 0.37, s * 0.8, s * 0.36, s * 0.57);
      ctx.fill();
      ctx.fillStyle = "#ff7678";
      ctx.beginPath();
      ctx.ellipse(s * 0.5, s * 0.73, s * 0.09, s * 0.052, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = glowHex;
      ctx.lineWidth = s * 0.036;
      ctx.beginPath();
      ctx.moveTo(s * 0.36, s * 0.57);
      ctx.lineTo(s * 0.64, s * 0.57);
      ctx.quadraticCurveTo(s * 0.63, s * 0.8, s * 0.5, s * 0.8);
      ctx.quadraticCurveTo(s * 0.37, s * 0.8, s * 0.36, s * 0.57);
      ctx.stroke();
      ctx.restore();
      break;
    }
  }
  ctx.restore();
}

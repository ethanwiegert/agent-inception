import type { ChronicleFrame } from "./chronicle_db.ts";
import { type PostcardAspect, sanitizePostcardText } from "./postcard.ts";

export interface RecorderFormat {
  mimeType: string;
  ext: "mp4" | "webm";
}

const RECORDER_CANDIDATES: readonly RecorderFormat[] = [
  { mimeType: "video/mp4;codecs=avc1.42E01E", ext: "mp4" },
  { mimeType: "video/mp4", ext: "mp4" },
  { mimeType: "video/webm;codecs=vp9", ext: "webm" },
  { mimeType: "video/webm;codecs=vp8", ext: "webm" },
  { mimeType: "video/webm", ext: "webm" },
];

const TIMELAPSE_DIMS: Record<PostcardAspect, [number, number]> = {
  "3:2": [1080, 720],
  "16:9": [1280, 720],
  "1:1": [900, 900],
  "9:16": [720, 1280],
};

export function selectRecorderMime(
  isSupported?: (mime: string) => boolean,
): RecorderFormat | null {
  const check = isSupported ??
    ((mime: string) =>
      typeof MediaRecorder !== "undefined" &&
      typeof MediaRecorder.isTypeSupported === "function" &&
      MediaRecorder.isTypeSupported(mime));
  if (!isSupported && typeof MediaRecorder === "undefined") return null;
  for (const candidate of RECORDER_CANDIDATES) {
    try {
      if (check(candidate.mimeType)) return candidate;
    } catch {
      continue;
    }
  }
  return null;
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Image decode failed"));
    img.src = src;
  });
}

export function canvasToBlob(canvas: HTMLCanvasElement, type = "image/png"): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Canvas export failed"))),
      type,
    );
  });
}

export async function stitchTimelapse(
  frames: ChronicleFrame[],
  aspect: PostcardAspect,
  worldName: string,
  mime: RecorderFormat,
): Promise<{ blob: Blob; ext: "mp4" | "webm" } | null> {
  const [w, h] = TIMELAPSE_DIMS[aspect];
  const exportCanvas = document.createElement("canvas");
  exportCanvas.width = w;
  exportCanvas.height = h;
  const ctx = exportCanvas.getContext("2d")!;

  const decoded: { img: HTMLImageElement; frame: ChronicleFrame }[] = [];
  for (const frame of frames.slice(-36)) {
    try {
      decoded.push({ img: await loadImage(`data:image/jpeg;base64,${frame.jpeg}`), frame });
    } catch {
      continue;
    }
  }
  if (decoded.length < 2) return null;

  const stream = exportCanvas.captureStream(30);
  const recorder = new MediaRecorder(stream, {
    mimeType: mime.mimeType,
    videoBitsPerSecond: 5_000_000,
  });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data);
  };
  const stopped = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });
  recorder.start();

  const worldTitle = sanitizePostcardText(worldName, 40) || "Agent Island";
  const drawCover = (img: HTMLImageElement, alpha: number) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    const srcRatio = img.width / img.height;
    const dstRatio = w / h;
    let sw = img.width;
    let sh = img.height;
    let sx = 0;
    let sy = 0;
    if (srcRatio > dstRatio) {
      sw = img.height * dstRatio;
      sx = (img.width - sw) / 2;
    } else {
      sh = img.width / dstRatio;
      sy = (img.height - sh) / 2;
    }
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
    ctx.restore();
  };
  const drawBanner = (label: string) => {
    ctx.save();
    const bannerW = Math.min(w - 48, 520);
    ctx.fillStyle = "rgba(24, 20, 28, 0.72)";
    ctx.fillRect(24, h - 72, bannerW, 46);
    ctx.strokeStyle = "rgba(232, 196, 118, 0.5)";
    ctx.lineWidth = 1.2;
    ctx.strokeRect(24, h - 72, bannerW, 46);
    ctx.fillStyle = "#faf2e2";
    ctx.font = '600 18px Georgia, "Palatino Linotype", serif';
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(`${worldTitle}  ·  ${sanitizePostcardText(label, 48)}`, 40, h - 49, 488);
    ctx.restore();
  };

  const holdMs = Math.max(240, Math.min(850, Math.round(7000 / decoded.length)));
  const steps = Math.max(4, Math.round(holdMs / 33));
  for (let i = 0; i < decoded.length; i++) {
    const current = decoded[i];
    const previous = i > 0 ? decoded[i - 1] : null;
    for (let s = 0; s < steps; s++) {
      const blend = previous && s < 4 ? (s + 1) / 4 : 1;
      if (previous && blend < 1) drawCover(previous.img, 1);
      drawCover(current.img, blend);
      drawBanner(current.frame.label);
      await new Promise((r) => setTimeout(r, 33));
    }
  }
  recorder.stop();
  await stopped;
  return { blob: new Blob(chunks, { type: mime.mimeType }), ext: mime.ext };
}

export function startLiveRecorder(
  canvas: HTMLCanvasElement,
  mime: RecorderFormat,
  durationSec: number,
  callbacks: {
    onTick: (remainingSec: number) => void;
    onComplete: (blob: Blob, ext: "mp4" | "webm") => void;
  },
): () => void {
  const stream = canvas.captureStream(30);
  const recorder = new MediaRecorder(stream, {
    mimeType: mime.mimeType,
    videoBitsPerSecond: 5_000_000,
  });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data);
  };
  let remaining = durationSec;
  const stop = () => {
    clearInterval(timer);
    if (recorder.state !== "inactive") recorder.stop();
  };
  const timer = setInterval(() => {
    remaining = Math.max(0, remaining - 1);
    if (remaining === 0) stop();
    else callbacks.onTick(remaining);
  }, 1000);
  recorder.onstop = () => {
    clearInterval(timer);
    callbacks.onComplete(new Blob(chunks, { type: mime.mimeType }), mime.ext);
  };
  recorder.start();
  return stop;
}

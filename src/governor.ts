import type { Quality } from "./render/renderer.ts";

const QUALITIES: readonly Quality[] = ["low", "medium", "high"];
const SCALE_MIN = 0.5;
const SCALE_STEP = 0.1;
const SLOW_FRAME_MS = 20;
const SEVERE_FRAME_MS = 45;
const ADAPT_WINDOW_MS = 2000;
const DESKTOP_TARGET_PIXELS = 2_600_000;
const MOBILE_TARGET_PIXELS = 900_000;

export function grassForQuality(
  quality: Quality,
  fixedGrass: number | null,
  softwareGpu: boolean,
): number {
  if (fixedGrass !== null) return fixedGrass;
  if (softwareGpu) return quality === "low" ? 0.25 : 0.3;
  return quality === "low" ? 0.4 : quality === "medium" ? 0.65 : 1;
}

export class FrameGovernor {
  quality: Quality;
  qualityFixed: boolean;
  renderScale: number;
  private windowStart = 0;
  private windowFrames = 0;
  private windowSlow = 0;
  private windowMs = 0;
  private slowWindows = 0;
  private fastWindows = 0;
  private untimedUpgradeWindows = 6;

  constructor(
    private canvas: HTMLCanvasElement,
    private mobile: boolean,
    private fixedScale: number | null,
    fixedQuality: Quality | null,
    softwareGpu: boolean,
  ) {
    this.quality = fixedQuality ?? (softwareGpu || mobile ? "low" : "high");
    this.qualityFixed = fixedQuality !== null;
    this.renderScale = this.computeInitialScale(softwareGpu);
  }

  private computeInitialScale(softwareGpu: boolean): number {
    if (this.fixedScale !== null) return this.fixedScale;
    if (softwareGpu) return SCALE_MIN;
    if (this.mobile) return 0.7;
    const maxDpr = Math.min(devicePixelRatio || 1, 2);
    const pixels = Math.max(1, this.canvas.clientWidth * maxDpr) *
      Math.max(1, this.canvas.clientHeight * maxDpr);
    if (pixels <= DESKTOP_TARGET_PIXELS) return 1;
    return Math.max(SCALE_MIN, Math.round(Math.sqrt(DESKTOP_TARGET_PIXELS / pixels) * 10) / 10);
  }

  resetWindow(now = 0) {
    this.windowStart = now;
    this.windowFrames = 0;
    this.windowSlow = 0;
    this.windowMs = 0;
  }

  resetTiming() {
    this.resetWindow(0);
    this.slowWindows = 0;
    this.fastWindows = 0;
  }

  stepDownForRecovery() {
    if (!this.qualityFixed) this.quality = "low";
    if (this.fixedScale === null) this.renderScale = Math.min(this.renderScale, 0.7);
  }

  setQuality(next: Quality): boolean {
    if (next === this.quality || !QUALITIES.includes(next)) return false;
    this.quality = next;
    return true;
  }

  setUserQuality(choice: "auto" | Quality): boolean {
    this.qualityFixed = choice !== "auto";
    return choice !== "auto" ? this.setQuality(choice) : false;
  }

  resizeCanvas(softwareGpu: boolean): { cssWidth: number; cssHeight: number } {
    const cssWidth = this.canvas.clientWidth;
    const cssHeight = this.canvas.clientHeight;
    const maxDpr = softwareGpu ? 1 : this.mobile ? 1.5 : 2;
    let dpr = Math.min(devicePixelRatio || 1, maxDpr);
    if (this.mobile && this.fixedScale === null) {
      dpr = Math.min(dpr, Math.sqrt(MOBILE_TARGET_PIXELS / Math.max(1, cssWidth * cssHeight)));
    }
    const width = Math.max(1, Math.floor(cssWidth * dpr * this.renderScale));
    const height = Math.max(1, Math.floor(cssHeight * dpr * this.renderScale));
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
    return { cssWidth, cssHeight };
  }

  sample(
    now: number,
    interval: number,
    gpuMs: number,
    softwareGpu: boolean,
  ): { qualityChanged: boolean; scaleChanged: boolean } {
    const unchanged = { qualityChanged: false, scaleChanged: false };
    if (interval <= 0 || (!this.mobile && interval > ADAPT_WINDOW_MS)) {
      this.resetWindow(now);
      return unchanged;
    }
    if (!this.windowStart) this.windowStart = now;
    this.windowFrames++;
    this.windowMs += interval;
    if (interval > SLOW_FRAME_MS) this.windowSlow++;
    if (now - this.windowStart < ADAPT_WINDOW_MS) return unchanged;

    const meanMs = this.windowMs / Math.max(1, this.windowFrames);
    const slow = this.windowSlow > this.windowFrames / 2 || meanMs > SLOW_FRAME_MS;
    const severe = meanMs > SEVERE_FRAME_MS;
    const roomy = !softwareGpu && this.windowSlow < this.windowFrames / 20 &&
      (gpuMs > 0 ? gpuMs < 7 : this.mobile && meanMs < 18);
    this.slowWindows = slow ? this.slowWindows + (severe ? 2 : 1) : 0;
    this.fastWindows = roomy ? this.fastWindows + 1 : 0;
    this.resetWindow(now);

    const prevQuality = this.quality;
    const prevScale = this.renderScale;
    if (this.slowWindows >= 2) {
      const tier = QUALITIES.indexOf(this.quality);
      if (!this.qualityFixed && tier > 0) {
        this.quality = QUALITIES[tier - 1];
      } else if (this.fixedScale === null && this.renderScale > SCALE_MIN) {
        this.renderScale = Math.max(
          SCALE_MIN,
          Math.round((this.renderScale - SCALE_STEP) * 10) / 10,
        );
      }
      if (
        this.mobile && gpuMs === 0 &&
        (this.quality !== prevQuality || this.renderScale !== prevScale)
      ) {
        this.untimedUpgradeWindows = Math.min(60, this.untimedUpgradeWindows * 2);
      }
      this.slowWindows = 0;
    } else if (this.fastWindows >= (gpuMs > 0 ? 3 : this.untimedUpgradeWindows)) {
      if (this.fixedScale === null && this.renderScale < 1) {
        this.renderScale = Math.min(1, Math.round((this.renderScale + SCALE_STEP) * 10) / 10);
      } else if (!this.qualityFixed && this.quality !== "high") {
        this.quality = QUALITIES[QUALITIES.indexOf(this.quality) + 1];
      }
      this.fastWindows = 0;
    }
    return {
      qualityChanged: this.quality !== prevQuality,
      scaleChanged: this.renderScale !== prevScale,
    };
  }
}

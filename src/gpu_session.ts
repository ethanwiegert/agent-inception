import { acquireGpu } from "./gpu.ts";
import { t } from "./i18n.ts";
import type { RenderTarget } from "./render/renderer.ts";

export interface FrameQueue {
  readonly full: boolean;
  track(): void;
}

export interface GpuSessionCallbacks {
  onBeforeRecover(): void;
  onRecovered(): void;
}

export function showFatal(message: string) {
  const landing = document.querySelector<HTMLElement>(".ai-landing");
  if (landing) landing.hidden = true;
  const el = document.getElementById("fatal")!;
  el.textContent = message;
  const retry = document.getElementById("fatal-retry") as HTMLButtonElement | null;
  if (retry) {
    retry.hidden = false;
    retry.onclick = () => location.reload();
  }
  document.getElementById("about")!.hidden = false;
}

export function fatal(message: string): never {
  showFatal(message);
  throw new Error(message);
}

function createFrameQueue(queue: GPUQueue): FrameQueue {
  let pending = 0;
  const finished = () => pending--;
  return {
    get full() {
      return pending >= 2;
    },
    track() {
      pending++;
      void queue.onSubmittedWorkDone().then(finished, finished);
    },
  };
}

export class GpuSession {
  device: GPUDevice;
  softwareGpu: boolean;
  readonly gpuErrors: string[] = [];
  readonly context: GPUCanvasContext | null;
  readonly format: GPUTextureFormat;
  recovering = false;
  liveFrames: FrameQueue | null;
  private recoveries = 0;
  private callbacks: GpuSessionCallbacks | null = null;

  private constructor(
    private canvas: HTMLCanvasElement,
    private devHost: boolean,
    private mobile: boolean,
    device: GPUDevice,
    softwareGpu: boolean,
    context: GPUCanvasContext | null,
    format: GPUTextureFormat,
  ) {
    this.device = device;
    this.softwareGpu = softwareGpu;
    this.context = context;
    this.format = format;
    this.liveFrames = mobile || softwareGpu ? createFrameQueue(device.queue) : null;
    this.watchDevice(device);
    this.configureCanvas();
  }

  static async create(
    canvas: HTMLCanvasElement,
    options: { devHost: boolean; headless: boolean; mobile: boolean },
  ): Promise<GpuSession> {
    const acquired = await acquireGpu({ devHost: options.devHost });
    if (!acquired.ok) fatal(acquired.message);
    const context = options.headless
      ? null
      : canvas.getContext("webgpu") as GPUCanvasContext | null;
    if (!options.headless && !context) fatal(t("gpu.noCanvasContext"));
    const format = navigator.gpu.getPreferredCanvasFormat();
    return new GpuSession(
      canvas,
      options.devHost,
      options.mobile,
      acquired.device,
      acquired.softwareGpu,
      context,
      format,
    );
  }

  setCallbacks(callbacks: GpuSessionCallbacks) {
    this.callbacks = callbacks;
  }

  frameTarget(): RenderTarget | null {
    if (!this.context || this.recovering) return null;
    try {
      return {
        view: this.context.getCurrentTexture().createView(),
        width: this.canvas.width,
        height: this.canvas.height,
        format: this.format,
      };
    } catch {
      return null;
    }
  }

  private configureCanvas() {
    if (!this.context) return;
    try {
      this.context.configure({ device: this.device, format: this.format, alphaMode: "opaque" });
    } catch (e) {
      fatal(t("gpu.configureFailed", { error: e instanceof Error ? e.message : String(e) }));
    }
  }

  private watchDevice(dev: GPUDevice) {
    dev.addEventListener("uncapturederror", (e) => {
      const message = (e as GPUUncapturedErrorEvent).error.message;
      this.gpuErrors.push(message);
      console.error(message);
    });
    dev.lost.then((info) => {
      if (dev !== this.device || info.reason === "destroyed") return;
      void this.recoverDevice(info.message);
    });
  }

  private async recoverDevice(reason: string) {
    if (this.recovering) return;
    this.recovering = true;
    this.recoveries++;
    this.callbacks?.onBeforeRecover();
    if (this.recoveries > 2) {
      showFatal(t("gpu.deviceLost", { reason: reason || t("gpu.deviceLostDefault") }));
      return;
    }
    const next = await acquireGpu({ devHost: this.devHost, preferFallback: this.recoveries > 1 });
    if (!next.ok) {
      showFatal(
        t("gpu.deviceLostRecoveryFailed", {
          reason: reason || t("gpu.deviceLostReset"),
          message: next.message,
        }),
      );
      return;
    }
    this.device = next.device;
    this.softwareGpu = next.softwareGpu;
    this.liveFrames = this.mobile || this.softwareGpu ? createFrameQueue(this.device.queue) : null;
    this.watchDevice(this.device);
    this.configureCanvas();
    this.callbacks?.onRecovered();
    this.recovering = false;
  }
}

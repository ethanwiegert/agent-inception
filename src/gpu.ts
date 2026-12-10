import { t } from "./i18n.ts";

export const OPTIONAL_FEATURES: readonly GPUFeatureName[] = [
  "timestamp-query",
  "indirect-first-instance",
];

export interface AcquiredGpu {
  ok: true;
  adapter: GPUAdapter;
  device: GPUDevice;
  softwareGpu: boolean;
}

export interface GpuFailure {
  ok: false;
  reason: "unsupported" | "no-adapter" | "no-device";
  message: string;
}

export type GpuResult = AcquiredGpu | GpuFailure;

type AdapterLike = GPUAdapter & { isFallbackAdapter?: boolean };
type AdapterInfoLike = GPUAdapterInfo & { isFallbackAdapter?: boolean };

const SOFTWARE_ADAPTER_RE =
  /swiftshader|llvmpipe|lavapipe|softpipe|warp|basic render|software|cpu/i;
const RETRY_DELAY_MS = 250;

export function isSoftwareAdapter(adapter: GPUAdapter, forcedFallback = false): boolean {
  if (forcedFallback) return true;
  if ((adapter as AdapterLike).isFallbackAdapter) return true;
  try {
    const info = adapter.info as AdapterInfoLike | undefined;
    if (!info) return false;
    if (info.isFallbackAdapter) return true;
    return SOFTWARE_ADAPTER_RE.test(
      `${info.vendor ?? ""} ${info.architecture ?? ""} ${info.device ?? ""} ${
        info.description ?? ""
      }`,
    );
  } catch {
    return false;
  }
}

export interface AcquireOptions {
  devHost?: boolean;
  preferFallback?: boolean;
  sleep?: (ms: number) => Promise<void>;
  gpu?: GPU | undefined;
}

interface AdapterCandidate {
  options?: GPURequestAdapterOptions;
  fallback: boolean;
}

const DEFAULT_CANDIDATES: readonly AdapterCandidate[] = [
  { options: { powerPreference: "high-performance" }, fallback: false },
  { options: undefined, fallback: false },
  { options: { powerPreference: "low-power" }, fallback: false },
  { options: { forceFallbackAdapter: true }, fallback: true },
];

const FALLBACK_FIRST_CANDIDATES: readonly AdapterCandidate[] = [
  { options: { forceFallbackAdapter: true }, fallback: true },
  { options: { powerPreference: "low-power" }, fallback: false },
  { options: undefined, fallback: false },
];

export function failureMessage(reason: GpuFailure["reason"], devHost: boolean): string {
  if (reason === "unsupported") return t("gpu.unsupported");
  const base = reason === "no-device" ? t("gpu.noDevice") : t("gpu.noAdapter");
  return devHost ? base + t("gpu.devHint") : base;
}

async function openDevice(adapter: GPUAdapter): Promise<GPUDevice | null> {
  const features = OPTIONAL_FEATURES.filter((f) => adapter.features?.has(f));
  if (features.length) {
    try {
      return await adapter.requestDevice({ requiredFeatures: features });
    } catch {
      void 0;
    }
  }
  try {
    return await adapter.requestDevice();
  } catch {
    return null;
  }
}

export async function acquireGpu(opts: AcquireOptions = {}): Promise<GpuResult> {
  const gpu = "gpu" in opts ? opts.gpu : navigator.gpu;
  const devHost = opts.devHost ?? false;
  if (!gpu) {
    return { ok: false, reason: "unsupported", message: failureMessage("unsupported", devHost) };
  }
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const candidates = opts.preferFallback ? FALLBACK_FIRST_CANDIDATES : DEFAULT_CANDIDATES;
  let sawAdapter = false;

  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await sleep(RETRY_DELAY_MS);
    for (const candidate of candidates) {
      let adapter: GPUAdapter | null = null;
      try {
        adapter = await gpu.requestAdapter(candidate.options);
      } catch {
        adapter = null;
      }
      if (!adapter) continue;
      sawAdapter = true;
      const device = await openDevice(adapter);
      if (device) {
        return {
          ok: true,
          adapter,
          device,
          softwareGpu: isSoftwareAdapter(adapter, candidate.fallback),
        };
      }
    }
  }

  const reason = sawAdapter ? "no-device" : "no-adapter";
  return { ok: false, reason, message: failureMessage(reason, devHost) };
}

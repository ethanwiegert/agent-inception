import { SECRET_RE } from "../relay/core.ts";
import { pref } from "./prefs.ts";
import type { Quality } from "./render/renderer.ts";
import { SLOTS } from "./sim/protocol.ts";
import { WEATHER_PRESET_CLOUDS, type WeatherPreset } from "./ui/dom.ts";

export interface AppConfig {
  params: URLSearchParams;
  mobile: boolean;
  devHost: boolean;
  headless: boolean;
  startSlot: number;
  seed: number | undefined;
  size: 256 | undefined;
  speed: number | undefined;
  timeOfDay: number | undefined;
  weatherPreset: WeatherPreset | null;
  sandbox: boolean | undefined;
  debugFlags: Set<string>;
  fixedGrass: number | null;
  fixedScale: number | null;
  fixedQuality: Quality | null;
  bridgeUrl: string | undefined;
  shareBase: string | null;
  paired: boolean;
  watchSecret: string | null;
  skipLanding: boolean;
}

export function httpsOrigin(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && u.pathname === "/" && !u.search && !u.hash ? u.origin : null;
  } catch {
    return null;
  }
}

export function parseWatchSecret(search: string, hash: string): string | null {
  const raw = new URLSearchParams(hash.replace(/^#/, "")).get("watch") ??
    new URLSearchParams(search).get("watch");
  return raw && SECRET_RE.test(raw) ? raw : null;
}

export function parseAppConfig(): AppConfig {
  const params = new URLSearchParams(location.search);
  const mobile = matchMedia("(pointer: coarse) and (hover: none)").matches;
  const devHost = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  const headless = params.has("headless");

  const slotParam = Number(params.get("slot")) - 1;
  const startSlot = Number.isInteger(slotParam) && slotParam >= 0 && slotParam < SLOTS
    ? slotParam
    : Math.max(0, Math.min(SLOTS - 1, Number(pref("slot") ?? 0) || 0));

  const rawWeather = params.get("weather");
  const weatherPreset = rawWeather && rawWeather in WEATHER_PRESET_CLOUDS
    ? rawWeather as WeatherPreset
    : null;

  const rawQuality = params.get("quality");
  const fixedQuality: Quality | null =
    rawQuality === "low" || rawQuality === "medium" || rawQuality === "high" ? rawQuality : null;

  const watchSecret = parseWatchSecret(location.search, location.hash);
  const bridgeUrl = devHost ? params.get("bridge") ?? undefined : undefined;
  const shareBase = devHost && !bridgeUrl ? httpsOrigin(params.get("share")) : null;
  const paired = !bridgeUrl &&
    (!devHost || params.get("relay") === "1" || !!shareBase || !!watchSecret);
  const skipLanding = headless || !!watchSecret ||
    ["play", "seed", "slot", "time", "speed", "weather", "sandbox", "quality", "debug"].some((k) =>
      params.has(k)
    );

  return {
    params,
    mobile,
    devHost,
    headless,
    startSlot,
    seed: params.has("seed") ? Number(params.get("seed")) : undefined,
    size: Number(params.get("size")) === 256 ? 256 : undefined,
    speed: params.has("speed") ? Number(params.get("speed")) : undefined,
    timeOfDay: params.has("time") ? Number(params.get("time")) : undefined,
    weatherPreset,
    sandbox: params.has("sandbox") ? params.get("sandbox") !== "0" : undefined,
    debugFlags: new Set((params.get("debug") ?? "").split(",").filter(Boolean)),
    fixedGrass: params.has("grass") ? Number(params.get("grass")) || 1 : null,
    fixedScale: params.has("scale")
      ? Math.min(1, Math.max(0.25, Number(params.get("scale")) || 1))
      : null,
    fixedQuality,
    bridgeUrl,
    shareBase,
    paired,
    watchSecret,
    skipLanding,
  };
}

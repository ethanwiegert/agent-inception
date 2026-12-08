import { smoothstep } from "./noise.ts";
import { hash2 } from "./rng.ts";
import { TICKS_PER_DAY } from "./time.ts";

export type WeatherPreset = "natural" | "clear" | "breezy" | "cloudy" | "rain" | "storm";

export interface WeatherState {
  clouds: number;
  rain: number;
  wetness: number;
  windAngle: number;
  windSpeed: number;
  mist: number;
}

export interface WeatherOverride {
  clouds: number;
  until: number;
}

const COMPASS_DIRECTIONS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;
const DAY_TRANSITION_SHARE = 0.08;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function drift(seed: number, tick: number, salt: number, scale: number): number {
  const x = tick / scale;
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return hash2(i, seed, salt) * (1 - u) + hash2(i + 1, seed, salt) * u;
}

function dailyCloudBand(seed: number, dayIndex: number): number {
  const roll = hash2(dayIndex, seed, 9137);
  if (roll < 0.28) return 0.05 + (roll / 0.28) * 0.1;
  if (roll < 0.56) return 0.18 + ((roll - 0.28) / 0.28) * 0.16;
  if (roll < 0.78) return 0.38 + ((roll - 0.56) / 0.22) * 0.2;
  if (roll < 0.92) return 0.64 + ((roll - 0.78) / 0.14) * 0.18;
  return 0.85 + ((roll - 0.92) / 0.08) * 0.13;
}

export function cloudsAt(
  seed: number,
  tick: number,
  dayOffset: number,
  spectatorClouds: number | null,
  weatherOverride: WeatherOverride | null,
): number {
  if (spectatorClouds !== null) return spectatorClouds;
  if (weatherOverride && tick < weatherOverride.until) return weatherOverride.clouds;
  const days = (tick + dayOffset) / TICKS_PER_DAY;
  const dayIndex = Math.floor(days);
  const frac = days - dayIndex;
  const today = dailyCloudBand(seed, dayIndex);
  if (frac >= DAY_TRANSITION_SHARE) return today;
  const previous = dailyCloudBand(seed, dayIndex - 1);
  const t = frac / DAY_TRANSITION_SHARE;
  const blend = t * t * (3 - 2 * t);
  return previous + (today - previous) * blend;
}

export function applyWeatherPreset(
  base: WeatherState,
  preset: WeatherPreset | null,
): WeatherState {
  switch (preset) {
    case "clear":
      return { ...base, rain: 0, wetness: Math.min(base.wetness, 0.15), windSpeed: 0.3, mist: 0 };
    case "breezy":
      return { ...base, rain: 0, windSpeed: Math.max(1.25, base.windSpeed), mist: base.mist * 0.4 };
    case "cloudy":
      return { ...base, rain: 0, windSpeed: Math.max(0.75, base.windSpeed) };
    case "rain":
      return {
        ...base,
        rain: Math.max(0.48, base.rain),
        wetness: Math.max(0.42, base.wetness),
      };
    case "storm":
      return {
        ...base,
        rain: Math.max(0.86, base.rain),
        wetness: Math.max(0.72, base.wetness),
        windSpeed: Math.max(1.55, base.windSpeed),
      };
    default:
      return base;
  }
}

export function weatherAt(
  seed: number,
  tick: number,
  clouds: number,
  cloudAt: (tick: number) => number,
): WeatherState {
  const hour = TICKS_PER_DAY / 24;
  const pulse = drift(seed, tick, 731, hour / 2);
  const cloudy = smoothstep(0.55, 0.82, clouds);
  const rain = cloudy * smoothstep(0.34, 0.76, pulse);
  let wet = 0;
  let norm = 0;
  for (let back = 0; back < 240; back += 10) {
    const sampleTick = tick - back;
    const sampleClouds = cloudAt(sampleTick);
    const sampleRain = smoothstep(0.55, 0.82, sampleClouds) *
      smoothstep(0.34, 0.76, drift(seed, sampleTick, 731, hour / 2));
    const weight = 1 - back / 260;
    wet += sampleRain * weight;
    norm += weight;
  }
  const wetness = clamp01((wet / norm) * 2.2 + rain * 0.15);
  const angleNoise = drift(seed, tick, 811, hour * 8);
  const gust = drift(seed, tick + 19, 887, hour / 6);
  const breeze = drift(seed, tick, 843, hour * 3);
  const windSpeed = 0.25 + breeze * 1.0 + gust * 0.55 + rain * 0.25;
  const dayFrac = (((tick % TICKS_PER_DAY) + TICKS_PER_DAY) % TICKS_PER_DAY) / TICKS_PER_DAY;
  const dawn = Math.max(0, 1 - Math.abs(dayFrac - 0.25) / 0.09);
  const mist = clamp01(dawn * 0.45 + wetness * 0.34 * (1 - rain) + clouds * 0.08);
  return {
    clouds,
    rain,
    wetness,
    windAngle: angleNoise * Math.PI * 2,
    windSpeed,
    mist,
  };
}

export function describeWeather(weather: WeatherState): string {
  const fromIndex = Math.round(((weather.windAngle + Math.PI) / (Math.PI * 2)) * 8) % 8;
  const precipitation = weather.rain > 0.65
    ? "heavy rain"
    : weather.rain > 0.2
    ? "light rain"
    : weather.clouds > 0.7
    ? "overcast"
    : weather.clouds > 0.35
    ? "partly cloudy"
    : "clear";
  const air = weather.windSpeed > 1.25 ? "wind" : weather.windSpeed > 0.7 ? "breeze" : "calm air";
  return `${precipitation}, ${air} from ${COMPASS_DIRECTIONS[fromIndex]}`;
}

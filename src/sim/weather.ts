import { hash2 } from "./rng.ts";
import { TICKS_PER_DAY } from "./time.ts";

/** The island's deterministic instantaneous weather. */
export interface WeatherState {
  clouds: number;
  rain: number;
  wetness: number;
  windAngle: number;
  windSpeed: number;
  mist: number;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const drift = (seed: number, tick: number, salt: number, scale: number) => {
  const x = tick / scale;
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return hash2(i, seed, salt) * (1 - u) + hash2(i + 1, seed, salt) * u;
};

/**
 * Weather derived entirely from seed and tick. Rain pulses inside cloudy spells, wind is slow
 * directional noise with faster gusts, and wetness is a trailing integral of recent rain, so the
 * same state is recovered exactly after a save/load without another schema field.
 */
export function weatherAt(
  seed: number,
  tick: number,
  clouds: number,
  cloudAt: (tick: number) => number,
): WeatherState {
  const hour = TICKS_PER_DAY / 24;
  const pulse = drift(seed, tick, 731, hour / 2);
  const cloudy = smooth(0.55, 0.82, clouds);
  const rain = cloudy * smooth(0.34, 0.76, pulse);
  let wet = 0;
  let norm = 0;
  // A cheap deterministic trailing integral: samples over roughly two game hours, recent rain
  // weighing most. It is intentionally independent of when the world was last saved.
  for (let back = 0; back < 240; back += 10) {
    const t = tick - back;
    const c = cloudAt(t);
    const cp = smooth(0.55, 0.82, c) * smooth(0.34, 0.76, drift(seed, t, 731, hour / 2));
    const w = 1 - back / 260;
    wet += cp * w;
    norm += w;
  }
  const wetness = clamp01((wet / norm) * 2.2 + rain * 0.15);
  const angleNoise = drift(seed, tick, 811, hour * 8);
  const gust = drift(seed, tick + 19, 887, hour / 6);
  const breeze = drift(seed, tick, 843, hour * 3);
  const windSpeed = 0.25 + breeze * 1.0 + gust * 0.55 + rain * 0.25;
  const dayFrac = ((tick % TICKS_PER_DAY) + TICKS_PER_DAY) % TICKS_PER_DAY / TICKS_PER_DAY;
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

/** A compact phrase for look: precipitation first, then wind direction. */
export function describeWeather(w: WeatherState): string {
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  // windAngle is the direction the wind blows toward; report where it comes from.
  const from = Math.round(((w.windAngle + Math.PI) / (Math.PI * 2)) * 8) % 8;
  const precip = w.rain > 0.65
    ? "heavy rain"
    : w.rain > 0.2
    ? "light rain"
    : w.clouds > 0.7
    ? "overcast"
    : w.clouds > 0.35
    ? "partly cloudy"
    : "clear";
  const air = w.windSpeed > 1.25 ? "wind" : w.windSpeed > 0.7 ? "breeze" : "calm air";
  return `${precip}, ${air} from ${dirs[from]}`;
}

import { F } from "./frame.ts";
import { mix, mixRgb, type Rgb, smoothstep } from "./gpu_util.ts";

export interface Look {
  name: string;
  grassBase: Rgb;
  grassTip: Rgb;
  bladeHeight: number;
  bladeWidth: number;
  bladesPerBlock: number;
  flowerChance: number;
  aoStrength: number;
  edgeDarken: number;
  saturation: number;
  contrast: number;
  warmth: number;
  vignette: number;
  splitTone?: number;
  painterly?: number;
  fogDensity: number;
  wind: number;
  bloom: number;
}

export const LOOKS: Record<string, Look> = {
  miniature: {
    name: "Miniature",
    grassBase: [0.046, 0.126, 0.053],
    grassTip: [0.177, 0.31, 0.098],
    bladeHeight: 0.32,
    bladeWidth: 0.063,
    bladesPerBlock: 56,
    flowerChance: 0.014,
    aoStrength: 0.92,
    edgeDarken: 0.11,
    saturation: 1.04,
    contrast: 1.05,
    warmth: 0.52,
    vignette: 0.26,
    splitTone: 0.36,
    painterly: 1,
    fogDensity: 0.0024,
    wind: 0.72,
    bloom: 0.25,
  },
  natural: {
    name: "Natural",
    grassBase: [0.058, 0.15, 0.032],
    grassTip: [0.18, 0.36, 0.08],
    bladeHeight: 0.62,
    bladeWidth: 0.05,
    bladesPerBlock: 64,
    flowerChance: 0.004,
    aoStrength: 0.9,
    edgeDarken: 0,
    saturation: 1.0,
    contrast: 1.06,
    warmth: 0.15,
    vignette: 0.16,
    fogDensity: 0.0016,
    wind: 0.9,
    bloom: 0.1,
  },
  lush: {
    name: "Lush meadow",
    grassBase: [0.02, 0.07, 0.012],
    grassTip: [0.16, 0.36, 0.05],
    bladeHeight: 0.85,
    bladeWidth: 0.13,
    bladesPerBlock: 28,
    flowerChance: 0.01,
    aoStrength: 0.85,
    edgeDarken: 0,
    saturation: 1.12,
    contrast: 1.08,
    warmth: 0.4,
    vignette: 0.22,
    fogDensity: 0.006,
    wind: 1,
    bloom: 0.14,
  },
  crisp: {
    name: "Crisp blocks",
    grassBase: [0.04, 0.12, 0.025],
    grassTip: [0.12, 0.28, 0.05],
    bladeHeight: 0.6,
    bladeWidth: 0.05,
    bladesPerBlock: 64,
    flowerChance: 0,
    aoStrength: 1,
    edgeDarken: 0,
    saturation: 1.0,
    contrast: 1.12,
    warmth: 0,
    vignette: 0.08,
    fogDensity: 0.004,
    wind: 0.6,
    bloom: 0.06,
  },
  storybook: {
    splitTone: 0.4,
    name: "Storybook",
    grassBase: [0.06, 0.15, 0.035],
    grassTip: [0.3, 0.48, 0.12],
    bladeHeight: 0.6,
    bladeWidth: 0.16,
    bladesPerBlock: 20,
    flowerChance: 0.05,
    aoStrength: 0.6,
    edgeDarken: 0.12,
    saturation: 0.95,
    contrast: 0.96,
    warmth: 1,
    vignette: 0.38,
    fogDensity: 0.01,
    wind: 1.3,
    bloom: 0.18,
  },
};

const SKY = {
  nightZenith: [0.008, 0.016, 0.045] as Rgb,
  nightHorizon: [0.025, 0.04, 0.085] as Rgb,
  velvetNightZenith: [0.015, 0.017, 0.078] as Rgb,
  velvetNightHorizon: [0.042, 0.04, 0.132] as Rgb,
  duskZenith: [0.12, 0.13, 0.34] as Rgb,
  duskHorizon: [0.96, 0.44, 0.18] as Rgb,
  dayZenith: [0.08, 0.22, 0.6] as Rgb,
  dayHorizon: [0.36, 0.53, 0.8] as Rgb,
  sanctuaryHorizon: [0.46, 0.58, 0.72] as Rgb,
};

const MOON_CYCLE_DAYS = 8;
const INITIAL_MOON_PHASE_OFFSET = 0.4;

function celestialArc(angle: number): [number, number, number] {
  const x = Math.cos(angle) * 0.8;
  const y = Math.sin(angle);
  const z = 0.45;
  const len = Math.hypot(x, y, z);
  return [x / len, y / len, z / len];
}

function desaturateOvercast(color: Rgb, overcast: number): [number, number, number] {
  const luma = (color[0] + color[1] + color[2]) / 3;
  return mixRgb(color, [luma, luma, luma * 1.05], overcast * 0.5);
}

export interface Weather {
  clouds: number;
  rain?: number;
  wetness?: number;
  windAngle?: number;
  windSpeed?: number;
  mist?: number;
}

export function applyLook(
  out: Float32Array,
  look: Look,
  timeOfDay: number,
  day = 1,
  weather: Weather = { clouds: 0.35 },
) {
  const painterly = look.painterly ?? 0;
  const sunAngle = (timeOfDay - 0.25) * Math.PI * 2;
  const sun = celestialArc(sunAngle);
  const elevation = sun[1];
  const moonPhase = (((day - 1 + timeOfDay) / MOON_CYCLE_DAYS + INITIAL_MOON_PHASE_OFFSET) % 1) *
    Math.PI * 2;
  const moon = celestialArc(sunAngle - moonPhase);
  const illuminated = (1 - Math.cos(moonPhase)) / 2;

  const dayFactor = smoothstep(-0.1, 0.25, elevation);
  const nightFactor = 1 - smoothstep(-0.14, 0.0, elevation);
  const twilight = Math.max(0, 1 - Math.abs(elevation) / 0.3);
  const overcast = weather.clouds;

  const sunDominates = elevation > 0 || moon[1] <= 0;
  const keyDir: Rgb = sunDominates ? (elevation > 0 ? sun : [0, 1, 0]) : moon;
  const noonSun = mixRgb([1.0, 0.94, 0.83], [1.0, 0.91, 0.74], painterly);
  const sunColor = mixRgb([1.0, 0.48, 0.22], noonSun, smoothstep(0.0, 0.45, elevation));
  const keyColor = sunDominates ? sunColor : mixRgb([0.3, 0.42, 1.0], [0.38, 0.44, 1.0], painterly);
  const keyIntensity = sunDominates
    ? 2.3 * smoothstep(0.0, 0.12, elevation) * mix(1, 0.55, overcast)
    : (0.2 + 0.58 * illuminated) * smoothstep(0.0, 0.12, moon[1]);

  const nightZenith = mixRgb(SKY.nightZenith, SKY.velvetNightZenith, painterly);
  const nightHorizon = mixRgb(SKY.nightHorizon, SKY.velvetNightHorizon, painterly);
  const dayHorizon = mixRgb(SKY.dayHorizon, SKY.sanctuaryHorizon, painterly * 0.45);
  let zenith = mixRgb(nightZenith, SKY.dayZenith, dayFactor);
  let horizon = mixRgb(nightHorizon, dayHorizon, dayFactor);
  const nightExposure = mix(mix(1.7, 3.2, illuminated), mix(1.25, 1.85, illuminated), painterly);
  const exposure = mix(nightExposure, 1.0, dayFactor);
  const horizonKeep = (1 - twilight * 0.3) * (1 - twilight * 0.75);
  const duskBoost = (twilight * 0.75) / exposure;
  zenith = desaturateOvercast(mixRgb(zenith, SKY.duskZenith, twilight * 0.6), overcast);
  horizon = desaturateOvercast(
    [
      horizon[0] * horizonKeep + SKY.duskHorizon[0] * duskBoost,
      horizon[1] * horizonKeep + SKY.duskHorizon[1] * duskBoost,
      horizon[2] * horizonKeep + SKY.duskHorizon[2] * duskBoost,
    ],
    overcast,
  );

  out.set(keyDir, F.sunDir);
  out[F.sunDir + 3] = keyIntensity;
  out.set(keyColor, F.sunColor);
  out[F.sunColor + 3] = mix(1.0, 1.15, dayFactor) * mix(1, 1.3, overcast) *
    mix(1.0, mix(0.42, 0.72, illuminated), nightFactor);
  out.set(zenith, F.skyZenith);
  out[F.skyZenith + 3] = exposure;
  out.set(horizon, F.skyHorizon);
  out[F.skyHorizon + 3] = look.fogDensity;
  out.set(
    mixRgb(
      mixRgb([0.01, 0.012, 0.02], [0.022, 0.02, 0.052], painterly),
      mixRgb([0.38, 0.32, 0.18], [0.46, 0.37, 0.21], painterly),
      dayFactor,
    ),
    F.groundAmbient,
  );
  out[F.groundAmbient + 3] = look.aoStrength;
  out.set(look.grassBase, F.grassBase);
  out[F.grassBase + 3] = 0.28 * smoothstep(0.25, 0.9, twilight) * (1 - 0.5 * nightFactor) +
    0.1 * overcast * overcast + (weather.mist ?? 0) * 0.38;
  out.set(look.grassTip, F.grassTip);
  out[F.grassTip + 3] = look.flowerChance;
  out[F.grass] = look.bladeHeight;
  out[F.grass + 1] = look.bladeWidth;
  out[F.grass + 2] = look.bladesPerBlock;
  const windAngle = weather.windAngle ?? Math.atan2(0.6, 0.8);
  out[F.wind] = Math.cos(windAngle);
  out[F.wind + 1] = Math.sin(windAngle);
  out[F.wind + 2] = look.wind * (weather.windSpeed ?? mix(1, 1.6, overcast));
  out[F.grade] = look.saturation * mix(1, mix(0.45, 0.72, painterly), nightFactor);
  out[F.grade + 1] = look.contrast;
  out[F.grade + 2] = look.warmth;
  out[F.grade + 3] = look.vignette;
  out[F.extra] = (1 - smoothstep(-0.2, 0.0, elevation)) * (1 - overcast);
  out[F.extra + 1] = 1 - nightFactor;
  out.set(sun, F.sunPos);
  out[F.sunPos + 3] = smoothstep(-0.08, 0.05, elevation) * mix(1, 0.3, overcast);
  out.set(moon, F.moonDir);
  out[F.moonDir + 3] = illuminated * smoothstep(-0.05, 0.05, moon[1]) * (1 - overcast * 0.8);
  out[F.weather] = overcast;
  out[F.weather + 1] = 1;
  out[F.lookParams] = look.splitTone ?? 0;
  out[F.lookParams + 1] = painterly;
  out[F.lookParams + 2] = twilight * painterly;
  out[F.lookParams + 3] = look.edgeDarken;
  out[F.weather + 3] = look.bloom;
}

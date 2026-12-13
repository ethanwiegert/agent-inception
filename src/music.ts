/**
 * Day/night soundtrack crossfade curve.
 *
 * `timeOfDay` is a fraction of a 24-hour day in `[0, 1)`:
 *   0.00 = midnight, 0.25 = 6:00 AM sunrise, 0.50 = noon, 0.75 = 6:00 PM sunset.
 *
 * Transitions span ~2.4 game hours (~60 real seconds at 1x speed) centered on sunrise and sunset,
 * using an equal-power sin/cos law so perceived loudness stays level across the crossfade.
 */
export const DAWN_START = 0.2;
export const DAWN_END = 0.3;
export const DUSK_START = 0.7;
export const DUSK_END = 0.8;

export interface MusicMix {
  day: number;
  night: number;
}

function smoothstep(x: number): number {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}

/**
 * Returns the daytime blend weight in `[0, 1]` for a given `timeOfDay`:
 *   1 = full daytime (`sunlit`), 0 = full nighttime (`moonlit`).
 */
export function dayMusicBlend(timeOfDay: number): number {
  if (!Number.isFinite(timeOfDay)) return 1;
  const t = ((timeOfDay % 1) + 1) % 1;
  if (t >= DAWN_END && t <= DUSK_START) return 1;
  if (t <= DAWN_START || t >= DUSK_END) return 0;
  if (t < DAWN_END) return smoothstep((t - DAWN_START) / (DAWN_END - DAWN_START));
  return 1 - smoothstep((t - DUSK_START) / (DUSK_END - DUSK_START));
}

/**
 * Equal-power crossfade gains `{ day, night }` satisfying `day^2 + night^2 = 1`.
 */
export function dayNightMix(timeOfDay: number): MusicMix {
  const blend = dayMusicBlend(timeOfDay);
  const angle = blend * Math.PI * 0.5;
  return {
    day: Math.sin(angle),
    night: Math.cos(angle),
  };
}

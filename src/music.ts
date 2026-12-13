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

export const LOOP_XFADE_S = 5.0;

export interface LoopCrossfade {
  /** Whether the track is inside its end-of-loop crossfade window. */
  active: boolean;
  /** True once the outgoing deck has reached the end of the crossfade. */
  done: boolean;
  /** Equal-power gain for the outgoing deck `[0, 1]`. */
  out: number;
  /** Equal-power gain for the incoming deck `[0, 1]`. */
  inc: number;
}

/**
 * Equal-power crossfade curve for seamless looping over the final `fadeSec` seconds of a track.
 * Outside the window returns `{ active: false, done: false, out: 1, inc: 0 }`.
 */
export function loopCrossfadeGains(
  currentTime: number,
  duration: number,
  fadeSec = LOOP_XFADE_S,
): LoopCrossfade {
  if (
    !Number.isFinite(currentTime) || !Number.isFinite(duration) ||
    duration <= fadeSec * 2 || fadeSec <= 0
  ) {
    return { active: false, done: false, out: 1, inc: 0 };
  }
  const remaining = duration - currentTime;
  if (remaining > fadeSec) return { active: false, done: false, out: 1, inc: 0 };
  if (remaining <= 0.05) return { active: true, done: true, out: 0, inc: 1 };
  const p = smoothstep(1 - remaining / fadeSec);
  const angle = p * Math.PI * 0.5;
  return {
    active: true,
    done: false,
    out: Math.cos(angle),
    inc: Math.sin(angle),
  };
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

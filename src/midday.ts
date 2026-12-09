export const NOON = 0.5;
export const MIDDAY_GRACE = 1.5 / 24;
export const SCRUB_MS = 2_000;
export const DECODE_HOLD_MS = 8_000;

export interface MiddaySample {
  world: string;
  day: number;
  time: number;
}

export interface MiddayState {
  world: string;
  prevDay: number;
  prevTime: number;
  havePrev: boolean;
  playedDay: number;
  holdDay: number;
  holdUntil: number;
}

export function freshMidday(): MiddayState {
  return {
    world: "",
    prevDay: 0,
    prevTime: 0,
    havePrev: false,
    playedDay: 0,
    holdDay: 0,
    holdUntil: 0,
  };
}

function resetMidday(state: MiddayState, world: string) {
  state.world = world;
  state.prevDay = 0;
  state.prevTime = 0;
  state.havePrev = false;
  state.playedDay = 0;
  state.holdDay = 0;
  state.holdUntil = 0;
}

function crossedNoon(prevDay: number, prevTime: number, day: number, time: number): boolean {
  if (day < prevDay) return false;
  if (day === prevDay) return prevTime < NOON && time >= NOON;
  if (prevTime < NOON) return true;
  if (day > prevDay + 1) return true;
  return time >= NOON;
}

export function advanceMidday(
  state: MiddayState,
  sample: MiddaySample,
  now: number,
  wallGapMs: number,
  playing: boolean,
  audible: boolean,
  ready: boolean,
): boolean {
  if (!Number.isFinite(sample.day) || !Number.isFinite(sample.time)) return false;
  if (sample.world !== state.world || (state.havePrev && sample.day < state.prevDay)) {
    resetMidday(state, sample.world);
  }

  const prevDay = state.prevDay;
  const prevTime = state.prevTime;
  const havePrev = state.havePrev;
  state.prevDay = sample.day;
  state.prevTime = sample.time;
  state.havePrev = true;
  state.world = sample.world;

  const crossed = havePrev && crossedNoon(prevDay, prevTime, sample.day, sample.time);
  const inGrace = sample.time >= NOON && sample.time < NOON + MIDDAY_GRACE;
  const latestNoonDay = sample.time >= NOON ? sample.day : sample.day - 1;
  const scrubbedPastNoon = crossed && wallGapMs <= SCRUB_MS && sample.time >= NOON;
  const unspent = sample.day > state.playedDay;
  const wantsStart = unspent && (inGrace || scrubbedPastNoon);
  const heldForDecode = state.holdDay === sample.day && unspent && now <= state.holdUntil;

  if (playing) {
    if (latestNoonDay > state.playedDay) state.playedDay = latestNoonDay;
    state.holdDay = 0;
    state.holdUntil = 0;
    return false;
  }

  if (audible && ready && (wantsStart || heldForDecode)) {
    state.playedDay = sample.day;
    state.holdDay = 0;
    state.holdUntil = 0;
    return true;
  }

  if (wantsStart && audible && !ready) {
    if (state.holdDay !== sample.day) {
      state.holdDay = sample.day;
      state.holdUntil = now + DECODE_HOLD_MS;
    }
    return false;
  }

  if (state.holdDay === sample.day && now <= state.holdUntil && audible) return false;
  if (unspent && inGrace) return false;

  if (latestNoonDay > state.playedDay) state.playedDay = latestNoonDay;
  state.holdDay = 0;
  state.holdUntil = 0;
  return false;
}

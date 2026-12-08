export const TICK_HZ = 20;
export const TICKS_PER_DAY = TICK_HZ * 600;
export const gameHours = (hours: number) => Math.round((hours / 24) * TICKS_PER_DAY);

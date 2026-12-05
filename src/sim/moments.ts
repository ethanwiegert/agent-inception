import { plainText } from "./rules.ts";

/** A compact story beat in the island's deterministic timeline. */
export type MomentKind =
  | "first_join"
  | "village_level"
  | "big_build"
  | "first_harvest"
  | "boat_launch"
  | "proposal_passed"
  | "wish_done"
  | "weather_event";

export interface WorldMoment {
  id: number;
  tick: number;
  day: number;
  kind: MomentKind;
  x: number;
  y: number;
  z: number;
  agents: number[];
  label: string;
}

export const MAX_MOMENTS = 120;

/** Append a moment to a bounded ring buffer (array-shaped for structured-clone saves). */
export function addMoment(
  list: WorldMoment[],
  moment: Omit<WorldMoment, "id" | "label"> & { label: string },
) {
  const id = (list[list.length - 1]?.id ?? 0) + 1;
  list.push({ ...moment, id, label: plainText(moment.label).slice(0, 100) });
  if (list.length > MAX_MOMENTS) list.splice(0, list.length - MAX_MOMENTS);
  return list[list.length - 1];
}

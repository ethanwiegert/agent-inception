import type { Kind, Vec3 } from "./catalog_types.ts";
import { hash2 } from "./rng.ts";

export interface NatureDraft {
  kind: Kind;
  name: string;
  description: string;
  content: unknown;
}

export const DEG = Math.PI / 180;

export const round3 = (n: number) => Math.round(n * 1000) / 1000;
export const v3 = (x: number, y: number, z: number): Vec3 => [round3(x), round3(y), round3(z)];

export const part = (
  shape: string,
  material: string,
  at: Vec3,
  size: Vec3,
  turn = 0,
  tilt = 0,
  role?: string,
) => ({
  part: shape,
  material,
  at: v3(...at),
  size: v3(...size),
  turn: round3(turn),
  tilt: round3(tilt),
  ...(role ? { role } : {}),
});

export const lean = (base: Vec3, height: number, turn: number, tilt: number): Vec3 => {
  const offset = (Math.sin(tilt * DEG) * height) / 2;
  return [
    base[0] + offset * Math.sin(turn * DEG),
    base[1] + (Math.cos(tilt * DEG) * height) / 2,
    base[2] + offset * Math.cos(turn * DEG),
  ];
};

export const scatter = (seed: number) => {
  let index = 0;
  return (lo: number, hi: number) => lo + hash2(seed, index++, 977) * (hi - lo);
};

export const joint = (
  kind: string,
  material: string,
  at: Vec3,
  size: Vec3,
  joins: [string, string],
  extra: Record<string, unknown> = {},
  turn = 0,
  tilt = 0,
) => ({ ...part(kind, material, at, size, turn, tilt), joins, ...extra });

export const piece = (spec: ReturnType<typeof part>, name: string) => ({ ...spec, piece: name });
export const wired = (spec: ReturnType<typeof part>, channel: string) => ({ ...spec, channel });

export const limb = (material: string, x: number, y: number, z: number, size: Vec3, role: string) =>
  part("box", material, [x, y, z], size, 0, 0, role);

export function quadrupedLegs(
  material: string,
  dx: number,
  dz: number,
  top: number,
  length: number,
  width: number,
) {
  const parts = [];
  const joints: Record<string, Vec3> = {};
  for (const [side, x] of [["left", -dx], ["right", dx]] as const) {
    for (const [end, z] of [["front", dz], ["back", -dz]] as const) {
      const role = `${end} ${side} leg`;
      parts.push(
        part(
          "cylinder",
          material,
          [0.5 + x, top - length / 2, 0.5 + z],
          [width, length, width],
          0,
          0,
          role,
        ),
      );
      joints[role] = v3(0.5 + x, top, 0.5 + z);
    }
  }
  return { parts, joints };
}

export class NatureBuilder {
  readonly entries: NatureDraft[] = [];

  add(kind: Kind, name: string, description: string, content: unknown) {
    this.entries.push({ kind, name, description, content });
  }

  material(
    name: string,
    form: "block" | "item" | "liquid",
    color: string,
    pattern: string,
    density: number,
    hardness: number,
    burns: boolean,
    description: string,
    glows = 0,
  ) {
    this.add("material", name, description, {
      form,
      color,
      pattern,
      density,
      hardness,
      burns,
      ...(glows ? { glows } : {}),
    });
  }

  rel(from: string, type: string, to: string, count = 1, hours?: number) {
    this.add("relation", "", "", { type, from, to, count, ...(hours ? { hours } : {}) });
  }
}

import { identity, mat4, rotateX, rotateY, scale, translate } from "../math.ts";
import {
  type CatalogLookup,
  type DesignContent,
  type DesignPart,
  deviceKind,
  type MaterialContent,
  type Role,
  shapeOf,
  type Vec3,
} from "../sim/catalog_types.ts";
import { hash2 } from "../sim/rng.ts";
import { clamp01, hexToLinearRgb } from "./gpu_util.ts";
import type { MeshBuilder, Rgb, Style } from "./meshes.ts";

export const ANCHOR: Vec3 = [0.5, 0, 0.5];
const DEG_TO_RAD = Math.PI / 180;

export function materialRgb(hex: string): Rgb {
  return hexToLinearRgb(hex);
}

export interface MeshOptions {
  role?: Role | null;
  only?: (part: DesignPart, index: number) => boolean;
  origin?: Vec3;
  sway?: boolean;
  colors?: Map<string, Rgb>;
  low?: boolean;
}

const partTransform = mat4();

const GRAIN_BY_PATTERN: Record<
  string,
  { grain: number; scale: readonly [number, number, number] }
> = {
  leaves: { grain: 0.3, scale: [9, 9, 9] },
  log: { grain: 0.34, scale: [6, 0.7, 6] },
  fleece: { grain: 0.3, scale: [12, 12, 12] },
  stone: { grain: 0.24, scale: [10, 10, 10] },
  cobble: { grain: 0.24, scale: [9, 9, 9] },
  dirt: { grain: 0.18, scale: [8, 8, 8] },
  farmland: { grain: 0.18, scale: [8, 8, 8] },
  planks: { grain: 0.16, scale: [5, 1.2, 5] },
  bricks: { grain: 0.14, scale: [8, 8, 8] },
  thatch: { grain: 0.2, scale: [7, 2, 7] },
  tiles: { grain: 0.14, scale: [8, 8, 8] },
  sand: { grain: 0.12, scale: [9, 9, 9] },
  grass: { grain: 0.14, scale: [8, 8, 8] },
  plain: { grain: 0.07, scale: [10, 10, 10] },
};

const ROUGHNESS_BY_PATTERN: Record<string, number> = {
  leaves: 0.95,
  fleece: 0.95,
  log: 0.9,
  stone: 0.82,
  cobble: 0.88,
  dirt: 0.95,
  farmland: 0.95,
  planks: 0.8,
  bricks: 0.85,
  thatch: 0.95,
  tiles: 0.45,
  sand: 0.9,
  grass: 0.9,
};

export function meshDesign(
  builder: MeshBuilder,
  catalog: CatalogLookup,
  design: DesignContent,
  options: MeshOptions = {},
): number {
  const origin = options.origin ?? ANCHOR;
  let topHeight = 0.01;
  for (const part of design.parts) {
    topHeight = Math.max(topHeight, part.at[1] + part.size[1] / 2);
  }
  let drawn = 0;
  for (let i = 0; i < design.parts.length; i++) {
    const part = design.parts[i];
    if (
      options.only ? !options.only(part, i) : options.role !== null && part.role !== options.role
    ) {
      continue;
    }
    if (deviceKind(part.part) === "flame") continue;
    const material = catalog.byName(part.material)?.content as MaterialContent | undefined;
    if (!material) continue;
    meshPart(
      builder,
      part,
      i,
      material,
      options.colors?.get(part.material),
      origin,
      options.sway === false ? 0 : topHeight,
      options.low === true,
    );
    drawn++;
  }
  return drawn;
}

export function jointOf(design: DesignContent, role: Role): Vec3 {
  const explicit = design.joints?.[role];
  if (explicit) return explicit;
  let count = 0;
  let sumX = 0;
  let sumZ = 0;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const part of design.parts) {
    if (part.role !== role) continue;
    count++;
    sumX += part.at[0];
    sumZ += part.at[2];
    minY = Math.min(minY, part.at[1] - part.size[1] / 2);
    maxY = Math.max(maxY, part.at[1] + part.size[1] / 2);
  }
  if (!count) return ANCHOR;
  return [sumX / count, role === "head" ? minY : maxY, sumZ / count];
}

function sphereDetailForSize(maxAxis: number): number {
  if (maxAxis < 0.08) return 0;
  if (maxAxis < 0.2) return 1;
  if (maxAxis < 0.7) return 2;
  return 3;
}

function cylinderSegmentsForDiameter(diameter: number, low: boolean): number {
  const base = diameter < 0.05
    ? 4
    : diameter < 0.15
    ? 8
    : diameter < 0.4
    ? 12
    : diameter < 0.8
    ? 16
    : 20;
  return low ? Math.max(4, Math.ceil(base / 2)) : base;
}

function meshPart(
  builder: MeshBuilder,
  part: DesignPart,
  index: number,
  material: MaterialContent,
  colorOverride: Rgb | undefined,
  origin: Vec3,
  swayTopHeight: number,
  low: boolean,
) {
  const [sx, sy, sz] = part.size;
  const isLeaves = material.pattern === "leaves";
  const isLumpy = isLeaves || material.pattern === "fleece";
  const isRocky = material.pattern === "stone" || material.pattern === "cobble";
  const clumpTone = isLeaves ? 0.84 + hash2(index, 7, 31) * 0.32 : 1;
  const base = colorOverride ?? materialRgb(material.color);
  const bend = swayTopHeight ? clamp01(1 - material.hardness / 4) : 0;
  const swayLow = swayTopHeight ? Math.max(0, (part.at[1] - sy / 2) / swayTopHeight) : 0;
  const swayHigh = swayTopHeight ? Math.min(1, (part.at[1] + sy / 2) / swayTopHeight) : 1;
  const heightMid = (swayLow + swayHigh) * 0.5;
  const leafTintR = isLeaves ? 0.78 + heightMid * 0.46 : 1;
  const leafTintG = isLeaves ? 0.88 + heightMid * 0.3 : 1;
  const leafTintB = isLeaves ? 0.98 - heightMid * 0.14 : 1;
  const grain = GRAIN_BY_PATTERN[material.pattern] ?? GRAIN_BY_PATTERN.plain;
  const style: Style = {
    color: [
      base[0] * clumpTone * leafTintR,
      base[1] * clumpTone * leafTintG,
      base[2] * clumpTone * leafTintB,
    ],
    sway: [swayLow * bend, swayHigh * bend],
    ao: isLumpy ? 0.5 : isRocky ? 0.3 : 0.25,
    jitter: isLeaves
      ? 0.1
      : material.pattern === "log"
      ? 0.08
      : isLumpy
      ? 0.06
      : isRocky
      ? 0.08
      : 0,
    pattern: material.pattern,
    grain: grain.grain,
    grainScale: grain.scale,
    rough: ROUGHNESS_BY_PATTERN[material.pattern] ??
      Math.max(0.15, 0.85 - material.hardness * 0.09),
    glow: deviceKind(part.part) === "lamp"
      ? -Math.max(0.8, material.glows ?? 0)
      : material.glows ?? 0,
  };

  identity(partTransform);
  translate(
    partTransform,
    part.at[0] - origin[0],
    part.at[1] - origin[1],
    part.at[2] - origin[2],
  );
  rotateY(partTransform, part.turn * DEG_TO_RAD);
  rotateX(partTransform, part.tilt * DEG_TO_RAD);

  const shape = shapeOf(part.part);
  switch (shape) {
    case "box": {
      const bevelMax = isLeaves ? 0.24 : isRocky ? 0.14 : 0.16;
      const bevelFraction = isLeaves ? 0.42 : 0.4;
      const bevel = low ? 0 : Math.min(bevelMax, bevelFraction * Math.min(sx, sy, sz));
      builder.box(partTransform, part.size, style, bevel);
      break;
    }
    case "sphere": {
      const detail = sphereDetailForSize(Math.max(sx, sy, sz));
      builder.sphere(partTransform, [sx / 2, sy / 2, sz / 2], style, {
        detail: low ? Math.max(0, detail - 2) : detail,
        noise: isLeaves ? 0.24 : material.pattern === "fleece" ? 0.15 : isRocky ? 0.28 : 0,
        seed: index * 13 + 5,
        flat: isRocky,
      });
      break;
    }
    case "cylinder":
    case "cone": {
      translate(partTransform, 0, -sy / 2, 0);
      scale(partTransform, sx, sy, sz);
      const minHorizontal = Math.min(sx, sz);
      const options = {
        segments: cylinderSegmentsForDiameter(minHorizontal, low),
        caps: minHorizontal >= 0.06,
      };
      if (shape === "cone") builder.cone(partTransform, 0.5, 1, style, options);
      else builder.cylinder(partTransform, 0.5, 0.5, 1, style, options);
      break;
    }
  }
}

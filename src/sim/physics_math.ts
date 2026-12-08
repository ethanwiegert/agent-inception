import type { Vec3 } from "./catalog_types.ts";

export type Quat = [number, number, number, number];

export const DEG_TO_RAD = Math.PI / 180;
export const MAX_PIECES_PER_OBJECT = 16;
export const PAIR_INDEX_SHIFT = 16777216;

export function quatMatrix(q: ArrayLike<number>, out: Float64Array, offset = 0): Float64Array {
  const x = q[0];
  const y = q[1];
  const z = q[2];
  const w = q[3];
  out[offset] = 1 - 2 * (y * y + z * z);
  out[offset + 1] = 2 * (x * y - z * w);
  out[offset + 2] = 2 * (x * z + y * w);
  out[offset + 3] = 2 * (x * y + z * w);
  out[offset + 4] = 1 - 2 * (x * x + z * z);
  out[offset + 5] = 2 * (y * z - x * w);
  out[offset + 6] = 2 * (x * z - y * w);
  out[offset + 7] = 2 * (y * z + x * w);
  out[offset + 8] = 1 - 2 * (x * x + y * y);
  return out;
}

export function yawQuat(radians: number): Quat {
  return [0, Math.sin(radians / 2), 0, Math.cos(radians / 2)];
}

export function wornPos(x: number, y: number, z: number, yaw: number): Vec3 {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return [x - (cos + sin) / 2, y, z - (cos - sin) / 2];
}

export function quatMul(a: ArrayLike<number>, b: ArrayLike<number>): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

export function quatConj(q: ArrayLike<number>): Quat {
  return [-q[0], -q[1], -q[2], q[3]];
}

export function lean(q: ArrayLike<number>): number {
  const x = q[0];
  const z = q[2];
  return Math.acos(Math.max(-1, Math.min(1, 1 - 2 * (x * x + z * z))));
}

export function mul3(
  a: Float64Array,
  b: Float64Array,
  out: Float64Array,
  outOffset = 0,
): Float64Array {
  for (let i = 0; i < 3; i++) {
    const row = i * 3;
    const dst = outOffset + row;
    const a0 = a[row];
    const a1 = a[row + 1];
    const a2 = a[row + 2];
    out[dst] = a0 * b[0] + a1 * b[3] + a2 * b[6];
    out[dst + 1] = a0 * b[1] + a1 * b[4] + a2 * b[7];
    out[dst + 2] = a0 * b[2] + a1 * b[5] + a2 * b[8];
  }
  return out;
}

export function invert3(m: Float64Array, out: Float64Array): Float64Array {
  const [a, b, c, d, e, f, g, h, i] = m;
  const c00 = e * i - f * h;
  const c10 = -(d * i - f * g);
  const c20 = d * h - e * g;
  const det = a * c00 + b * c10 + c * c20;
  const inv = Math.abs(det) > 1e-18 ? 1 / det : 0;
  out[0] = c00 * inv;
  out[1] = -(b * i - c * h) * inv;
  out[2] = (b * f - c * e) * inv;
  out[3] = c10 * inv;
  out[4] = (a * i - c * g) * inv;
  out[5] = -(a * f - c * d) * inv;
  out[6] = c20 * inv;
  out[7] = -(a * h - b * g) * inv;
  out[8] = (a * e - b * d) * inv;
  return out;
}

export function partAxes(turnDegrees: number, tiltDegrees: number): Float64Array {
  const cosTilt = Math.cos(tiltDegrees * DEG_TO_RAD);
  const sinTilt = Math.sin(tiltDegrees * DEG_TO_RAD);
  const cosYaw = Math.cos(turnDegrees * DEG_TO_RAD);
  const sinYaw = Math.sin(turnDegrees * DEG_TO_RAD);
  return Float64Array.of(
    cosYaw,
    sinYaw * sinTilt,
    sinYaw * cosTilt,
    0,
    cosTilt,
    -sinTilt,
    -sinYaw,
    cosYaw * sinTilt,
    cosYaw * cosTilt,
  );
}

export function transformPointInto(
  origin: ArrayLike<number>,
  rotation: Float64Array,
  local: ArrayLike<number>,
  out: Vec3,
): Vec3 {
  out[0] = origin[0] + rotation[0] * local[0] + rotation[1] * local[1] + rotation[2] * local[2];
  out[1] = origin[1] + rotation[3] * local[0] + rotation[4] * local[1] + rotation[5] * local[2];
  out[2] = origin[2] + rotation[6] * local[0] + rotation[7] * local[1] + rotation[8] * local[2];
  return out;
}

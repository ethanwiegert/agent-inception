import type { Mat4 } from "../math.ts";
import { clamp, clamp01, mix, type Rgb } from "./gpu_util.ts";
import { MaterialPattern } from "./materials.ts";

export interface Style {
  color: Rgb;
  sway?: number | readonly [number, number];
  ao?: number;
  jitter?: number;
  grain?: number;
  grainScale?: readonly [number, number, number];
  glow?: number;
  rough?: number;
  pattern?: keyof typeof MaterialPattern;
}

export interface SphereOptions {
  detail?: number;
  noise?: number;
  seed?: number;
  flat?: boolean;
}

export interface CylinderOptions {
  segments?: number;
  caps?: boolean;
  flat?: boolean;
}

function appendNumbers(dst: number[], src: readonly number[]) {
  for (let i = 0; i < src.length; i++) dst.push(src[i]);
}

function roundedBoxAxisCoords(halfExtent: number, radius: number): number[] {
  if (radius <= 1e-6) return [-halfExtent, halfExtent];
  const inner = halfExtent - radius;
  const bevelStep = Math.tan(Math.PI / 8) * radius;
  return [-halfExtent, -inner - bevelStep, -inner, inner, inner + bevelStep, halfExtent];
}

export class MeshBuilder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly colors: number[] = [];
  readonly sways: number[] = [];
  readonly glows: number[] = [];
  readonly patterns: number[] = [];
  readonly roughs: number[] = [];
  readonly indices: number[] = [];

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  box(m: Mat4 | null, size: readonly [number, number, number], style: Style, round = 0): this {
    const half = [size[0] / 2, size[1] / 2, size[2] / 2];
    const radius = Math.max(0, Math.min(round, half[0], half[1], half[2]));
    const coords = [
      roundedBoxAxisCoords(half[0], radius),
      roundedBoxAxisCoords(half[1], radius),
      roundedBoxAxisCoords(half[2], radius),
    ];
    const writer = this.partWriter(m, style, -half[1], half[1]);
    for (let face = 0; face < 6; face++) {
      const axis = face >> 1;
      const sign = face & 1 ? -1 : 1;
      const uAxis = (axis + (sign > 0 ? 1 : 2)) % 3;
      const vAxis = (axis + (sign > 0 ? 2 : 1)) % 3;
      const cu = coords[uAxis];
      const cv = coords[vAxis];
      const base = this.vertexCount;
      for (const pv of cv) {
        for (const pu of cu) {
          const point = [0, 0, 0];
          point[axis] = sign * half[axis];
          point[uAxis] = pu;
          point[vAxis] = pv;
          const normal = [0, 0, 0];
          let lenSq = 0;
          for (let k = 0; k < 3; k++) {
            const clamped = clamp(point[k], -(half[k] - radius), half[k] - radius);
            normal[k] = point[k] - clamped;
            lenSq += normal[k] * normal[k];
          }
          const len = Math.sqrt(lenSq);
          if (len < 1e-6 || radius <= 1e-6) {
            normal[0] = normal[1] = normal[2] = 0;
            normal[axis] = sign;
          } else {
            for (let k = 0; k < 3; k++) {
              normal[k] /= len;
              point[k] = clamp(point[k], -(half[k] - radius), half[k] - radius) +
                normal[k] * radius;
            }
          }
          writer.vertex(point[0], point[1], point[2], normal[0], normal[1], normal[2]);
        }
      }
      const stride = cu.length;
      for (let j = 0; j + 1 < cv.length; j++) {
        for (let i = 0; i + 1 < stride; i++) {
          const q = base + j * stride + i;
          this.quad(q, q + 1, q + stride + 1, q + stride);
        }
      }
    }
    return this;
  }

  sphere(
    m: Mat4 | null,
    radii: readonly [number, number, number],
    style: Style,
    options: SphereOptions = {},
  ): this {
    const { dirs, tris } = icosphere(clamp(options.detail ?? 1, 0, 3));
    const noise = options.noise ?? 0;
    const seed = options.seed ?? 0;
    const pts = dirs.map(([x, y, z]) => {
      const wobble = 1 + noise * (noise3(x * 1.7 + 3, y * 1.7, z * 1.7, seed) * 2 - 1);
      return [x * radii[0] * wobble, y * radii[1] * wobble, z * radii[2] * wobble];
    });
    const writer = this.partWriter(m, style, -radii[1], radii[1]);
    if (options.flat) {
      for (let t = 0; t < tris.length; t += 3) {
        const a = pts[tris[t]];
        const b = pts[tris[t + 1]];
        const c = pts[tris[t + 2]];
        const n = faceNormal(a, b, c);
        const base = this.vertexCount;
        writer.vertex(a[0], a[1], a[2], n[0], n[1], n[2]);
        writer.vertex(b[0], b[1], b[2], n[0], n[1], n[2]);
        writer.vertex(c[0], c[1], c[2], n[0], n[1], n[2]);
        this.indices.push(base, base + 1, base + 2);
      }
      return this;
    }
    const accumulated = new Float64Array(pts.length * 3);
    for (let t = 0; t < tris.length; t += 3) {
      const n = faceNormal(pts[tris[t]], pts[tris[t + 1]], pts[tris[t + 2]]);
      for (let k = 0; k < 3; k++) {
        const idx = tris[t + k] * 3;
        accumulated[idx] += n[0];
        accumulated[idx + 1] += n[1];
        accumulated[idx + 2] += n[2];
      }
    }
    const base = this.vertexCount;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      writer.vertex(
        p[0],
        p[1],
        p[2],
        accumulated[i * 3],
        accumulated[i * 3 + 1],
        accumulated[i * 3 + 2],
      );
    }
    for (let i = 0; i < tris.length; i++) this.indices.push(base + tris[i]);
    return this;
  }

  cylinder(
    m: Mat4 | null,
    rBottom: number,
    rTop: number,
    height: number,
    style: Style,
    options: CylinderOptions = {},
  ): this {
    const seg = Math.max(3, options.segments ?? 8);
    const writer = this.partWriter(m, style, 0, height);
    const slope = (rBottom - rTop) / height;
    const invSlopeLen = 1 / Math.hypot(1, slope);
    const ny = slope * invSlopeLen;
    const nr = invSlopeLen;
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2;
      const a1 = ((i + 1) / seg) * Math.PI * 2;
      const base = this.vertexCount;
      const am = (a0 + a1) / 2;
      if (options.flat) {
        const nx = Math.cos(am) * nr;
        const nz = Math.sin(am) * nr;
        writer.vertex(Math.cos(a0) * rBottom, 0, Math.sin(a0) * rBottom, nx, ny, nz);
        writer.vertex(Math.cos(a1) * rBottom, 0, Math.sin(a1) * rBottom, nx, ny, nz);
        writer.vertex(Math.cos(a1) * rTop, height, Math.sin(a1) * rTop, nx, ny, nz);
        writer.vertex(Math.cos(a0) * rTop, height, Math.sin(a0) * rTop, nx, ny, nz);
      } else {
        const topA0 = rTop > 0 ? a0 : am;
        const topA1 = rTop > 0 ? a1 : am;
        writer.vertex(
          Math.cos(a0) * rBottom,
          0,
          Math.sin(a0) * rBottom,
          Math.cos(a0) * nr,
          ny,
          Math.sin(a0) * nr,
        );
        writer.vertex(
          Math.cos(a1) * rBottom,
          0,
          Math.sin(a1) * rBottom,
          Math.cos(a1) * nr,
          ny,
          Math.sin(a1) * nr,
        );
        writer.vertex(
          Math.cos(a1) * rTop,
          height,
          Math.sin(a1) * rTop,
          Math.cos(topA1) * nr,
          ny,
          Math.sin(topA1) * nr,
        );
        writer.vertex(
          Math.cos(a0) * rTop,
          height,
          Math.sin(a0) * rTop,
          Math.cos(topA0) * nr,
          ny,
          Math.sin(topA0) * nr,
        );
      }
      this.quad(base, base + 3, base + 2, base + 1);
    }
    if (options.caps ?? true) {
      for (const [y, r, up] of [[0, rBottom, -1], [height, rTop, 1]] as const) {
        if (r <= 0) continue;
        const center = this.vertexCount;
        writer.vertex(0, y, 0, 0, up, 0);
        for (let i = 0; i < seg; i++) {
          const a = (i / seg) * Math.PI * 2;
          writer.vertex(Math.cos(a) * r, y, Math.sin(a) * r, 0, up, 0);
        }
        for (let i = 0; i < seg; i++) {
          const a = center + 1 + i;
          const b = center + 1 + ((i + 1) % seg);
          if (up > 0) this.indices.push(center, b, a);
          else this.indices.push(center, a, b);
        }
      }
    }
    return this;
  }

  cone(
    m: Mat4 | null,
    radius: number,
    height: number,
    style: Style,
    options: CylinderOptions = {},
  ): this {
    return this.cylinder(m, radius, 0, height, style, options);
  }

  lathe(
    m: Mat4 | null,
    profile: readonly (readonly [number, number])[],
    style: Style,
    segments = 24,
  ): this {
    if (profile.length < 2) return this;
    const seg = Math.max(6, segments);
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const [, y] of profile) {
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    const writer = this.partWriter(m, style, y0, y1);
    const nProf = profile.length;
    const nr: number[] = [];
    const ny: number[] = [];
    for (let j = 0; j < nProf; j++) {
      const p0 = profile[Math.max(0, j - 1)];
      const p1 = profile[Math.min(nProf - 1, j + 1)];
      const dr = p1[0] - p0[0];
      const dy = p1[1] - p0[1];
      const len = Math.hypot(dr, dy) || 1;
      nr.push(dy / len);
      ny.push(-dr / len);
    }
    const base = this.vertexCount;
    for (let j = 0; j < nProf; j++) {
      const [r, y] = profile[j];
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        writer.vertex(ca * r, y, sa * r, ca * nr[j], ny[j], sa * nr[j]);
      }
    }
    const stride = seg + 1;
    for (let j = 0; j < nProf - 1; j++) {
      for (let i = 0; i < seg; i++) {
        const q = base + j * stride + i;
        this.quad(q, q + stride, q + stride + 1, q + 1);
      }
    }
    return this;
  }

  tube(
    m: Mat4 | null,
    spine: readonly (readonly [number, number, number, number])[],
    style: Style,
    segments = 10,
  ): this {
    if (spine.length < 2) return this;
    const seg = Math.max(5, segments);
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const [, y] of spine) {
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    const writer = this.partWriter(m, style, y0, y1);
    const base = this.vertexCount;
    let prevRight: [number, number, number] | null = null;
    for (let j = 0; j < spine.length; j++) {
      const p0 = spine[Math.max(0, j - 1)];
      const p1 = spine[Math.min(spine.length - 1, j + 1)];
      const tx = p1[0] - p0[0];
      const ty = p1[1] - p0[1];
      const tz = p1[2] - p0[2];
      const tl = Math.hypot(tx, ty, tz) || 1;
      const fx = tx / tl;
      const fy = ty / tl;
      const fz = tz / tl;
      let rx: number;
      let ry: number;
      let rz: number;
      if (!prevRight) {
        const ux = Math.abs(fy) < 0.9 ? 0 : 1;
        const uy = Math.abs(fy) < 0.9 ? 1 : 0;
        rx = uy * fz;
        ry = -ux * fz;
        rz = ux * fy - uy * fx;
      } else {
        const projection = prevRight[0] * fx + prevRight[1] * fy + prevRight[2] * fz;
        rx = prevRight[0] - fx * projection;
        ry = prevRight[1] - fy * projection;
        rz = prevRight[2] - fz * projection;
      }
      const rl = Math.hypot(rx, ry, rz) || 1;
      rx /= rl;
      ry /= rl;
      rz /= rl;
      prevRight = [rx, ry, rz];
      const bx = fy * rz - fz * ry;
      const by = fz * rx - fx * rz;
      const bz = fx * ry - fy * rx;
      const [cx, cy, cz, r] = spine[j];
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const nx = rx * ca + bx * sa;
        const ny = ry * ca + by * sa;
        const nz = rz * ca + bz * sa;
        writer.vertex(cx + nx * r, cy + ny * r, cz + nz * r, nx, ny, nz);
      }
    }
    const stride = seg + 1;
    for (let j = 0; j < spine.length - 1; j++) {
      for (let i = 0; i < seg; i++) {
        const q = base + j * stride + i;
        this.quad(q, q + 1, q + stride + 1, q + stride);
      }
    }
    return this;
  }

  star(
    m: Mat4 | null,
    outerR: number,
    innerR: number,
    halfDepth: number,
    style: Style,
    points = 5,
  ): this {
    const segs = points * 8;
    const radiusAt = (angle: number) => {
      const lobe = 0.5 + 0.5 * Math.cos(points * (angle - Math.PI / 2));
      return innerR + (outerR - innerR) * Math.pow(lobe, 1.35);
    };
    const writer = this.partWriter(m, style, -outerR, outerR);
    const rings = [0.0, 0.35, 0.72, 0.94, 1.0, 0.94, 0.72, 0.35, 0.0];
    const zVals = [1.0, 0.95, 0.78, 0.38, 0.0, -0.38, -0.78, -0.95, -1.0];
    const stride = segs + 1;
    const pts: number[][] = [];
    for (let r = 0; r < rings.length; r++) {
      const s = rings[r];
      const z = zVals[r] * halfDepth;
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const rad = radiusAt(a) * s;
        pts.push([Math.cos(a) * rad, Math.sin(a) * rad, z]);
      }
    }
    const tris: number[] = [];
    for (let r = 0; r < rings.length - 1; r++) {
      for (let i = 0; i < segs; i++) {
        const a = r * stride + i;
        const b = a + 1;
        const c = a + stride + 1;
        const d = a + stride;
        tris.push(a, d, c, a, c, b);
      }
    }
    const accumulated = new Float64Array(pts.length * 3);
    for (let t = 0; t < tris.length; t += 3) {
      const n = faceNormal(pts[tris[t]], pts[tris[t + 1]], pts[tris[t + 2]]);
      for (let k = 0; k < 3; k++) {
        const idx = tris[t + k] * 3;
        accumulated[idx] += n[0];
        accumulated[idx + 1] += n[1];
        accumulated[idx + 2] += n[2];
      }
    }
    for (let r = 0; r < rings.length; r++) {
      const a = r * stride;
      const b = r * stride + segs;
      for (let c = 0; c < 3; c++) {
        const sum = accumulated[a * 3 + c] + accumulated[b * 3 + c];
        accumulated[a * 3 + c] = sum;
        accumulated[b * 3 + c] = sum;
      }
    }
    const base = this.vertexCount;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      writer.vertex(
        p[0],
        p[1],
        p[2],
        accumulated[i * 3],
        accumulated[i * 3 + 1],
        accumulated[i * 3 + 2],
      );
    }
    for (let i = 0; i < tris.length; i++) this.indices.push(base + tris[i]);
    return this;
  }

  merge(other: MeshBuilder): this {
    const base = this.vertexCount;
    appendNumbers(this.positions, other.positions);
    appendNumbers(this.normals, other.normals);
    appendNumbers(this.colors, other.colors);
    appendNumbers(this.sways, other.sways);
    appendNumbers(this.glows, other.glows);
    appendNumbers(this.patterns, other.patterns);
    appendNumbers(this.roughs, other.roughs);
    for (let i = 0; i < other.indices.length; i++) this.indices.push(base + other.indices[i]);
    return this;
  }

  private quad(a: number, b: number, c: number, d: number) {
    this.indices.push(a, b, c, a, c, d);
  }

  private partWriter(m: Mat4 | null, style: Style, y0: number, y1: number) {
    const normalMat = m ? normalMatrix(m) : null;
    const [s0, s1] = typeof style.sway === "number"
      ? [style.sway, style.sway]
      : style.sway ?? [0, 0];
    const ao = style.ao ?? 0;
    const jitter = style.jitter ?? 0;
    const grain = style.grain ?? 0;
    const gs = style.grainScale ?? [1, 1, 1];
    const patternIndex = MaterialPattern[style.pattern ?? "plain"];
    const glow = style.glow ?? 0;
    const rough = style.rough ?? 0.85;
    return {
      vertex: (x: number, y: number, z: number, nx: number, ny: number, nz: number) => {
        const heightT = y1 > y0 ? clamp01((y - y0) / (y1 - y0)) : 1;
        let px = x;
        let py = y;
        let pz = z;
        if (m) {
          px = m[0] * x + m[4] * y + m[8] * z + m[12];
          py = m[1] * x + m[5] * y + m[9] * z + m[13];
          pz = m[2] * x + m[6] * y + m[10] * z + m[14];
        }
        if (normalMat) {
          const ax = normalMat[0] * nx + normalMat[3] * ny + normalMat[6] * nz;
          const ay = normalMat[1] * nx + normalMat[4] * ny + normalMat[7] * nz;
          const az = normalMat[2] * nx + normalMat[5] * ny + normalMat[8] * nz;
          nx = ax;
          ny = ay;
          nz = az;
        }
        const len = Math.hypot(nx, ny, nz) || 1;
        this.positions.push(px, py, pz);
        this.normals.push(nx / len, ny / len, nz / len);
        const grainShade = grain
          ? 1 + grain *
              ((noise3(px * gs[0], py * gs[1], pz * gs[2], 11) * 2 - 1) * 0.7 +
                (noise3(px * gs[0] * 2.7, py * gs[1] * 2.7, pz * gs[2] * 2.7, 23) * 2 - 1) * 0.3)
          : 1;
        const shade = (1 - ao * (1 - heightT)) *
          (1 + jitter * (vertexJitterHash(px, py, pz) * 2 - 1)) * grainShade;
        this.colors.push(style.color[0] * shade, style.color[1] * shade, style.color[2] * shade);
        this.sways.push(s0 + (s1 - s0) * heightT);
        this.glows.push(glow);
        this.patterns.push(patternIndex);
        this.roughs.push(rough);
      },
    };
  }
}

function normalMatrix(m: Mat4): number[] {
  const [a, b, c, d, e, f, g, h, i] = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
  const det = a * (e * i - f * h) - d * (b * i - c * h) + g * (b * f - c * e);
  const sign = det < 0 ? -1 : 1;
  return [
    sign * (e * i - f * h),
    sign * (g * f - d * i),
    sign * (d * h - g * e),
    sign * (h * c - b * i),
    sign * (a * i - g * c),
    sign * (g * b - a * h),
    sign * (b * f - e * c),
    sign * (d * c - a * f),
    sign * (a * e - d * b),
  ];
}

function faceNormal(a: number[], b: number[], c: number[]): number[] {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

const icosphereCache = new Map<number, { dirs: number[][]; tris: number[] }>();

const ICOSAHEDRON_TRIANGLES: readonly number[] = [
  0,
  11,
  5,
  0,
  5,
  1,
  0,
  1,
  7,
  0,
  7,
  10,
  0,
  10,
  11,
  1,
  5,
  9,
  5,
  11,
  4,
  11,
  10,
  2,
  10,
  7,
  6,
  7,
  1,
  8,
  3,
  9,
  4,
  3,
  4,
  2,
  3,
  2,
  6,
  3,
  6,
  8,
  3,
  8,
  9,
  4,
  9,
  5,
  2,
  4,
  11,
  6,
  2,
  10,
  8,
  6,
  7,
  9,
  8,
  1,
];

function icosphere(detail: number) {
  const cached = icosphereCache.get(detail);
  if (cached) return cached;
  const phi = (1 + Math.sqrt(5)) / 2;
  const dirs: number[][] = [
    [-1, phi, 0],
    [1, phi, 0],
    [-1, -phi, 0],
    [1, -phi, 0],
    [0, -1, phi],
    [0, 1, phi],
    [0, -1, -phi],
    [0, 1, -phi],
    [phi, 0, -1],
    [phi, 0, 1],
    [-phi, 0, -1],
    [-phi, 0, 1],
  ].map(normalizeVec3);
  let tris = [...ICOSAHEDRON_TRIANGLES];
  for (let d = 0; d < detail; d++) {
    const midpoints = new Map<number, number>();
    const midpoint = (a: number, b: number) => {
      const key = a < b ? a * 65536 + b : b * 65536 + a;
      let index = midpoints.get(key);
      if (index === undefined) {
        index = dirs.length;
        dirs.push(
          normalizeVec3([
            dirs[a][0] + dirs[b][0],
            dirs[a][1] + dirs[b][1],
            dirs[a][2] + dirs[b][2],
          ]),
        );
        midpoints.set(key, index);
      }
      return index;
    };
    const next: number[] = [];
    for (let i = 0; i < tris.length; i += 3) {
      const a = tris[i];
      const b = tris[i + 1];
      const c = tris[i + 2];
      const ab = midpoint(a, b);
      const bc = midpoint(b, c);
      const ca = midpoint(c, a);
      next.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
    }
    tris = next;
  }
  const result = { dirs, tris };
  icosphereCache.set(detail, result);
  return result;
}

function normalizeVec3(v: number[]): number[] {
  const len = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / len, v[1] / len, v[2] / len];
}

function latticeHash3(x: number, y: number, z: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647 + seed * 974634899) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function noise3(x: number, y: number, z: number, seed = 0): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const sz = fz * fz * (3 - 2 * fz);
  const sample = (dx: number, dy: number, dz: number) =>
    latticeHash3(ix + dx, iy + dy, iz + dz, seed);
  return mix(
    mix(mix(sample(0, 0, 0), sample(1, 0, 0), sx), mix(sample(0, 1, 0), sample(1, 1, 0), sx), sy),
    mix(mix(sample(0, 0, 1), sample(1, 0, 1), sx), mix(sample(0, 1, 1), sample(1, 1, 1), sx), sy),
    sz,
  );
}

function vertexJitterHash(x: number, y: number, z: number): number {
  return latticeHash3(Math.round(x * 97), Math.round(y * 97), Math.round(z * 97), 7);
}

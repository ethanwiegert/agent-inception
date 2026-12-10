import { CHUNK, slopeDrop, slopes, solid, World } from "../sim/world.ts";

const FACES: ReadonlyArray<readonly [readonly number[], readonly number[], readonly number[]]> = [
  [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
  [[0, 1, 0], [0, 0, 1], [1, 0, 0]],
  [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
  [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
  [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
];
const CORNERS: ReadonlyArray<readonly [number, number]> = [[0, 0], [1, 0], [1, 1], [0, 1]];
const PAD = CHUNK + 2;

const SHIFT_Y = 6;
const SHIFT_Z = 13;
const SHIFT_FACE = 19;
const SHIFT_AO = 22;
const SHIFT_BLOCK = 24;

let scratch = new Uint32Array(1 << 17);
let bucketGrid = new Int32Array(CHUNK * 64);
let bucketUsed = new Uint8Array(CHUNK * 64);

const centers = new Float32Array(PAD * PAD);
const solidRun = new Int16Array(PAD * PAD);
const tops = new Int16Array(PAD * PAD);
const masks = new Uint8Array(PAD * PAD);

const snorm8 = (value: number) => Math.round(Math.max(-1, Math.min(1, value)) * 127) & 255;
const packNormal = (x: number, y: number, z: number) =>
  (snorm8(x) | (snorm8(y) << 8) | (snorm8(z) << 16)) >>> 0;
const AXIS_NORMALS = FACES.map(([normal]) => packNormal(normal[0], normal[1], normal[2]));

interface FaceRec {
  f: number;
  plane: number;
  a: number;
  b: number;
  block: number;
  ao: number;
  n: [number, number, number, number];
  c: number[];
  sloped: boolean;
  mask: number;
}

const packAo = (ao: number[]) => ao[0] | (ao[1] << 2) | (ao[2] << 4) | (ao[3] << 6);
const unpackAo = (packed: number, corner: number) => (packed >> (corner * 2)) & 3;

const sameCorner = (a: number[], ai: number, b: number[], bi: number) =>
  a[ai] === b[bi] && a[ai + 1] === b[bi + 1] && a[ai + 2] === b[bi + 2];

function sameShading(p: FaceRec, q: FaceRec): boolean {
  return p.block === q.block && p.ao === q.ao &&
    p.n[0] === q.n[0] && p.n[1] === q.n[1] && p.n[2] === q.n[2] && p.n[3] === q.n[3];
}

function uAdjacent(p: FaceRec, q: FaceRec): boolean {
  return sameShading(p, q) && sameCorner(q.c, 0, p.c, 3) && sameCorner(q.c, 9, p.c, 6);
}

function vAdjacent(p: FaceRec, q: FaceRec): boolean {
  return sameShading(p, q) && sameCorner(q.c, 0, p.c, 9) && sameCorner(q.c, 3, p.c, 6);
}

function emitBucket(recs: FaceRec[], scratchRef: { buf: Uint32Array; n: number }) {
  const count = recs.length;
  let gw = 0;
  let gh = 0;
  for (let i = 0; i < count; i++) {
    const rec = recs[i];
    if (rec.a + 1 > gw) gw = rec.a + 1;
    if (rec.b + 1 > gh) gh = rec.b + 1;
  }
  const gridCells = gw * gh;
  if (bucketGrid.length < gridCells) bucketGrid = new Int32Array(gridCells);
  bucketGrid.fill(-1, 0, gridCells);
  for (let i = 0; i < count; i++) bucketGrid[recs[i].b * gw + recs[i].a] = i;

  if (bucketUsed.length < count) bucketUsed = new Uint8Array(count);
  bucketUsed.fill(0, 0, count);

  for (let b = 0; b < gh; b++) {
    for (let a = 0; a < gw; a++) {
      const i0 = bucketGrid[b * gw + a];
      if (i0 < 0 || bucketUsed[i0]) continue;
      const seed = recs[i0];
      let w = 1;
      let prev = seed;
      while (a + w < gw) {
        const j = bucketGrid[b * gw + a + w];
        if (j < 0 || bucketUsed[j]) break;
        const next = recs[j];
        if (!uAdjacent(prev, next)) break;
        prev = next;
        w++;
      }
      let h = 1;
      let rowOk = true;
      while (b + h < gh && rowOk) {
        const prevRow = (b + h - 1) * gw + a;
        const nextRow = (b + h) * gw + a;
        for (let k = 0; k < w; k++) {
          const j = bucketGrid[nextRow + k];
          if (j < 0 || bucketUsed[j] || !vAdjacent(recs[bucketGrid[prevRow + k]], recs[j])) {
            rowOk = false;
            break;
          }
        }
        if (rowOk) h++;
      }
      for (let dz = 0; dz < h; dz++) {
        const row = (b + dz) * gw + a;
        for (let dx = 0; dx < w; dx++) bucketUsed[bucketGrid[row + dx]] = 1;
      }
      const c00 = recs[bucketGrid[b * gw + a]];
      const c10 = recs[bucketGrid[b * gw + a + w - 1]];
      const c11 = recs[bucketGrid[(b + h - 1) * gw + a + w - 1]];
      const c01 = recs[bucketGrid[(b + h - 1) * gw + a]];
      const ao0 = unpackAo(c00.ao, 0);
      const ao1 = unpackAo(c10.ao, 1);
      const ao2 = unpackAo(c11.ao, 2);
      const ao3 = unpackAo(c01.ao, 3);
      const cornerAo = [ao0, ao1, ao2, ao3];
      const cornerNormals = [c00.n[0], c10.n[1], c11.n[2], c01.n[3]];
      const corners = [
        [c00.c[0], c00.c[1], c00.c[2]],
        [c10.c[3], c10.c[4], c10.c[5]],
        [c11.c[6], c11.c[7], c11.c[8]],
        [c01.c[9], c01.c[10], c01.c[11]],
      ];
      const start = seed.sloped && seed.f === 2
        ? ((seed.mask & 1) === ((seed.mask >> 3) & 1) ? 0 : 1)
        : ao0 + ao2 < ao1 + ao3
        ? 1
        : 0;
      let outLen = scratchRef.n;
      if (outLen + 8 > scratchRef.buf.length) {
        const grown = new Uint32Array(scratchRef.buf.length * 2);
        grown.set(scratchRef.buf);
        scratchRef.buf = grown;
        scratch = grown;
      }
      const buf = scratchRef.buf;
      for (let i = 0; i < 4; i++) {
        const k = (start + i) & 3;
        const corner = corners[k];
        buf[outLen++] = (
          corner[0] |
          (corner[1] << SHIFT_Y) |
          (corner[2] << SHIFT_Z) |
          (seed.f << SHIFT_FACE) |
          (cornerAo[k] << SHIFT_AO) |
          (seed.block << SHIFT_BLOCK)
        ) >>> 0;
        buf[outLen++] = cornerNormals[k];
      }
      scratchRef.n = outLen;
    }
  }
}

export function meshChunk(world: World, cx: number, cz: number): Uint32Array {
  const ref = { buf: scratch, n: 0 };
  const x0 = cx * CHUNK;
  const z0 = cz * CHUNK;
  const { blocks, sizeX, sizeY, sizeZ } = world;
  const blockAt = (x: number, y: number, z: number) =>
    x < 0 || y < 0 || z < 0 || x >= sizeX || y >= sizeY || z >= sizeZ
      ? 0
      : blocks[(y * sizeZ + z) * sizeX + x];
  const isSolid = (x: number, y: number, z: number) => (solid(blockAt(x, y, z)) ? 1 : 0);
  const occludesTop = (x: number, y: number, z: number) => {
    const b = blockAt(x, y, z);
    if (!solid(b)) return 0;
    const k = (z - z0 + 1) * PAD + x - x0 + 1;
    return y === tops[k] && slopes(b) && masks[k] ? 0 : 1;
  };
  for (let j = 0; j < PAD; j++) {
    for (let i = 0; i < PAD; i++) {
      const x = x0 + i - 1;
      const z = z0 + j - 1;
      const top = world.heightAt(x, z);
      const cell = j * PAD + i;
      tops[cell] = top;
      const mask = top >= 0 ? world.slopeMask(x, z) : 0;
      masks[cell] = mask;
      centers[cell] = top < 0 ? NaN : top + 1 - (mask ? slopeDrop(mask, 0.5, 0.5) : 0);
      let run = 0;
      while (run <= top && solid(blockAt(x, run, z))) run++;
      solidRun[cell] = run;
    }
  }
  const cornerNormal = (worldX: number, worldZ: number, y: number) => {
    const i = worldX - x0;
    const j = worldZ - z0;
    const sample = (a: number, b: number) => {
      const v = centers[b * PAD + a];
      return Number.isNaN(v) || Math.abs(v - y) > 1.25 ? y : v;
    };
    const h00 = sample(i, j);
    const h10 = sample(i + 1, j);
    const h01 = sample(i, j + 1);
    const h11 = sample(i + 1, j + 1);
    const gx = (h10 + h11 - h00 - h01) * 0.5;
    const gz = (h01 + h11 - h00 - h10) * 0.5;
    const len = Math.hypot(gx, 1, gz);
    return packNormal(-gx / len, 1 / len, -gz / len);
  };

  const ao = [0, 0, 0, 0];
  const vy = [0, 0, 0, 0];
  const nw = [0, 0, 0, 0];
  const buckets = new Map<number, FaceRec[]>();

  for (let lz = 0; lz < CHUNK; lz++) {
    for (let lx = 0; lx < CHUNK; lx++) {
      const x = x0 + lx;
      const z = z0 + lz;
      const c = (lz + 1) * PAD + lx + 1;
      const top = tops[c];
      const mask = masks[c];
      const buried = Math.min(
        solidRun[c] - 1,
        solidRun[c - 1],
        solidRun[c + 1],
        solidRun[c - PAD],
        solidRun[c + PAD],
      );
      for (let y = Math.max(0, buried); y <= top; y++) {
        const block = blockAt(x, y, z);
        if (!solid(block)) continue;
        const isTop = y === top;
        const sloped = mask !== 0 && isTop;
        const smooth = isTop && slopes(block);

        for (let f = 0; f < 6; f++) {
          const [nrm, u, v] = FACES[f];
          const ax = x + nrm[0];
          const ay = y + nrm[1];
          const az = z + nrm[2];
          if (ay < 0 || isSolid(ax, ay, az)) continue;

          const px = lx + (nrm[0] > 0 ? 1 : 0);
          const py = y + (nrm[1] > 0 ? 1 : 0);
          const pz = lz + (nrm[2] > 0 ? 1 : 0);
          let sunk = 0;
          for (let corner = 0; corner < 4; corner++) {
            const [cu, cv] = CORNERS[corner];
            const cy = py + u[1] * cu + v[1] * cv;
            const xo = px + u[0] * cu + v[0] * cv - lx;
            const zo = pz + u[2] * cu + v[2] * cv - lz;
            let drop = 0;
            if (sloped && cy === y + 1) {
              drop = (mask >> (xo + 2 * zo)) & 1;
              sunk += drop;
            }
            vy[corner] = cy - drop;
            nw[corner] = f === 2 && smooth
              ? cornerNormal(x + xo, z + zo, vy[corner])
              : AXIS_NORMALS[f];
          }
          if (f !== 2 && sunk === 2) continue;

          const shade = f === 2 ? occludesTop : isSolid;
          for (let corner = 0; corner < 4; corner++) {
            const su = CORNERS[corner][0] * 2 - 1;
            const sv = CORNERS[corner][1] * 2 - 1;
            const s1 = shade(ax + u[0] * su, ay + u[1] * su, az + u[2] * su);
            const s2 = shade(ax + v[0] * sv, ay + v[1] * sv, az + v[2] * sv);
            const sc = shade(
              ax + u[0] * su + v[0] * sv,
              ay + u[1] * su + v[1] * sv,
              az + u[2] * su + v[2] * sv,
            );
            ao[corner] = s1 && s2 ? 0 : 3 - (s1 + s2 + sc);
          }

          const cornerCoords = new Array<number>(12);
          for (let corner = 0; corner < 4; corner++) {
            const [cu, cv] = CORNERS[corner];
            cornerCoords[corner * 3] = px + u[0] * cu + v[0] * cv;
            cornerCoords[corner * 3 + 1] = vy[corner];
            cornerCoords[corner * 3 + 2] = pz + u[2] * cu + v[2] * cv;
          }

          let a = 0;
          let b = 0;
          let plane = 0;
          if (f === 0) {
            a = y;
            b = lz;
            plane = x;
          } else if (f === 1) {
            a = lz;
            b = y;
            plane = x;
          } else if (f === 2) {
            a = lz;
            b = lx;
            plane = y;
          } else if (f === 3) {
            a = lx;
            b = lz;
            plane = y;
          } else if (f === 4) {
            a = lx;
            b = y;
            plane = z;
          } else {
            a = y;
            b = lx;
            plane = z;
          }

          const bucketKey = f * 1024 + plane;
          let bucket = buckets.get(bucketKey);
          if (!bucket) {
            bucket = [];
            buckets.set(bucketKey, bucket);
          }
          bucket.push({
            f,
            plane,
            a,
            b,
            block,
            ao: packAo(ao),
            n: [nw[0], nw[1], nw[2], nw[3]],
            c: cornerCoords,
            sloped,
            mask,
          });
        }
      }
    }
  }

  for (const bucket of buckets.values()) emitBucket(bucket, ref);
  scratch = ref.buf;
  return scratch.subarray(0, ref.n);
}

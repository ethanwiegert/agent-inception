import {
  type BroadphaseGrid,
  type CandidateManifold,
  type ContactBuffer,
} from "./physics_broadphase.ts";
import { Kind, type Mover, type RuntimeBody } from "./physics_shapes.ts";
import { slopeDrop, solid, type World } from "./world.ts";

const PROP_HALF_WIDTH = 0.3;
const PROP_HEIGHT = 2.5;
const SLOPE_GRADIENT_EPS = 0.02;

const BOX_FACE_NORMALS: readonly (readonly [number, number, number])[] = [
  [-1, 0, 0],
  [1, 0, 0],
  [0, -1, 0],
  [0, 1, 0],
  [0, 0, -1],
  [0, 0, 1],
];

export class Narrowphase {
  private hitNormalDepth = new Float64Array(4);
  private satComputed = new Uint8Array(0);
  private satAxis = new Float64Array(0);

  constructor(
    private readonly world: World,
    private readonly manifold: CandidateManifold,
    private readonly contacts: ContactBuffer,
  ) {}

  collideWorld(rt: RuntimeBody) {
    const world = this.world;
    const radius = rt.shape.radius;
    const p = rt.pos;
    const x0 = Math.floor(p[0] - radius);
    const x1 = Math.floor(p[0] + radius);
    const z0 = Math.floor(p[2] - radius);
    const z1 = Math.floor(p[2] + radius);
    let maxTop = -1;
    const sizeX = world.sizeX;
    const sizeZ = world.sizeZ;
    for (let z = z0; z <= z1; z++) {
      if (z < 0 || z >= sizeZ) continue;
      const row = z * sizeX;
      for (let x = x0; x <= x1; x++) {
        if (x < 0 || x >= sizeX) continue;
        const col = row + x;
        const colTop = world.top[col] + (world.propSolid[col] ? PROP_HEIGHT : 0);
        if (colTop > maxTop) maxTop = colTop;
      }
    }
    if (p[1] - radius > maxTop + 1.01) return;

    this.manifold.begin();
    const pts = rt.worldPoints;
    const hit = this.hitNormalDepth;
    for (let i = 0; i < pts.length; i += 3) {
      const px = pts[i];
      const py = pts[i + 1];
      const pz = pts[i + 2];
      const ix = Math.floor(px);
      const iz = Math.floor(pz);
      if (ix >= 0 && iz >= 0 && ix < sizeX && iz < sizeZ) {
        const col = iz * sizeX + ix;
        if (py > world.top[col] + 1.01 + (world.propSolid[col] ? PROP_HEIGHT : 0)) continue;
      }
      if (this.pointInWorld(px, py, pz)) {
        this.manifold.add(px, py, pz, hit[0], hit[1], hit[2], hit[3]);
      }
    }
    if (rt.shape.hasSpheres) {
      const parts = rt.shape.parts;
      for (let j = 0; j < parts.length; j++) {
        const sphereRadius = parts[j].sphereRadius;
        if (!sphereRadius) continue;
        const c = j * 3;
        this.sphereInWorld(
          rt.partCenters[c],
          rt.partCenters[c + 1],
          rt.partCenters[c + 2],
          sphereRadius,
        );
      }
    }
    this.manifold.flush(this.contacts, rt, null, -1);
  }

  collideMovers(rt: RuntimeBody, movers: Mover[], grid: BroadphaseGrid) {
    if (!movers.length) return;
    const found = grid.queryMoversNear(rt.pos[0], rt.pos[2], rt.shape.radius);
    if (!found) return;
    const list = grid.moverList;
    for (let mi = 0; mi < found; mi++) {
      const moverIndex = list[mi];
      const mover = movers[moverIndex];
      if (mover.ignore === rt.body.id) continue;
      const capBottom = mover.y + mover.bottom + mover.radius;
      const capTop = mover.y + mover.top - mover.radius;
      const dx = rt.pos[0] - mover.x;
      const dz = rt.pos[2] - mover.z;
      const reach = rt.shape.radius + mover.radius;
      if (dx * dx + dz * dz > reach * reach) continue;
      if (
        rt.pos[1] + rt.shape.radius < capBottom - mover.radius ||
        rt.pos[1] - rt.shape.radius > capTop + mover.radius
      ) {
        continue;
      }
      this.manifold.begin();
      const pts = rt.worldPoints;
      for (let i = 0; i < pts.length; i += 3) {
        this.collideCapsule(mover, capBottom, capTop, pts[i], pts[i + 1], pts[i + 2], 0);
      }
      if (rt.shape.hasSpheres) {
        const parts = rt.shape.parts;
        for (let j = 0; j < parts.length; j++) {
          const sphereRadius = parts[j].sphereRadius;
          if (!sphereRadius) continue;
          const c = j * 3;
          this.collideCapsule(
            mover,
            capBottom,
            capTop,
            rt.partCenters[c],
            rt.partCenters[c + 1],
            rt.partCenters[c + 2],
            sphereRadius,
          );
        }
      }
      this.manifold.flush(
        this.contacts,
        rt,
        null,
        moverIndex,
        mover.vx,
        mover.vy,
        mover.vz,
        mover.shove,
      );
    }
  }

  collidePair(bodyA: RuntimeBody, bodyB: RuntimeBody) {
    if (!bodyA.dynamic) [bodyA, bodyB] = [bodyB, bodyA];
    this.manifold.begin();
    this.testPointsInto(bodyA, bodyB);
    const firstSideCount = this.manifold.count;
    this.testPointsInto(bodyB, bodyA);
    this.manifold.flipNormalsFrom(firstSideCount);
    this.manifold.flush(this.contacts, bodyA, bodyB, -1);
  }

  private solidAt(x: number, y: number, z: number): boolean {
    const world = this.world;
    if (x < 0 || z < 0 || x >= world.sizeX || z >= world.sizeZ || y >= world.sizeY) return false;
    if (y < 0) return true;
    return solid(world.blocks[(y * world.sizeZ + z) * world.sizeX + x]);
  }

  private pointInWorld(px: number, py: number, pz: number): boolean {
    const ix = Math.floor(px);
    const iy = Math.floor(py);
    const iz = Math.floor(pz);
    const world = this.world;
    const hit = this.hitNormalDepth;
    if (!this.solidAt(ix, iy, iz)) return this.pointInProp(px, py, pz, ix, iz);
    if (iy >= 0 && iy === world.heightAt(ix, iz)) {
      const mask = world.slopeMask(ix, iz);
      if (mask) {
        const fx = px - ix;
        const fz = pz - iz;
        const surfaceY = iy + 1 - slopeDrop(mask, fx, fz);
        if (py >= surfaceY) return false;
        this.writeSlopeNormal(mask, fx, fz);
        hit[3] = (surfaceY - py) * hit[1];
        return true;
      }
    }
    return this.cubeExit(px, py, pz, ix, iy, iz);
  }

  private writeSlopeNormal(mask: number, fx: number, fz: number) {
    const eps = SLOPE_GRADIENT_EPS;
    const x = Math.min(1 - eps, Math.max(eps, fx));
    const z = Math.min(1 - eps, Math.max(eps, fz));
    const gx = (slopeDrop(mask, x + eps, z) - slopeDrop(mask, x - eps, z)) / (2 * eps);
    const gz = (slopeDrop(mask, x, z + eps) - slopeDrop(mask, x, z - eps)) / (2 * eps);
    const len = Math.hypot(gx, 1, gz);
    this.hitNormalDepth[0] = gx / len;
    this.hitNormalDepth[1] = 1 / len;
    this.hitNormalDepth[2] = gz / len;
  }

  private cubeExit(
    px: number,
    py: number,
    pz: number,
    ix: number,
    iy: number,
    iz: number,
  ): boolean {
    let best = Infinity;
    let nx = 0;
    let ny = 1;
    let nz = 0;
    if (!this.solidAt(ix, iy + 1, iz)) {
      const d = iy + 1 - py;
      if (d < best) {
        best = d;
        nx = 0;
        ny = 1;
        nz = 0;
      }
    }
    if (!this.solidAt(ix, iy - 1, iz)) {
      const d = py - iy;
      if (d < best) {
        best = d;
        nx = 0;
        ny = -1;
        nz = 0;
      }
    }
    if (!this.solidAt(ix + 1, iy, iz)) {
      const d = ix + 1 - px;
      if (d < best) {
        best = d;
        nx = 1;
        ny = 0;
        nz = 0;
      }
    }
    if (!this.solidAt(ix - 1, iy, iz)) {
      const d = px - ix;
      if (d < best) {
        best = d;
        nx = -1;
        ny = 0;
        nz = 0;
      }
    }
    if (!this.solidAt(ix, iy, iz + 1)) {
      const d = iz + 1 - pz;
      if (d < best) {
        best = d;
        nx = 0;
        ny = 0;
        nz = 1;
      }
    }
    if (!this.solidAt(ix, iy, iz - 1)) {
      const d = pz - iz;
      if (d < best) {
        best = d;
        nx = 0;
        ny = 0;
        nz = -1;
      }
    }
    if (best === Infinity) {
      const top = this.world.heightAt(ix, iz);
      best = Math.min(1, top + 1 - py);
      nx = 0;
      ny = 1;
      nz = 0;
    }
    const hit = this.hitNormalDepth;
    hit[0] = nx;
    hit[1] = ny;
    hit[2] = nz;
    hit[3] = best;
    return true;
  }

  private pointInProp(px: number, py: number, pz: number, ix: number, iz: number): boolean {
    const world = this.world;
    if (ix < 0 || iz < 0 || ix >= world.sizeX || iz >= world.sizeZ) return false;
    const col = iz * world.sizeX + ix;
    if (!world.propSolid[col]) return false;
    const groundY = world.top[col] + 1;
    if (py < groundY || py > groundY + PROP_HEIGHT) return false;
    const lx = px - ix - 0.5;
    const lz = pz - iz - 0.5;
    const dx = PROP_HALF_WIDTH - Math.abs(lx);
    const dz = PROP_HALF_WIDTH - Math.abs(lz);
    if (dx <= 0 || dz <= 0) return false;
    const hit = this.hitNormalDepth;
    const dy = groundY + PROP_HEIGHT - py;
    if (dy < dx && dy < dz) {
      hit[0] = 0;
      hit[1] = 1;
      hit[2] = 0;
      hit[3] = dy;
    } else if (dx < dz) {
      hit[0] = Math.sign(lx) || 1;
      hit[1] = 0;
      hit[2] = 0;
      hit[3] = dx;
    } else {
      hit[0] = 0;
      hit[1] = 0;
      hit[2] = Math.sign(lz) || 1;
      hit[3] = dz;
    }
    return true;
  }

  private sphereInWorld(cx: number, cy: number, cz: number, radius: number) {
    const world = this.world;
    const x0 = Math.floor(cx - radius);
    const x1 = Math.floor(cx + radius);
    const y0 = Math.floor(cy - radius);
    const y1 = Math.floor(cy + radius);
    const z0 = Math.floor(cz - radius);
    const z1 = Math.floor(cz + radius);
    for (let x = x0; x <= x1; x++) {
      for (let z = z0; z <= z1; z++) {
        const top = world.heightAt(x, z);
        if (
          x >= 0 && z >= 0 && x < world.sizeX && z < world.sizeZ &&
          world.propSolid[z * world.sizeX + x]
        ) {
          const groundY = top + 1;
          this.sphereBox(
            cx,
            cy,
            cz,
            radius,
            x + 0.5 - PROP_HALF_WIDTH,
            x + 0.5 + PROP_HALF_WIDTH,
            groundY,
            groundY + PROP_HEIGHT,
            z + 0.5 - PROP_HALF_WIDTH,
            z + 0.5 + PROP_HALF_WIDTH,
            false,
          );
        }
        for (let y = y0; y <= y1; y++) {
          if (!this.solidAt(x, y, z)) continue;
          if (y === top && y >= 0) {
            const mask = world.slopeMask(x, z);
            if (mask && cx >= x && cx < x + 1 && cz >= z && cz < z + 1) {
              const fx = cx - x;
              const fz = cz - z;
              const surfaceY = y + 1 - slopeDrop(mask, fx, fz);
              this.writeSlopeNormal(mask, fx, fz);
              const hit = this.hitNormalDepth;
              const dist = (cy - surfaceY) * hit[1];
              if (dist < radius) {
                this.manifold.add(
                  cx - hit[0] * radius,
                  cy - hit[1] * radius,
                  cz - hit[2] * radius,
                  hit[0],
                  hit[1],
                  hit[2],
                  radius - dist,
                );
              }
              continue;
            }
            if (mask) {
              const qx = Math.min(x + 1, Math.max(x, cx));
              const qz = Math.min(z + 1, Math.max(z, cz));
              this.sphereBox(
                cx,
                cy,
                cz,
                radius,
                x,
                x + 1,
                y,
                y + 1 - slopeDrop(mask, qx - x, qz - z),
                z,
                z + 1,
                true,
              );
              continue;
            }
          }
          this.sphereBox(cx, cy, cz, radius, x, x + 1, y, y + 1, z, z + 1, true);
        }
      }
    }
  }

  private sphereBox(
    cx: number,
    cy: number,
    cz: number,
    radius: number,
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    z0: number,
    z1: number,
    isVoxelGrid: boolean,
  ) {
    const qx = Math.min(x1, Math.max(x0, cx));
    const qy = Math.min(y1, Math.max(y0, cy));
    const qz = Math.min(z1, Math.max(z0, cz));
    let dx = cx - qx;
    let dy = cy - qy;
    let dz = cz - qz;
    if (!dx && !dy && !dz && isVoxelGrid) {
      this.cubeExit(cx, cy, cz, Math.floor(x0), Math.floor(y0), Math.floor(z0));
      const hit = this.hitNormalDepth;
      this.manifold.add(
        cx - hit[0] * radius,
        cy - hit[1] * radius,
        cz - hit[2] * radius,
        hit[0],
        hit[1],
        hit[2],
        hit[3] + radius,
      );
      return;
    }
    if (!dx && !dy && !dz) {
      let bestFace = 0;
      let bestDist = cx - x0;
      const d1 = x1 - cx;
      if (d1 < bestDist) {
        bestDist = d1;
        bestFace = 1;
      }
      const d2 = cy - y0;
      if (d2 < bestDist) {
        bestDist = d2;
        bestFace = 2;
      }
      const d3 = y1 - cy;
      if (d3 < bestDist) {
        bestDist = d3;
        bestFace = 3;
      }
      const d4 = cz - z0;
      if (d4 < bestDist) {
        bestDist = d4;
        bestFace = 4;
      }
      const d5 = z1 - cz;
      if (d5 < bestDist) {
        bestDist = d5;
        bestFace = 5;
      }
      const normal = BOX_FACE_NORMALS[bestFace];
      this.manifold.add(
        cx - normal[0] * radius,
        cy - normal[1] * radius,
        cz - normal[2] * radius,
        normal[0],
        normal[1],
        normal[2],
        bestDist + radius,
      );
      return;
    }
    if (isVoxelGrid) {
      const ix = Math.floor(x0);
      const iy = Math.floor(y0);
      const iz = Math.floor(z0);
      if (dx && this.solidAt(ix + (dx > 0 ? 1 : -1), iy, iz)) dx = 0;
      if (dy && this.solidAt(ix, iy + (dy > 0 ? 1 : -1), iz)) dy = 0;
      if (dz && this.solidAt(ix, iy, iz + (dz > 0 ? 1 : -1))) dz = 0;
      if (!dx && !dy && !dz) return;
    }
    const dist = Math.hypot(dx, dy, dz);
    if (dist >= radius) return;
    const nx = dx / dist;
    const ny = dy / dist;
    const nz = dz / dist;
    this.manifold.add(
      cx - nx * radius,
      cy - ny * radius,
      cz - nz * radius,
      nx,
      ny,
      nz,
      radius - dist,
    );
  }

  private collideCapsule(
    mover: Mover,
    capBottom: number,
    capTop: number,
    px: number,
    py: number,
    pz: number,
    radius: number,
  ) {
    const clampedY = Math.min(capTop, Math.max(capBottom, py));
    const ex = px - mover.x;
    const ey = py - clampedY;
    const ez = pz - mover.z;
    const dist = Math.hypot(ex, ey, ez);
    const reach = mover.radius + radius;
    if (dist >= reach) return;
    const nx = dist > 1e-6 ? ex / dist : 1;
    const ny = dist > 1e-6 ? ey / dist : 0;
    const nz = dist > 1e-6 ? ez / dist : 0;
    this.manifold.add(
      px - nx * radius,
      py - ny * radius,
      pz - nz * radius,
      nx,
      ny,
      nz,
      reach - dist,
    );
  }

  private testPointsInto(bodyA: RuntimeBody, bodyB: RuntimeBody) {
    const partsA = bodyA.shape.parts;
    const partsB = bodyB.shape.parts;
    const reachB = bodyB.shape.radius;
    const reachBSq = reachB * reachB;
    const pts = bodyA.worldPoints;
    const owner = bodyA.shape.pointPart;
    const partCountB = partsB.length;
    const pairSlots = partsA.length * partCountB;
    if (this.satComputed.length < pairSlots) {
      this.satComputed = new Uint8Array(pairSlots);
      this.satAxis = new Float64Array(pairSlots * 4);
    }
    this.satComputed.fill(0, 0, pairSlots);
    const hit = this.hitNormalDepth;

    for (let i = 0; i < pts.length; i += 3) {
      const px = pts[i];
      const py = pts[i + 1];
      const pz = pts[i + 2];
      const dx = px - bodyB.pos[0];
      const dy = py - bodyB.pos[1];
      const dz = pz - bodyB.pos[2];
      if (dx * dx + dy * dy + dz * dz > reachBSq) continue;
      const partIdxA = owner[i / 3];
      const partAIsBox = partsA[partIdxA].kind === Kind.Box;
      for (let partIdxB = 0; partIdxB < partCountB; partIdxB++) {
        if (partAIsBox && partsB[partIdxB].kind === Kind.Box) {
          if (!this.insideBox(bodyB, partIdxB, px, py, pz)) continue;
          const slot = partIdxA * partCountB + partIdxB;
          const axisOffset = slot * 4;
          if (!this.satComputed[slot]) {
            this.computeBoxSatAxis(bodyA, partIdxA, bodyB, partIdxB, axisOffset);
            this.satComputed[slot] = 1;
          }
          const nx = this.satAxis[axisOffset];
          const ny = this.satAxis[axisOffset + 1];
          const nz = this.satAxis[axisOffset + 2];
          const c = partIdxB * 3;
          const depth = this.satAxis[axisOffset + 3] -
            ((px - bodyB.partCenters[c]) * nx +
              (py - bodyB.partCenters[c + 1]) * ny +
              (pz - bodyB.partCenters[c + 2]) * nz);
          if (depth > 0) this.manifold.add(px, py, pz, nx, ny, nz, depth);
          continue;
        }
        if (this.pointInPart(bodyB, partIdxB, px, py, pz, 0)) {
          this.manifold.add(px, py, pz, hit[0], hit[1], hit[2], hit[3]);
        }
      }
    }

    if (!bodyA.shape.hasSpheres) return;
    for (let i = 0; i < partsA.length; i++) {
      const sphereRadius = partsA[i].sphereRadius;
      if (!sphereRadius) continue;
      const c = i * 3;
      const cx = bodyA.partCenters[c];
      const cy = bodyA.partCenters[c + 1];
      const cz = bodyA.partCenters[c + 2];
      const dx = cx - bodyB.pos[0];
      const dy = cy - bodyB.pos[1];
      const dz = cz - bodyB.pos[2];
      if (Math.hypot(dx, dy, dz) > reachB + sphereRadius) continue;
      for (let j = 0; j < partCountB; j++) {
        if (this.pointInPart(bodyB, j, cx, cy, cz, sphereRadius)) {
          this.manifold.add(
            cx - hit[0] * sphereRadius,
            cy - hit[1] * sphereRadius,
            cz - hit[2] * sphereRadius,
            hit[0],
            hit[1],
            hit[2],
            hit[3],
          );
        }
      }
    }
  }

  private insideBox(body: RuntimeBody, partIndex: number, px: number, py: number, pz: number) {
    const rot = body.partRots;
    const o = partIndex * 9;
    const half = body.shape.parts[partIndex].half;
    const c = partIndex * 3;
    const ex = px - body.partCenters[c];
    const ey = py - body.partCenters[c + 1];
    const ez = pz - body.partCenters[c + 2];
    return Math.abs(rot[o] * ex + rot[o + 3] * ey + rot[o + 6] * ez) < half[0] &&
      Math.abs(rot[o + 1] * ex + rot[o + 4] * ey + rot[o + 7] * ez) < half[1] &&
      Math.abs(rot[o + 2] * ex + rot[o + 5] * ey + rot[o + 8] * ez) < half[2];
  }

  private computeBoxSatAxis(
    bodyA: RuntimeBody,
    partIdxA: number,
    bodyB: RuntimeBody,
    partIdxB: number,
    outOffset: number,
  ) {
    const rotA = bodyA.partRots;
    const rotB = bodyB.partRots;
    const oa = partIdxA * 9;
    const ob = partIdxB * 9;
    const ha = bodyA.shape.parts[partIdxA].half;
    const hb = bodyB.shape.parts[partIdxB].half;
    const ca = partIdxA * 3;
    const cb = partIdxB * 3;
    const cx = bodyA.partCenters[ca] - bodyB.partCenters[cb];
    const cy = bodyA.partCenters[ca + 1] - bodyB.partCenters[cb + 1];
    const cz = bodyA.partCenters[ca + 2] - bodyB.partCenters[cb + 2];
    let bestOverlap = Infinity;
    const out = this.satAxis;
    for (let axis = 0; axis < 6; axis++) {
      const rot = axis < 3 ? rotA : rotB;
      const o = axis < 3 ? oa : ob;
      const col = axis % 3;
      const lx = rot[o + col];
      const ly = rot[o + 3 + col];
      const lz = rot[o + 6 + col];
      let ra = 0;
      let rb = 0;
      for (let q = 0; q < 3; q++) {
        ra += ha[q] * Math.abs(lx * rotA[oa + q] + ly * rotA[oa + 3 + q] + lz * rotA[oa + 6 + q]);
        rb += hb[q] * Math.abs(lx * rotB[ob + q] + ly * rotB[ob + 3 + q] + lz * rotB[ob + 6 + q]);
      }
      const dist = cx * lx + cy * ly + cz * lz;
      const overlap = ra + rb - Math.abs(dist);
      if (overlap < bestOverlap - 1e-6) {
        bestOverlap = overlap;
        const sign = dist >= 0 ? 1 : -1;
        out[outOffset] = lx * sign;
        out[outOffset + 1] = ly * sign;
        out[outOffset + 2] = lz * sign;
        out[outOffset + 3] = rb;
      }
    }
  }

  private pointInPart(
    body: RuntimeBody,
    partIndex: number,
    px: number,
    py: number,
    pz: number,
    radius: number,
  ): boolean {
    const part = body.shape.parts[partIndex];
    const rot = body.partRots;
    const o = partIndex * 9;
    const c = partIndex * 3;
    const ex = px - body.partCenters[c];
    const ey = py - body.partCenters[c + 1];
    const ez = pz - body.partCenters[c + 2];
    const lx = rot[o] * ex + rot[o + 3] * ey + rot[o + 6] * ez;
    const ly = rot[o + 1] * ex + rot[o + 4] * ey + rot[o + 7] * ez;
    const lz = rot[o + 2] * ex + rot[o + 5] * ey + rot[o + 8] * ez;
    const hx = part.half[0];
    const hy = part.half[1];
    const hz = part.half[2];
    let nx = 0;
    let ny = 0;
    let nz = 0;
    let depth = 0;

    if (part.sphereRadius) {
      const dist = Math.hypot(lx, ly, lz);
      const reach = part.sphereRadius + radius;
      if (dist >= reach) return false;
      if (dist > 1e-6) {
        nx = lx / dist;
        ny = ly / dist;
        nz = lz / dist;
      } else {
        ny = 1;
      }
      depth = reach - dist;
    } else if (part.kind === Kind.Box) {
      if (radius) {
        const qx = Math.max(-hx, Math.min(hx, lx));
        const qy = Math.max(-hy, Math.min(hy, ly));
        const qz = Math.max(-hz, Math.min(hz, lz));
        const dx = lx - qx;
        const dy = ly - qy;
        const dz = lz - qz;
        const dist = Math.hypot(dx, dy, dz);
        if (dist >= radius) return false;
        if (dist > 1e-6) {
          nx = dx / dist;
          ny = dy / dist;
          nz = dz / dist;
          depth = radius - dist;
        } else {
          return this.writeBoxFaceExit(hx, hy, hz, lx, ly, lz, radius, rot, o);
        }
      } else {
        if (Math.abs(lx) >= hx || Math.abs(ly) >= hy || Math.abs(lz) >= hz) return false;
        return this.writeBoxFaceExit(hx, hy, hz, lx, ly, lz, 0, rot, o);
      }
    } else if (part.kind === Kind.Ellipsoid) {
      const ax = hx + radius;
      const ay = hy + radius;
      const az = hz + radius;
      const normDist = Math.hypot(lx / ax, ly / ay, lz / az);
      if (normDist >= 1) return false;
      const gx = lx / (ax * ax);
      const gy = ly / (ay * ay);
      const gz = lz / (az * az);
      const gradLen = Math.hypot(gx, gy, gz);
      if (gradLen > 1e-9) {
        nx = gx / gradLen;
        ny = gy / gradLen;
        nz = gz / gradLen;
      } else {
        ny = 1;
      }
      depth = (1 - normDist) * Math.min(ax, ay, az);
    } else {
      const isCone = part.kind === Kind.Cone;
      const ay = hy + radius;
      if (Math.abs(ly) >= ay) return false;
      const taper = isCone ? Math.max(0, (hy - ly) / (2 * hy)) : 1;
      const ax = hx * taper + radius;
      const az = hz * taper + radius;
      const radialNorm = Math.hypot(lx / Math.max(1e-6, ax), lz / Math.max(1e-6, az));
      if (radialNorm >= 1) return false;
      const sideDepth = (1 - radialNorm) * Math.min(ax, az);
      const capDepth = ay - Math.abs(ly);
      if (capDepth < sideDepth) {
        ny = ly >= 0 ? 1 : -1;
        depth = capDepth;
      } else {
        const radialLen = Math.hypot(lx, lz);
        const ux = radialLen > 1e-6 ? lx / radialLen : 1;
        const uz = radialLen > 1e-6 ? lz / radialLen : 0;
        if (isCone) {
          const minRadius = Math.min(hx, hz);
          const slopeLen = Math.hypot(2 * hy, minRadius);
          nx = (ux * 2 * hy) / slopeLen;
          nz = (uz * 2 * hy) / slopeLen;
          ny = minRadius / slopeLen;
        } else {
          nx = ux;
          nz = uz;
        }
        depth = sideDepth;
      }
    }

    const hit = this.hitNormalDepth;
    hit[0] = rot[o] * nx + rot[o + 1] * ny + rot[o + 2] * nz;
    hit[1] = rot[o + 3] * nx + rot[o + 4] * ny + rot[o + 5] * nz;
    hit[2] = rot[o + 6] * nx + rot[o + 7] * ny + rot[o + 8] * nz;
    hit[3] = depth;
    return true;
  }

  private writeBoxFaceExit(
    hx: number,
    hy: number,
    hz: number,
    lx: number,
    ly: number,
    lz: number,
    radius: number,
    rot: Float64Array,
    o: number,
  ): boolean {
    const dx = hx - Math.abs(lx);
    const dy = hy - Math.abs(ly);
    const dz = hz - Math.abs(lz);
    let nx = 0;
    let ny = 0;
    let nz = 0;
    let depth: number;
    if (dy <= dx && dy <= dz) {
      ny = ly >= 0 ? 1 : -1;
      depth = dy;
    } else if (dx <= dz) {
      nx = lx >= 0 ? 1 : -1;
      depth = dx;
    } else {
      nz = lz >= 0 ? 1 : -1;
      depth = dz;
    }
    const hit = this.hitNormalDepth;
    hit[0] = rot[o] * nx + rot[o + 1] * ny + rot[o + 2] * nz;
    hit[1] = rot[o + 3] * nx + rot[o + 4] * ny + rot[o + 5] * nz;
    hit[2] = rot[o + 6] * nx + rot[o + 7] * ny + rot[o + 8] * nz;
    hit[3] = depth + radius;
    return true;
  }
}

import {
  CONTACT_APPROACH,
  CONTACT_BIAS,
  CONTACT_CAP,
  CONTACT_DEPTH,
  CONTACT_DIR,
  CONTACT_KV,
  CONTACT_MU,
  CONTACT_NX,
  CONTACT_PX,
  CONTACT_STRIDE,
  type ContactBuffer,
  JACOBIAN_STRIDE,
  ROW_IA,
  ROW_IB,
  ROW_IMP,
  ROW_MASS,
  ROW_RA,
  ROW_RB,
} from "./physics_broadphase.ts";
import {
  type Assembly,
  type BodyState,
  type Hit,
  type JointDef,
  type JointState,
  MOTOR_TORQUE,
  type Mover,
  type RuntimeBody,
  SERVO_TORQUE,
} from "./physics_shapes.ts";

const SLOP = 0.01;
const BAUMGARTE = 0.3;
const JOINT_BAUMGARTE = 0.4;
const MAX_CORRECTION = 2;
const RESTITUTION = 0.2;
const BOUNCE_SPEED = 1.5;
const WAKE_SPEED = 0.25;
const SERVO_SPEED = 1.6;
const SERVO_GAIN = 5;
const JOINT_FRICTION = 0.02;
const AXLE_FRICTION = 0.15;
const LIMIT_MARGIN = 0.05;

const JOINT_ROW_STRIDE = 20;
const ROW_JL = 0;
const ROW_JA = 3;
const ROW_JB = 6;
const ROW_MA = 9;
const ROW_MB = 12;
const ROW_JM = 15;
const ROW_JBIAS = 16;
const ROW_JLO = 17;
const ROW_JHI = 18;
const ROW_JACC = 19;

const clampCorrection = (gain: number, error: number) =>
  Math.max(-MAX_CORRECTION, Math.min(MAX_CORRECTION, -gain * error));

const limitStopVelocity = (gap: number, h: number) =>
  gap < 0 ? (-gap * JOINT_BAUMGARTE) / h : -gap / h;

class JointRowBuffer {
  count = 0;
  capacity = 0;
  data = new Float64Array(0);
  indexA = new Int32Array(0);
  indexB = new Int32Array(0);

  ensure(needed: number) {
    if (needed <= this.capacity) return;
    this.capacity = Math.max(needed, this.capacity * 2, 64);
    const grownData = new Float64Array(this.capacity * JOINT_ROW_STRIDE);
    grownData.set(this.data);
    this.data = grownData;
    const grownA = new Int32Array(this.capacity);
    const grownB = new Int32Array(this.capacity);
    grownA.set(this.indexA);
    grownB.set(this.indexB);
    this.indexA = grownA;
    this.indexB = grownB;
  }
}

export class ConstraintSolver {
  private rows = new JointRowBuffer();
  private velocities = new Float64Array(0);
  private invMasses = new Float64Array(0);
  private contactBodyA = new Int32Array(0);
  private contactBodyB = new Int32Array(0);
  private basisDirs = new Float64Array(9);
  private jointGeom = new Float64Array(12);
  private moverPeakMomentum = new Float64Array(0);

  constructor(private readonly contacts: ContactBuffer) {}

  resetMovers(moverCount: number) {
    if (this.moverPeakMomentum.length < moverCount) {
      this.moverPeakMomentum = new Float64Array(moverCount);
    }
    this.moverPeakMomentum.fill(0, 0, moverCount);
  }

  prepare(
    awake: RuntimeBody[],
    jointed: RuntimeBody[],
    movers: Mover[],
    h: number,
    assemblyOf: (design: number) => Assembly | null,
    wakeBody: (body: BodyState) => void,
  ): boolean {
    const contacts = this.contacts;
    const data = contacts.data;
    const awakeCount = awake.length;
    if (this.invMasses.length < awakeCount) {
      this.velocities = new Float64Array(awakeCount * 6);
      this.invMasses = new Float64Array(awakeCount);
    }
    const velocities = this.velocities;
    const invMasses = this.invMasses;
    for (let i = 0; i < awakeCount; i++) {
      const rt = awake[i];
      rt.solverIndex = i;
      const vBase = i * 6;
      velocities[vBase] = rt.vel[0];
      velocities[vBase + 1] = rt.vel[1];
      velocities[vBase + 2] = rt.vel[2];
      velocities[vBase + 3] = rt.spin[0];
      velocities[vBase + 4] = rt.spin[1];
      velocities[vBase + 5] = rt.spin[2];
      invMasses[i] = rt.invMass;
    }
    if (this.contactBodyA.length < contacts.count) {
      this.contactBodyA = new Int32Array(contacts.capacity);
      this.contactBodyB = new Int32Array(contacts.capacity);
    }

    let hasDynamicPairs = false;
    const dirs = this.basisDirs;
    for (let k = 0; k < contacts.count; k++) {
      const base = k * CONTACT_STRIDE;
      const bodyA = contacts.bodyA[k];
      const bodyB = contacts.bodyB[k];
      this.contactBodyA[k] = bodyA.solverIndex;
      this.contactBodyB[k] = bodyB?.dynamic ? bodyB.solverIndex : -1;
      bodyA.contact = true;
      if (bodyB?.dynamic) {
        bodyB.contact = true;
        hasDynamicPairs = true;
      }
      const nx = data[base + CONTACT_NX];
      const ny = data[base + CONTACT_NX + 1];
      const nz = data[base + CONTACT_NX + 2];
      const rax = data[base + CONTACT_PX] - bodyA.pos[0];
      const ray = data[base + CONTACT_PX + 1] - bodyA.pos[1];
      const raz = data[base + CONTACT_PX + 2] - bodyA.pos[2];
      const rbx = bodyB ? data[base + CONTACT_PX] - bodyB.pos[0] : 0;
      const rby = bodyB ? data[base + CONTACT_PX + 1] - bodyB.pos[1] : 0;
      const rbz = bodyB ? data[base + CONTACT_PX + 2] - bodyB.pos[2] : 0;

      let t1x: number;
      let t1y: number;
      let t1z: number;
      if (Math.abs(nx) < 0.57) {
        t1x = 0;
        t1y = nz;
        t1z = -ny;
      } else {
        t1x = -nz;
        t1y = 0;
        t1z = nx;
      }
      const len = Math.hypot(t1x, t1y, t1z);
      t1x /= len;
      t1y /= len;
      t1z /= len;
      const t2x = ny * t1z - nz * t1y;
      const t2y = nz * t1x - nx * t1z;
      const t2z = nx * t1y - ny * t1x;
      dirs[0] = nx;
      dirs[1] = ny;
      dirs[2] = nz;
      dirs[3] = t1x;
      dirs[4] = t1y;
      dirs[5] = t1z;
      dirs[6] = t2x;
      dirs[7] = t2y;
      dirs[8] = t2z;

      const bIsDynamic = this.contactBodyB[k] >= 0;
      const invIa = bodyA.invIw;
      const invIb = bIsDynamic ? bodyB!.invIw : null;
      for (let d = 0; d < 3; d++) {
        const dx = dirs[d * 3];
        const dy = dirs[d * 3 + 1];
        const dz = dirs[d * 3 + 2];
        const row = base + CONTACT_DIR + d * JACOBIAN_STRIDE;
        data[row] = dx;
        data[row + 1] = dy;
        data[row + 2] = dz;
        const ax = ray * dz - raz * dy;
        const ay = raz * dx - rax * dz;
        const az = rax * dy - ray * dx;
        const bx = rby * dz - rbz * dy;
        const by = rbz * dx - rbx * dz;
        const bz = rbx * dy - rby * dx;
        data[row + ROW_RA] = ax;
        data[row + ROW_RA + 1] = ay;
        data[row + ROW_RA + 2] = az;
        data[row + ROW_RB] = bx;
        data[row + ROW_RB + 1] = by;
        data[row + ROW_RB + 2] = bz;
        const iax = invIa[0] * ax + invIa[1] * ay + invIa[2] * az;
        const iay = invIa[3] * ax + invIa[4] * ay + invIa[5] * az;
        const iaz = invIa[6] * ax + invIa[7] * ay + invIa[8] * az;
        data[row + ROW_IA] = iax;
        data[row + ROW_IA + 1] = iay;
        data[row + ROW_IA + 2] = iaz;
        let denom = bodyA.invMass + ax * iax + ay * iay + az * iaz;
        if (invIb) {
          const ibx = invIb[0] * bx + invIb[1] * by + invIb[2] * bz;
          const iby = invIb[3] * bx + invIb[4] * by + invIb[5] * bz;
          const ibz = invIb[6] * bx + invIb[7] * by + invIb[8] * bz;
          data[row + ROW_IB] = ibx;
          data[row + ROW_IB + 1] = iby;
          data[row + ROW_IB + 2] = ibz;
          denom += bodyB!.invMass + bx * ibx + by * iby + bz * ibz;
        } else {
          data[row + ROW_IB] = 0;
          data[row + ROW_IB + 1] = 0;
          data[row + ROW_IB + 2] = 0;
        }
        data[row + ROW_MASS] = denom > 0 ? 1 / denom : 0;
        data[row + ROW_IMP] = 0;
      }

      const vn = this.relativeVelocity(k, base + CONTACT_DIR);
      data[base + CONTACT_APPROACH] = -(
        vn +
        data[base + CONTACT_KV] * nx +
        data[base + CONTACT_KV + 1] * ny +
        data[base + CONTACT_KV + 2] * nz
      );
      let bias = Math.min(
        MAX_CORRECTION,
        (BAUMGARTE / h) * Math.max(0, data[base + CONTACT_DEPTH] - SLOP),
      );
      if (vn < -BOUNCE_SPEED) bias = Math.max(bias, -RESTITUTION * vn);
      data[base + CONTACT_BIAS] = bias;
      if (contacts.mover[k] >= 0) {
        data[base + CONTACT_CAP] = movers[contacts.mover[k]].shove * h;
      }
      if (
        bodyB && !bodyB.dynamic && bodyB.body.asleep &&
        (-vn > WAKE_SPEED || Math.hypot(bodyA.vel[0], bodyA.vel[1], bodyA.vel[2]) > WAKE_SPEED)
      ) {
        wakeBody(bodyB.body);
      }
      if (contacts.mover[k] < 0 && -vn > bodyA.impact) bodyA.impact = -vn;
    }

    this.prepareJoints(jointed, h, assemblyOf);
    return hasDynamicPairs || this.rows.count > 0;
  }

  solveIteration() {
    if (this.rows.count) this.solveJoints();
    const contacts = this.contacts;
    const data = contacts.data;
    const velocities = this.velocities;
    const invMasses = this.invMasses;
    for (let k = 0; k < contacts.count; k++) {
      const base = k * CONTACT_STRIDE;
      const normalRow = base + CONTACT_DIR;
      const idxA = this.contactBodyA[k];
      const idxB = this.contactBodyB[k];
      const a6 = idxA * 6;
      const b6 = idxB * 6;
      let avx = velocities[a6];
      let avy = velocities[a6 + 1];
      let avz = velocities[a6 + 2];
      let awx = velocities[a6 + 3];
      let awy = velocities[a6 + 4];
      let awz = velocities[a6 + 5];
      let bvx = 0;
      let bvy = 0;
      let bvz = 0;
      let bwx = 0;
      let bwy = 0;
      let bwz = 0;
      if (idxB >= 0) {
        bvx = velocities[b6];
        bvy = velocities[b6 + 1];
        bvz = velocities[b6 + 2];
        bwx = velocities[b6 + 3];
        bwy = velocities[b6 + 4];
        bwz = velocities[b6 + 5];
      }
      const kv = base + CONTACT_KV;
      const kvx = data[kv];
      const kvy = data[kv + 1];
      const kvz = data[kv + 2];
      const cap = data[base + CONTACT_CAP];
      const bias = data[base + CONTACT_BIAS];
      const mu = data[base + CONTACT_MU];
      const ma = invMasses[idxA];
      const mb = idxB >= 0 ? invMasses[idxB] : 0;
      let frictionLimit = 0;

      for (let d = 0; d < 3; d++) {
        const row = normalRow + d * JACOBIAN_STRIDE;
        const dx = data[row];
        const dy = data[row + 1];
        const dz = data[row + 2];
        let vn = dx * avx + dy * avy + dz * avz +
          data[row + ROW_RA] * awx + data[row + ROW_RA + 1] * awy + data[row + ROW_RA + 2] * awz;
        if (idxB >= 0) {
          vn -= dx * bvx + dy * bvy + dz * bvz +
            data[row + ROW_RB] * bwx + data[row + ROW_RB + 1] * bwy + data[row + ROW_RB + 2] * bwz;
        }
        vn -= dx * kvx + dy * kvy + dz * kvz;
        const previous = data[row + ROW_IMP];
        let next: number;
        if (d === 0) {
          next = Math.min(cap, Math.max(0, previous + data[row + ROW_MASS] * (bias - vn)));
          frictionLimit = mu * next;
        } else {
          next = Math.max(
            -frictionLimit,
            Math.min(frictionLimit, previous - data[row + ROW_MASS] * vn),
          );
        }
        data[row + ROW_IMP] = next;
        const deltaImpulse = next - previous;
        if (!deltaImpulse) continue;
        const linA = ma * deltaImpulse;
        avx += dx * linA;
        avy += dy * linA;
        avz += dz * linA;
        awx += data[row + ROW_IA] * deltaImpulse;
        awy += data[row + ROW_IA + 1] * deltaImpulse;
        awz += data[row + ROW_IA + 2] * deltaImpulse;
        if (idxB < 0) continue;
        const linB = mb * deltaImpulse;
        bvx -= dx * linB;
        bvy -= dy * linB;
        bvz -= dz * linB;
        bwx -= data[row + ROW_IB] * deltaImpulse;
        bwy -= data[row + ROW_IB + 1] * deltaImpulse;
        bwz -= data[row + ROW_IB + 2] * deltaImpulse;
      }

      velocities[a6] = avx;
      velocities[a6 + 1] = avy;
      velocities[a6 + 2] = avz;
      velocities[a6 + 3] = awx;
      velocities[a6 + 4] = awy;
      velocities[a6 + 5] = awz;
      if (idxB >= 0) {
        velocities[b6] = bvx;
        velocities[b6 + 1] = bvy;
        velocities[b6 + 2] = bvz;
        velocities[b6 + 3] = bwx;
        velocities[b6 + 4] = bwy;
        velocities[b6 + 5] = bwz;
      }
    }
  }

  unload(awake: RuntimeBody[]) {
    const velocities = this.velocities;
    for (const rt of awake) {
      const base = rt.solverIndex * 6;
      rt.vel[0] = velocities[base];
      rt.vel[1] = velocities[base + 1];
      rt.vel[2] = velocities[base + 2];
      rt.spin[0] = velocities[base + 3];
      rt.spin[1] = velocities[base + 4];
      rt.spin[2] = velocities[base + 5];
    }
  }

  reportHits(hits: Hit[]) {
    const contacts = this.contacts;
    const data = contacts.data;
    for (let k = 0; k < contacts.count; k++) {
      const moverIndex = contacts.mover[k];
      if (moverIndex < 0) continue;
      const base = k * CONTACT_STRIDE;
      const bodyA = contacts.bodyA[k];
      const speed = data[base + CONTACT_APPROACH];
      if (speed <= 0) continue;
      const momentum = speed * bodyA.shape.mass;
      if (momentum <= this.moverPeakMomentum[moverIndex]) continue;
      this.moverPeakMomentum[moverIndex] = momentum;
      const nx = -data[base + CONTACT_NX];
      const nz = -data[base + CONTACT_NX + 2];
      const len = Math.hypot(nx, nz) || 1;
      let hit = hits.find((entry) => entry.mover === moverIndex);
      if (!hit) {
        hit = {
          body: bodyA.body,
          piece: 0,
          mover: moverIndex,
          speed,
          momentum,
          nx: 0,
          nz: 0,
        };
        hits.push(hit);
      }
      hit.body = bodyA.body;
      hit.piece = bodyA.piece;
      hit.speed = speed;
      hit.momentum = momentum;
      hit.nx = nx / len;
      hit.nz = nz / len;
    }
  }

  private relativeVelocity(contactIndex: number, row: number): number {
    const data = this.contacts.data;
    const velocities = this.velocities;
    const a6 = this.contactBodyA[contactIndex] * 6;
    const idxB = this.contactBodyB[contactIndex];
    let rel = data[row] * velocities[a6] +
      data[row + 1] * velocities[a6 + 1] +
      data[row + 2] * velocities[a6 + 2] +
      data[row + ROW_RA] * velocities[a6 + 3] +
      data[row + ROW_RA + 1] * velocities[a6 + 4] +
      data[row + ROW_RA + 2] * velocities[a6 + 5];
    if (idxB >= 0) {
      const b6 = idxB * 6;
      rel -= data[row] * velocities[b6] +
        data[row + 1] * velocities[b6 + 1] +
        data[row + 2] * velocities[b6 + 2] +
        data[row + ROW_RB] * velocities[b6 + 3] +
        data[row + ROW_RB + 1] * velocities[b6 + 4] +
        data[row + ROW_RB + 2] * velocities[b6 + 5];
    }
    const kv = contactIndex * CONTACT_STRIDE + CONTACT_KV;
    return rel -
      (data[row] * data[kv] + data[row + 1] * data[kv + 1] + data[row + 2] * data[kv + 2]);
  }

  private prepareJoints(
    jointed: RuntimeBody[],
    h: number,
    assemblyOf: (design: number) => Assembly | null,
  ) {
    this.rows.count = 0;
    for (const root of jointed) {
      const body = root.body;
      const assembly = assemblyOf(body.design)!;
      const group = root.group;
      for (let i = 0; i < assembly.joints.length; i++) {
        const joint = assembly.joints[i];
        const bodyA = group[joint.a];
        const bodyB = group[joint.b];
        if (!bodyA || !bodyB || (!bodyA.dynamic && !bodyB.dynamic)) continue;
        this.prepareJoint(bodyA, bodyB, joint, body.joints![i], h);
      }
    }
  }

  private prepareJoint(
    bodyA: RuntimeBody,
    bodyB: RuntimeBody,
    joint: JointDef,
    state: JointState,
    h: number,
  ) {
    const rotA = bodyA.rot;
    const rotB = bodyB.rot;
    const comA = bodyA.shape.com;
    const comB = bodyB.shape.com;
    const anchor = joint.anchor;
    const geom = this.jointGeom;

    const ax = anchor[0] - comA[0];
    const ay = anchor[1] - comA[1];
    const az = anchor[2] - comA[2];
    const rax = geom[0] = rotA[0] * ax + rotA[1] * ay + rotA[2] * az;
    const ray = geom[1] = rotA[3] * ax + rotA[4] * ay + rotA[5] * az;
    const raz = geom[2] = rotA[6] * ax + rotA[7] * ay + rotA[8] * az;

    const bx = anchor[0] - comB[0];
    const by = anchor[1] - comB[1];
    const bz = anchor[2] - comB[2];
    const rbx = geom[3] = rotB[0] * bx + rotB[1] * by + rotB[2] * bz;
    const rby = geom[4] = rotB[3] * bx + rotB[4] * by + rotB[5] * bz;
    const rbz = geom[5] = rotB[6] * bx + rotB[7] * by + rotB[8] * bz;

    const ex = geom[6] = bodyA.pos[0] + rax - bodyB.pos[0] - rbx;
    const ey = geom[7] = bodyA.pos[1] + ray - bodyB.pos[1] - rby;
    const ez = geom[8] = bodyA.pos[2] + raz - bodyB.pos[2] - rbz;

    const axis = joint.axis;
    const ux = geom[9] = rotA[0] * axis[0] + rotA[1] * axis[1] + rotA[2] * axis[2];
    const uy = geom[10] = rotA[3] * axis[0] + rotA[4] * axis[1] + rotA[5] * axis[2];
    const uz = geom[11] = rotA[6] * axis[0] + rotA[7] * axis[1] + rotA[8] * axis[2];

    const qa = bodyA.quat;
    const qb = bodyB.quat;
    const pw = qb[3];
    const px = qb[0];
    const py = qb[1];
    const pz = qb[2];
    const sx = -qa[0];
    const sy = -qa[1];
    const sz = -qa[2];
    const sw = qa[3];
    let qx = pw * sx + px * sw + py * sz - pz * sy;
    let qy = pw * sy - px * sz + py * sw + pz * sx;
    let qz = pw * sz + px * sy - py * sx + pz * sw;
    let qw = pw * sw - px * sx - py * sy - pz * sz;
    if (qw < 0) {
      qx = -qx;
      qy = -qy;
      qz = -qz;
      qw = -qw;
    }

    let t1x: number;
    let t1y: number;
    let t1z: number;
    if (Math.abs(ux) < 0.57) {
      t1x = 0;
      t1y = uz;
      t1z = -uy;
    } else {
      t1x = -uz;
      t1y = 0;
      t1z = ux;
    }
    const len = Math.hypot(t1x, t1y, t1z);
    t1x /= len;
    t1y /= len;
    t1z /= len;
    const t2x = uy * t1z - uz * t1y;
    const t2y = uz * t1x - ux * t1z;
    const t2z = ux * t1y - uy * t1x;

    const baumgarte = JOINT_BAUMGARTE / h;
    const isLinear = joint.kind === "slider" || joint.kind === "spring";
    let coordinate: number;
    if (isLinear) {
      this.addPointRow(bodyA, bodyB, baumgarte, t1x, t1y, t1z);
      this.addPointRow(bodyA, bodyB, baumgarte, t2x, t2y, t2z);
      this.addTurnRow(
        bodyA,
        bodyB,
        1,
        0,
        0,
        -clampCorrection(baumgarte, 2 * qx),
        -Infinity,
        Infinity,
      );
      this.addTurnRow(
        bodyA,
        bodyB,
        0,
        1,
        0,
        -clampCorrection(baumgarte, 2 * qy),
        -Infinity,
        Infinity,
      );
      this.addTurnRow(
        bodyA,
        bodyB,
        0,
        0,
        1,
        -clampCorrection(baumgarte, 2 * qz),
        -Infinity,
        Infinity,
      );
      coordinate = -(ux * ex + uy * ey + uz * ez);
    } else {
      this.addPointRow(bodyA, bodyB, baumgarte, 1, 0, 0);
      this.addPointRow(bodyA, bodyB, baumgarte, 0, 1, 0);
      this.addPointRow(bodyA, bodyB, baumgarte, 0, 0, 1);
      const ubx = rotB[0] * axis[0] + rotB[1] * axis[1] + rotB[2] * axis[2];
      const uby = rotB[3] * axis[0] + rotB[4] * axis[1] + rotB[5] * axis[2];
      const ubz = rotB[6] * axis[0] + rotB[7] * axis[1] + rotB[8] * axis[2];
      const cx = uby * uz - ubz * uy;
      const cy = ubz * ux - ubx * uz;
      const cz = ubx * uy - uby * ux;
      this.addTurnRow(
        bodyA,
        bodyB,
        t1x,
        t1y,
        t1z,
        clampCorrection(baumgarte, t1x * cx + t1y * cy + t1z * cz),
        -Infinity,
        Infinity,
      );
      this.addTurnRow(
        bodyA,
        bodyB,
        t2x,
        t2y,
        t2z,
        clampCorrection(baumgarte, t2x * cx + t2y * cy + t2z * cz),
        -Infinity,
        Infinity,
      );
      coordinate = 2 * Math.atan2(qx * ux + qy * uy + qz * uz, qw);
      if (coordinate > Math.PI) coordinate -= 2 * Math.PI;
    }
    state.at = coordinate;

    if (joint.kind === "spring") {
      const rest = joint.limits ? (joint.limits[0] + joint.limits[1]) / 2 : 0;
      const targetSpeed = Math.max(-2.5, Math.min(2.5, (rest - coordinate) * 5.0));
      this.addAxisRow(bodyA, bodyB, true, 1, targetSpeed, -0.35 * h, 0.35 * h);
    }
    const limits = joint.limits;
    if (limits) {
      if (coordinate < limits[0] + LIMIT_MARGIN) {
        this.addAxisRow(
          bodyA,
          bodyB,
          isLinear,
          1,
          limitStopVelocity(coordinate - limits[0], h),
          0,
          Infinity,
        );
      }
      if (coordinate > limits[1] - LIMIT_MARGIN) {
        this.addAxisRow(
          bodyA,
          bodyB,
          isLinear,
          -1,
          limitStopVelocity(limits[1] - coordinate, h),
          0,
          Infinity,
        );
      }
      const target = Math.max(limits[0], Math.min(limits[1], state.target ?? 0));
      const servoSpeed = Math.max(
        -SERVO_SPEED,
        Math.min(SERVO_SPEED, SERVO_GAIN * (target - coordinate)),
      );
      this.addAxisRow(bodyA, bodyB, isLinear, 1, servoSpeed, -SERVO_TORQUE * h, SERVO_TORQUE * h);
    } else if (joint.kind === "motor" && state.on) {
      this.addAxisRow(bodyA, bodyB, false, 1, joint.speed, -MOTOR_TORQUE * h, MOTOR_TORQUE * h);
    } else if (!isLinear) {
      const friction = (joint.kind === "hinge" ? JOINT_FRICTION : AXLE_FRICTION) * h;
      this.addAxisRow(bodyA, bodyB, false, 1, 0, -friction, friction);
    }
  }

  private addPointRow(
    bodyA: RuntimeBody,
    bodyB: RuntimeBody,
    gain: number,
    dx: number,
    dy: number,
    dz: number,
  ) {
    const g = this.jointGeom;
    this.addRow(
      bodyA,
      bodyB,
      dx,
      dy,
      dz,
      g[1] * dz - g[2] * dy,
      g[2] * dx - g[0] * dz,
      g[0] * dy - g[1] * dx,
      -(g[4] * dz - g[5] * dy),
      -(g[5] * dx - g[3] * dz),
      -(g[3] * dy - g[4] * dx),
      clampCorrection(gain, g[6] * dx + g[7] * dy + g[8] * dz),
      -Infinity,
      Infinity,
    );
  }

  private addTurnRow(
    bodyA: RuntimeBody,
    bodyB: RuntimeBody,
    dx: number,
    dy: number,
    dz: number,
    bias: number,
    lo: number,
    hi: number,
  ) {
    this.addRow(bodyA, bodyB, 0, 0, 0, dx, dy, dz, -dx, -dy, -dz, bias, lo, hi);
  }

  private addAxisRow(
    bodyA: RuntimeBody,
    bodyB: RuntimeBody,
    isLinear: boolean,
    sign: number,
    bias: number,
    lo: number,
    hi: number,
  ) {
    const g = this.jointGeom;
    const ux = g[9] * sign;
    const uy = g[10] * sign;
    const uz = g[11] * sign;
    if (!isLinear) {
      this.addRow(bodyA, bodyB, 0, 0, 0, -ux, -uy, -uz, ux, uy, uz, bias, lo, hi);
      return;
    }
    this.addRow(
      bodyA,
      bodyB,
      -ux,
      -uy,
      -uz,
      -(g[1] * uz - g[2] * uy),
      -(g[2] * ux - g[0] * uz),
      -(g[0] * uy - g[1] * ux),
      g[4] * uz - g[5] * uy,
      g[5] * ux - g[3] * uz,
      g[3] * uy - g[4] * ux,
      bias,
      lo,
      hi,
    );
  }

  private addRow(
    bodyA: RuntimeBody,
    bodyB: RuntimeBody,
    lx: number,
    ly: number,
    lz: number,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    bias: number,
    lo: number,
    hi: number,
  ) {
    const rows = this.rows;
    rows.ensure(rows.count + 1);
    const slot = rows.count++;
    const base = slot * JOINT_ROW_STRIDE;
    const data = rows.data;
    rows.indexA[slot] = bodyA.dynamic ? bodyA.solverIndex : -1;
    rows.indexB[slot] = bodyB.dynamic ? bodyB.solverIndex : -1;
    data[base + ROW_JL] = lx;
    data[base + ROW_JL + 1] = ly;
    data[base + ROW_JL + 2] = lz;
    data[base + ROW_JA] = ax;
    data[base + ROW_JA + 1] = ay;
    data[base + ROW_JA + 2] = az;
    data[base + ROW_JB] = bx;
    data[base + ROW_JB + 1] = by;
    data[base + ROW_JB + 2] = bz;
    let denom = (lx * lx + ly * ly + lz * lz) *
      ((bodyA.dynamic ? bodyA.invMass : 0) + (bodyB.dynamic ? bodyB.invMass : 0));
    if (bodyA.dynamic) {
      const invI = bodyA.invIw;
      const ix = invI[0] * ax + invI[1] * ay + invI[2] * az;
      const iy = invI[3] * ax + invI[4] * ay + invI[5] * az;
      const iz = invI[6] * ax + invI[7] * ay + invI[8] * az;
      data[base + ROW_MA] = ix;
      data[base + ROW_MA + 1] = iy;
      data[base + ROW_MA + 2] = iz;
      denom += ax * ix + ay * iy + az * iz;
    } else {
      data[base + ROW_MA] = 0;
      data[base + ROW_MA + 1] = 0;
      data[base + ROW_MA + 2] = 0;
    }
    if (bodyB.dynamic) {
      const invI = bodyB.invIw;
      const ix = invI[0] * bx + invI[1] * by + invI[2] * bz;
      const iy = invI[3] * bx + invI[4] * by + invI[5] * bz;
      const iz = invI[6] * bx + invI[7] * by + invI[8] * bz;
      data[base + ROW_MB] = ix;
      data[base + ROW_MB + 1] = iy;
      data[base + ROW_MB + 2] = iz;
      denom += bx * ix + by * iy + bz * iz;
    } else {
      data[base + ROW_MB] = 0;
      data[base + ROW_MB + 1] = 0;
      data[base + ROW_MB + 2] = 0;
    }
    data[base + ROW_JM] = denom > 1e-12 ? 1 / denom : 0;
    data[base + ROW_JBIAS] = bias;
    data[base + ROW_JLO] = lo;
    data[base + ROW_JHI] = hi;
    data[base + ROW_JACC] = 0;
  }

  private solveJoints() {
    const rows = this.rows;
    const data = rows.data;
    const velocities = this.velocities;
    const invMasses = this.invMasses;
    for (let k = 0; k < rows.count; k++) {
      const base = k * JOINT_ROW_STRIDE;
      const idxA = rows.indexA[k];
      const idxB = rows.indexB[k];
      let relVel = 0;
      if (idxA >= 0) {
        const a6 = idxA * 6;
        relVel += data[base + ROW_JL] * velocities[a6] +
          data[base + ROW_JL + 1] * velocities[a6 + 1] +
          data[base + ROW_JL + 2] * velocities[a6 + 2] +
          data[base + ROW_JA] * velocities[a6 + 3] +
          data[base + ROW_JA + 1] * velocities[a6 + 4] +
          data[base + ROW_JA + 2] * velocities[a6 + 5];
      }
      if (idxB >= 0) {
        const b6 = idxB * 6;
        relVel += -(
          data[base + ROW_JL] * velocities[b6] +
          data[base + ROW_JL + 1] * velocities[b6 + 1] +
          data[base + ROW_JL + 2] * velocities[b6 + 2]
        ) +
          data[base + ROW_JB] * velocities[b6 + 3] +
          data[base + ROW_JB + 1] * velocities[b6 + 4] +
          data[base + ROW_JB + 2] * velocities[b6 + 5];
      }
      const previous = data[base + ROW_JACC];
      const next = Math.min(
        data[base + ROW_JHI],
        Math.max(
          data[base + ROW_JLO],
          previous + data[base + ROW_JM] * (data[base + ROW_JBIAS] - relVel),
        ),
      );
      data[base + ROW_JACC] = next;
      const deltaImpulse = next - previous;
      if (!deltaImpulse) continue;
      if (idxA >= 0) {
        const a6 = idxA * 6;
        const lin = invMasses[idxA] * deltaImpulse;
        velocities[a6] += data[base + ROW_JL] * lin;
        velocities[a6 + 1] += data[base + ROW_JL + 1] * lin;
        velocities[a6 + 2] += data[base + ROW_JL + 2] * lin;
        velocities[a6 + 3] += data[base + ROW_MA] * deltaImpulse;
        velocities[a6 + 4] += data[base + ROW_MA + 1] * deltaImpulse;
        velocities[a6 + 5] += data[base + ROW_MA + 2] * deltaImpulse;
      }
      if (idxB >= 0) {
        const b6 = idxB * 6;
        const lin = invMasses[idxB] * deltaImpulse;
        velocities[b6] -= data[base + ROW_JL] * lin;
        velocities[b6 + 1] -= data[base + ROW_JL + 1] * lin;
        velocities[b6 + 2] -= data[base + ROW_JL + 2] * lin;
        velocities[b6 + 3] += data[base + ROW_MB] * deltaImpulse;
        velocities[b6 + 4] += data[base + ROW_MB + 1] * deltaImpulse;
        velocities[b6 + 5] += data[base + ROW_MB + 2] * deltaImpulse;
      }
    }
  }
}

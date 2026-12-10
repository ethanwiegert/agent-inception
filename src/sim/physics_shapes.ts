import {
  type CatalogLookup,
  type DesignContent,
  type JointKind,
  type MaterialContent,
  rigOf,
  shapeOf,
  type Vec3,
} from "./catalog_types.ts";
import { DEG_TO_RAD, invert3, mul3, partAxes, type Quat, quatMatrix } from "./physics_math.ts";

export const GRAVITY = 9.8;
export const SURFACE_DROP = 0.12;
export const LAND_SPEED = 2.5;
export const MOTOR_TORQUE = 12;
export const SERVO_TORQUE = 12;

const SURFACE_SAMPLE_SPACING = 0.7;
const MAX_SURFACE_POINTS = 200;
const SPHERE_ASPECT_TOLERANCE = 1.05;

export const Kind = { Box: 0, Ellipsoid: 1, Cylinder: 2, Cone: 3 } as const;

const SHAPE_KIND_BY_NAME: Record<string, number> = {
  box: Kind.Box,
  sphere: Kind.Ellipsoid,
  cylinder: Kind.Cylinder,
  cone: Kind.Cone,
};

export interface PartShape {
  kind: number;
  center: Float64Array;
  rot: Float64Array;
  half: Float64Array;
  sphereRadius: number;
  sail: boolean;
  volume: number;
}

export interface Shape {
  mass: number;
  invMass: number;
  com: Vec3;
  invI: Float64Array;
  parts: PartShape[];
  points: Float64Array;
  pointPart: Int16Array;
  windArea: number;
  volume: number;
  hasSails: boolean;
  hasSpheres: boolean;
  radius: number;
  box: Float64Array;
  fixed: boolean;
}

export interface PieceState {
  pos: Vec3;
  rot: Quat;
  vel: Vec3;
  spin: Vec3;
}

export interface JointState {
  on?: boolean;
  target?: number;
  at?: number;
}

export interface BodyState {
  id: number;
  design: number;
  pos: Vec3;
  rot: Quat;
  vel: Vec3;
  spin: Vec3;
  asleep: boolean;
  held?: number;
  mover?: string;
  quiet?: boolean;
  force?: number[];
  still?: number;
  air?: number;
  anchor?: Vec3;
  pieces?: PieceState[];
  joints?: JointState[];
}

export type PoseState = Pick<BodyState, "pos" | "rot" | "vel" | "spin">;

export interface JointDef {
  kind: JointKind;
  a: number;
  b: number;
  anchor: Vec3;
  axis: Vec3;
  limits: [number, number] | null;
  speed: number;
  piece: string;
  part: number;
}

export interface Assembly {
  shapes: Shape[];
  joints: JointDef[];
  pieces: string[];
  mass: number;
  movable: boolean;
}

export interface Mover {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  radius: number;
  bottom: number;
  top: number;
  shove: number;
  ignore: number;
}

export interface Hit {
  body: BodyState;
  piece: number;
  mover: number;
  speed: number;
  momentum: number;
  nx: number;
  nz: number;
}

export class RuntimeBody {
  shape!: Shape;
  group: RuntimeBody[] = [];
  poseState: PoseState;
  invMass = 0;
  pos = new Float64Array(3);
  quat = new Float64Array(4);
  vel = new Float64Array(3);
  spin = new Float64Array(3);
  rot = new Float64Array(9);
  invIw = new Float64Array(9);
  worldPoints = new Float64Array(0);
  partCenters = new Float64Array(0);
  partRots = new Float64Array(0);
  halfExtents = new Float64Array(3);
  posed = false;
  dynamic = false;
  impact = 0;
  island: RuntimeBody | null = null;
  queued = false;
  solverIndex = 0;
  settleStamp = 0;
  contact = false;
  startPos = new Float64Array(3);
  startQuat = new Float64Array(4);
  motion = -1;
  allIndex = 0;

  constructor(public body: BodyState, readonly piece: number) {
    this.poseState = body;
  }
}

export function piecePoseOf(body: BodyState, piece: number): PoseState {
  return piece ? body.pieces?.[piece - 1] ?? body : body;
}

export function partVolume(kind: number, hx: number, hy: number, hz: number): number {
  const boxVolume = 8 * hx * hy * hz;
  if (kind === Kind.Box) return boxVolume;
  if (kind === Kind.Ellipsoid) return boxVolume * Math.PI / 6;
  if (kind === Kind.Cylinder) return boxVolume * Math.PI / 4;
  return boxVolume * Math.PI / 12;
}

export function compileShape(catalog: CatalogLookup, design: DesignContent, piece = -1): Shape {
  const rawParts: {
    kind: number;
    at: Vec3;
    half: Vec3;
    rot: Float64Array;
    mass: number;
    volume: number;
    com: Vec3;
    sail: boolean;
  }[] = [];
  let totalMass = 0;
  const com: Vec3 = [0, 0, 0];
  const pieceOf = rigOf(design).pieceOf;
  for (let i = 0; i < design.parts.length; i++) {
    const part = design.parts[i];
    if (piece >= 0 && pieceOf[i] !== piece) continue;
    const kind = SHAPE_KIND_BY_NAME[shapeOf(part.part)] ?? Kind.Box;
    const half: Vec3 = [part.size[0] / 2, part.size[1] / 2, part.size[2] / 2];
    const material = catalog.byName(part.material)?.content as MaterialContent | undefined;
    const volume = partVolume(kind, half[0], half[1], half[2]);
    const mass = Math.max(1e-4, volume * (material?.density ?? 1));
    const rot = partAxes(part.turn, part.tilt);
    const coneOffset = kind === Kind.Cone ? -half[1] / 2 : 0;
    const partCom: Vec3 = [
      part.at[0] + rot[1] * coneOffset,
      part.at[1] + rot[4] * coneOffset,
      part.at[2] + rot[7] * coneOffset,
    ];
    rawParts.push({
      kind,
      at: part.at,
      half,
      rot,
      mass,
      volume,
      com: partCom,
      sail: part.part === "sail",
    });
    totalMass += mass;
    com[0] += partCom[0] * mass;
    com[1] += partCom[1] * mass;
    com[2] += partCom[2] * mass;
  }
  if (!rawParts.length) totalMass = 1;
  for (let k = 0; k < 3; k++) com[k] = rawParts.length ? com[k] / totalMass : 0.5;

  const inertia = new Float64Array(9);
  const localInertia = new Float64Array(9);
  const scratch = new Float64Array(9);
  const rotTranspose = new Float64Array(9);
  const partShapes: PartShape[] = [];
  const rawPoints: number[] = [];
  const mustKeep: boolean[] = [];
  const pointOwners: number[] = [];
  let radius = 0.05;
  let windArea = 0;
  let totalVolume = 0;
  let hasSails = false;
  let hasSpheres = false;

  for (const part of rawParts) {
    const [hx, hy, hz] = part.half;
    const mass = part.mass;
    localInertia.fill(0);
    if (part.kind === Kind.Box) {
      localInertia[0] = (mass / 3) * (hy * hy + hz * hz);
      localInertia[4] = (mass / 3) * (hx * hx + hz * hz);
      localInertia[8] = (mass / 3) * (hx * hx + hy * hy);
    } else if (part.kind === Kind.Ellipsoid) {
      localInertia[0] = (mass / 5) * (hy * hy + hz * hz);
      localInertia[4] = (mass / 5) * (hx * hx + hz * hz);
      localInertia[8] = (mass / 5) * (hx * hx + hy * hy);
    } else if (part.kind === Kind.Cylinder) {
      localInertia[0] = (mass / 4) * hz * hz + (mass / 3) * hy * hy;
      localInertia[4] = (mass / 4) * (hx * hx + hz * hz);
      localInertia[8] = (mass / 4) * hx * hx + (mass / 3) * hy * hy;
    } else {
      localInertia[0] = mass * (0.15 * hz * hz + 0.15 * hy * hy);
      localInertia[4] = mass * 0.15 * (hx * hx + hz * hz);
      localInertia[8] = mass * (0.15 * hx * hx + 0.15 * hy * hy);
    }
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) rotTranspose[i * 3 + j] = part.rot[j * 3 + i];
    }
    mul3(mul3(part.rot, localInertia, scratch), rotTranspose, localInertia);
    const dx = part.com[0] - com[0];
    const dy = part.com[1] - com[1];
    const dz = part.com[2] - com[2];
    const distSq = dx * dx + dy * dy + dz * dz;
    const offset = [dx, dy, dz];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        inertia[i * 3 + j] += localInertia[i * 3 + j] +
          mass * ((i === j ? distSq : 0) - offset[i] * offset[j]);
      }
    }

    totalVolume += part.volume;
    hasSails ||= part.sail;
    windArea += Math.cbrt(part.volume ** 2) * (part.sail ? 4.5 : 1);

    const center = Float64Array.of(
      part.at[0] - com[0],
      part.at[1] - com[1],
      part.at[2] - com[2],
    );
    const isTrueSphere = part.kind === Kind.Ellipsoid &&
      Math.max(hx, hy, hz) < Math.min(hx, hy, hz) * SPHERE_ASPECT_TOLERANCE;
    const sphereRadius = isTrueSphere ? (hx + hy + hz) / 3 : 0;
    if (sphereRadius > 0) hasSpheres = true;

    const partIndex = partShapes.length;
    partShapes.push({
      kind: part.kind,
      center,
      rot: part.rot,
      half: Float64Array.of(hx, hy, hz),
      sphereRadius,
      sail: part.sail,
      volume: part.volume,
    });
    if (sphereRadius > 0) {
      radius = Math.max(radius, Math.hypot(center[0], center[1], center[2]) + sphereRadius);
      continue;
    }
    for (const [lx, ly, lz, extreme] of sampleSurfacePoints(part.kind, hx, hy, hz)) {
      const rot = part.rot;
      const x = center[0] + rot[0] * lx + rot[1] * ly + rot[2] * lz;
      const y = center[1] + rot[3] * lx + rot[4] * ly + rot[5] * lz;
      const z = center[2] + rot[6] * lx + rot[7] * ly + rot[8] * lz;
      rawPoints.push(x, y, z);
      mustKeep.push(extreme);
      pointOwners.push(partIndex);
      radius = Math.max(radius, Math.hypot(x, y, z));
    }
  }

  const [points, pointPart] = thinSurfacePoints(rawPoints, mustKeep, pointOwners);
  const box = new Float64Array(3);
  for (let i = 0; i < points.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const extent = Math.abs(points[i + k]);
      if (extent > box[k]) box[k] = extent;
    }
  }
  for (const part of partShapes) {
    if (!part.sphereRadius) continue;
    for (let k = 0; k < 3; k++) {
      const extent = Math.abs(part.center[k]) + part.sphereRadius;
      if (extent > box[k]) box[k] = extent;
    }
  }

  return {
    mass: totalMass,
    invMass: 1 / totalMass,
    windArea,
    volume: totalVolume,
    hasSails,
    hasSpheres,
    com,
    invI: invert3(inertia, new Float64Array(9)),
    parts: partShapes,
    points,
    pointPart,
    radius,
    box,
    fixed: piece <= 0 && (!!design.blocks || !!design.anchored),
  };
}

export function compileAssembly(catalog: CatalogLookup, design: DesignContent): Assembly {
  const rig = rigOf(design);
  const shapes = rig.pieces.map((_, index) => compileShape(catalog, design, index));
  const joints = rig.joints.map((joint): JointDef => {
    const part = design.parts[joint.part];
    const rot = partAxes(part.turn, part.tilt);
    const limitScale = joint.kind === "hinge" ? DEG_TO_RAD : 1;
    return {
      kind: joint.kind,
      a: joint.a,
      b: joint.b,
      anchor: [...part.at],
      axis: [rot[1], rot[4], rot[7]],
      limits: part.limits ? [part.limits[0] * limitScale, part.limits[1] * limitScale] : null,
      speed: (part.speed ?? 0) * DEG_TO_RAD,
      piece: rig.pieces[joint.b],
      part: joint.part,
    };
  });
  const mass = rig.pieces.length > 1
    ? shapes.reduce((sum, shape) => sum + (shape.parts.length ? shape.mass : 0), 0)
    : shapes[0].mass;
  return {
    shapes,
    joints,
    pieces: rig.pieces,
    mass,
    movable: shapes.some((shape) => !shape.fixed),
  };
}

function asBuiltPiece(body: BodyState): PieceState {
  return {
    pos: [...body.pos],
    rot: [...body.rot],
    vel: [...body.vel],
    spin: [...body.spin],
  };
}

export function ensurePieces(body: BodyState, assembly: Assembly) {
  const extraPieces = assembly.shapes.length - 1;
  if ((body.pieces?.length ?? 0) !== extraPieces) {
    body.pieces = Array.from(
      { length: extraPieces },
      (_, i) => body.pieces?.[i] ?? asBuiltPiece(body),
    );
    if (!extraPieces) delete body.pieces;
  }
  if ((body.joints?.length ?? 0) !== assembly.joints.length) {
    body.joints = assembly.joints.map((_, i) => body.joints?.[i] ?? {});
    if (!assembly.joints.length) delete body.joints;
  }
}

export function foldPieces(body: BodyState) {
  for (const piece of body.pieces ?? []) {
    piece.pos = [...body.pos];
    piece.rot = [...body.rot];
    piece.vel = [...body.vel];
    piece.spin = [...body.spin];
  }
}

function thinSurfacePoints(
  points: number[],
  mustKeep: boolean[],
  owners: number[],
): [Float64Array, Int16Array] {
  const count = mustKeep.length;
  if (count <= MAX_SURFACE_POINTS) return [Float64Array.from(points), Int16Array.from(owners)];
  const required = mustKeep.filter(Boolean).length;
  const stride = Math.max(
    1,
    Math.ceil((count - required) / Math.max(1, MAX_SURFACE_POINTS - required)),
  );
  const keptPoints: number[] = [];
  const keptOwners: number[] = [];
  let optionalIndex = 0;
  for (let i = 0; i < count; i++) {
    if (!mustKeep[i] && optionalIndex++ % stride !== 0) continue;
    keptPoints.push(points[i * 3], points[i * 3 + 1], points[i * 3 + 2]);
    keptOwners.push(owners[i]);
  }
  return [Float64Array.from(keptPoints), Int16Array.from(keptOwners)];
}

function sampleSurfacePoints(
  kind: number,
  hx: number,
  hy: number,
  hz: number,
): [number, number, number, boolean][] {
  const out: [number, number, number, boolean][] = [];
  const segments = (halfSize: number) =>
    Math.min(
      8,
      Math.max(kind === Kind.Box ? 2 : 1, Math.ceil((2 * halfSize) / SURFACE_SAMPLE_SPACING)),
    );
  if (kind === Kind.Box) {
    const nx = segments(hx);
    const ny = segments(hy);
    const nz = segments(hz);
    for (let i = 0; i <= nx; i++) {
      for (let j = 0; j <= ny; j++) {
        for (let k = 0; k <= nz; k++) {
          const boundaryAxes = +(i === 0 || i === nx) + +(j === 0 || j === ny) +
            +(k === 0 || k === nz);
          const onHorizontalFace = j === 0 || j === ny;
          if (!boundaryAxes || (boundaryAxes === 1 && !onHorizontalFace)) continue;
          out.push([
            -hx + (2 * hx * i) / nx,
            -hy + (2 * hy * j) / ny,
            -hz + (2 * hz * k) / nz,
            boundaryAxes === 3 || (boundaryAxes === 1 && onHorizontalFace),
          ]);
        }
      }
    }
    return out;
  }
  if (kind === Kind.Ellipsoid) {
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        for (let k = -1; k <= 1; k++) {
          if (!i && !j && !k) continue;
          const len = Math.hypot(i, j, k);
          out.push([(hx * i) / len, (hy * j) / len, (hz * k) / len, true]);
        }
      }
    }
    return out;
  }
  const around = Math.min(hx, hz) < 0.05 ? 6 : 16;
  const addRing = (y: number, scale: number, isRim: boolean) => {
    for (let i = 0; i < around; i++) {
      const angle = (i / around) * Math.PI * 2;
      out.push([Math.cos(angle) * hx * scale, y, Math.sin(angle) * hz * scale, isRim]);
    }
  };
  if (kind === Kind.Cylinder) {
    const rows = segments(hy);
    for (let j = 0; j <= rows; j++) {
      addRing(-hy + (2 * hy * j) / rows, 1, j === 0 || j === rows);
    }
    out.push([0, -hy, 0, false], [0, hy, 0, false]);
    return out;
  }
  addRing(-hy, 1, true);
  addRing(0, 0.5, false);
  out.push([0, hy, 0, true], [0, -hy, 0, false]);
  return out;
}

export function poseBoxes(
  design: DesignContent,
  pos: Vec3,
  rot: Quat,
  pieces?: PieceState[],
): number[][] {
  const rotations = [quatMatrix(rot, new Float64Array(9))];
  const origins = [pos];
  for (const piece of pieces ?? []) {
    rotations.push(quatMatrix(piece.rot, new Float64Array(9)));
    origins.push(piece.pos);
  }
  const worldAxes = new Float64Array(9);
  const pieceOf = rigOf(design).pieceOf;
  return design.parts.map((part, index) => {
    const pieceIndex = Math.min(pieceOf[index], rotations.length - 1);
    const pieceRot = rotations[pieceIndex];
    const origin = origins[pieceIndex];
    mul3(pieceRot, partAxes(part.turn, part.tilt), worldAxes);
    const hx = part.size[0] / 2;
    const hy = part.size[1] / 2;
    const hz = part.size[2] / 2;
    const cx = origin[0] + pieceRot[0] * part.at[0] + pieceRot[1] * part.at[1] +
      pieceRot[2] * part.at[2];
    const cy = origin[1] + pieceRot[3] * part.at[0] + pieceRot[4] * part.at[1] +
      pieceRot[5] * part.at[2];
    const cz = origin[2] + pieceRot[6] * part.at[0] + pieceRot[7] * part.at[1] +
      pieceRot[8] * part.at[2];
    const ex = Math.abs(worldAxes[0]) * hx + Math.abs(worldAxes[1]) * hy +
      Math.abs(worldAxes[2]) * hz;
    const ey = Math.abs(worldAxes[3]) * hx + Math.abs(worldAxes[4]) * hy +
      Math.abs(worldAxes[5]) * hz;
    const ez = Math.abs(worldAxes[6]) * hx + Math.abs(worldAxes[7]) * hy +
      Math.abs(worldAxes[8]) * hz;
    return [cx - ex, cx + ex, cy - ey, cy + ey, cz - ez, cz + ez, pieceIndex];
  });
}

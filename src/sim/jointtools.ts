import {
  channelName,
  type DesignContent,
  type DeviceKind,
  deviceKind,
  hasChannel,
  rigOf,
  type Vec3,
} from "./catalog_types.ts";
import { an, face, type Handler, MAX_REACH, num, reach, work } from "./jobs.ts";
import type { WorldObject } from "./objects.ts";
import { GRAVITY, type JointState, SERVO_TORQUE } from "./physics.ts";
import { quatMatrix } from "./physics_math.ts";
import { type Assembly, type JointDef, poseBoxes } from "./physics_shapes.ts";
import { saysWords } from "./rule_schema.ts";
import { channelOf, deviceOn, setDevice } from "./signals.ts";
import type { Sim } from "./sim.ts";
import { type Agent, Anim, type Job } from "./sim_types.ts";
import { TICK_HZ } from "./time.ts";
import { SIGNAL_RANGE } from "./tooltypes.ts";

const RAD_TO_DEG = 180 / Math.PI;
const USE_SEARCH_RADIUS = 2;
const SWING_WAIT_SECONDS = 4;
const TARGET_TOLERANCE = { hinge: 3 / RAD_TO_DEG, slider: 0.03 };

interface FoundJoint {
  o: WorldObject;
  asm: Assembly;
  i: number;
  j: JointDef;
  pin: Vec3;
  d: number;
}

interface FoundDevice {
  o: WorldObject;
  part: number;
  kind: DeviceKind;
  at: Vec3;
  d: number;
}

const capitalize = (text: string) => text[0].toUpperCase() + text.slice(1);
const pieceLabel = (objectName: string, piece: string) =>
  saysWords(objectName, piece) ? `the ${objectName}` : `the ${objectName}'s ${piece}`;
const isUsableJoint = (joint: JointDef) => joint.kind === "motor" || !!joint.limits;

export function pinAt(object: WorldObject, joint: JointDef): Vec3 {
  const pose = joint.a ? object.pieces?.[joint.a - 1] ?? object : object;
  const R = quatMatrix(pose.rot, new Float64Array(9));
  const p = joint.anchor;
  return [
    pose.pos[0] + R[0] * p[0] + R[1] * p[1] + R[2] * p[2],
    pose.pos[1] + R[3] * p[0] + R[4] * p[1] + R[5] * p[2],
    pose.pos[2] + R[6] * p[0] + R[7] * p[1] + R[8] * p[2],
  ];
}

function pieceCenterAt(object: WorldObject, asm: Assembly, pieceIndex: number): Vec3 {
  const pose = pieceIndex ? object.pieces?.[pieceIndex - 1] ?? object : object;
  const R = quatMatrix(pose.rot, new Float64Array(9));
  const c = asm.shapes[pieceIndex].com;
  return [
    pose.pos[0] + R[0] * c[0] + R[1] * c[1] + R[2] * c[2],
    pose.pos[1] + R[3] * c[0] + R[4] * c[1] + R[5] * c[2],
    pose.pos[2] + R[6] * c[0] + R[7] * c[1] + R[8] * c[2],
  ];
}

function jointSweepRadius(asm: Assembly, joint: JointDef): number {
  const shape = asm.shapes[joint.b];
  const anchor = joint.anchor;
  const com = shape.com;
  const axis = joint.axis;
  const isSlider = joint.kind === "slider";
  const radiusFromAxis = (x: number, y: number, z: number) => {
    const dx = com[0] + x - anchor[0];
    const dy = com[1] + y - anchor[1];
    const dz = com[2] + z - anchor[2];
    const along = isSlider ? 0 : dx * axis[0] + dy * axis[1] + dz * axis[2];
    return Math.hypot(dx - along * axis[0], dy - along * axis[1], dz - along * axis[2]);
  };
  let radius = 0.3;
  for (let i = 0; i < shape.points.length; i += 3) {
    radius = Math.max(
      radius,
      radiusFromAxis(shape.points[i], shape.points[i + 1], shape.points[i + 2]),
    );
  }
  for (const part of shape.parts) {
    if (part.sphereRadius) {
      radius = Math.max(
        radius,
        radiusFromAxis(part.center[0], part.center[1], part.center[2]) + part.sphereRadius,
      );
    }
  }
  return radius + (isSlider ? Math.max(-joint.limits![0], joint.limits![1]) : 0);
}

function gravityLoadOnJoint(object: WorldObject, asm: Assembly, joint: JointDef): number {
  const shape = asm.shapes[joint.b];
  const pose = joint.b ? object.pieces?.[joint.b - 1] ?? object : object;
  const R = quatMatrix(pose.rot, new Float64Array(9));
  const axis = joint.axis;
  const weight = shape.mass * GRAVITY;
  const ux = R[0] * axis[0] + R[1] * axis[1] + R[2] * axis[2];
  const uy = R[3] * axis[0] + R[4] * axis[1] + R[5] * axis[2];
  const uz = R[6] * axis[0] + R[7] * axis[1] + R[8] * axis[2];
  if (joint.kind === "slider") return Math.abs(uy) * weight;
  const com = pieceCenterAt(object, asm, joint.b);
  const pin = pinAt(object, joint);
  return Math.abs(((com[2] - pin[2]) * ux - (com[0] - pin[0]) * uz) * weight);
}

function touchesMovingPiece(
  sim: Sim,
  object: WorldObject,
  joint: JointDef,
  x: number,
  y: number,
  z: number,
): boolean {
  const design: DesignContent | null = sim.objects.design(object);
  if (!design) return false;
  const pieceOf = rigOf(design).pieceOf;
  const margin = 0.45;
  return poseBoxes(design, object.pos, object.rot, object.pieces).some((box, i) =>
    pieceOf[i] === joint.b &&
    x > box[0] - margin && x < box[1] + margin &&
    z > box[4] - margin && z < box[5] + margin &&
    y < box[3] && y + 1.75 > box[2]
  );
}

function jointsNear(
  sim: Sim,
  x: number,
  z: number,
  piece: string | null,
  within: number,
): FoundJoint[] {
  const out: FoundJoint[] = [];
  for (const object of sim.objects.list) {
    if (object.held) continue;
    const asm = sim.physics.assembly(object.design);
    if (!asm?.joints.length) continue;
    asm.joints.forEach((joint, i) => {
      if (piece && joint.piece !== piece && !saysWords(joint.piece, piece)) return;
      const pin = pinAt(object, joint);
      const center = pieceCenterAt(object, asm, joint.b);
      const d = Math.min(
        Math.hypot(pin[0] - x - 0.5, pin[2] - z - 0.5),
        Math.hypot(center[0] - x - 0.5, center[2] - z - 0.5),
      );
      if (d <= within) out.push({ o: object, asm, i, j: joint, pin, d });
    });
  }
  return out.sort((a, b) => +isUsableJoint(b.j) - +isUsableJoint(a.j) || a.d - b.d);
}

function devicesNear(sim: Sim, x: number, z: number, within: number): FoundDevice[] {
  const out: FoundDevice[] = [];
  for (const object of sim.objects.list) {
    const design = sim.objects.design(object);
    if (object.held || !design?.parts.some((part) => deviceKind(part.part))) continue;
    const boxes = poseBoxes(design, object.pos, object.rot, object.pieces);
    design.parts.forEach((part, i) => {
      const kind = deviceKind(part.part);
      if (!kind) return;
      const box = boxes[i];
      const at: Vec3 = [(box[0] + box[1]) / 2, (box[2] + box[3]) / 2, (box[4] + box[5]) / 2];
      const d = Math.hypot(at[0] - x - 0.5, at[2] - z - 0.5);
      if (d <= within) out.push({ o: object, part: i, kind, at, d });
    });
  }
  return out.sort((a, b) => a.d - b.d);
}

function channelTag(object: WorldObject, design: DesignContent | null, part: number): string {
  const channel = design && channelOf(object, design, part);
  return channel ? ` (channel "${channel}")` : "";
}

export function deviceText(object: WorldObject, part: number, kind: DeviceKind): string {
  const on = deviceOn(object, part, kind);
  switch (kind) {
    case "lamp":
      return `lamp ${on ? "lit" : "dark"}`;
    case "flame":
      return `flame ${on ? "burning" : "out"}`;
    case "lever":
      return `lever ${on ? "on" : "off"}`;
    default:
      return `pressure plate ${on ? "pressed" : "up"}`;
  }
}

export function jointText(object: WorldObject, joint: JointDef, index: number): string {
  const state = object.joints?.[index] ?? {};
  const limits = joint.limits;
  const isSlider = joint.kind === "slider";
  const at = limits ? Math.max(limits[0], Math.min(limits[1], state.at ?? 0)) : state.at ?? 0;
  const target = limits ? Math.max(limits[0], Math.min(limits[1], state.target ?? 0)) : 0;
  const tolerance = TARGET_TOLERANCE[isSlider ? "slider" : "hinge"];
  const stuck = limits && Math.abs(at - target) > tolerance * 2
    ? ` (stuck short of ${
      isSlider ? `${target.toFixed(2)} blocks` : `${Math.round(target * RAD_TO_DEG)}°`
    })`
    : "";
  switch (joint.kind) {
    case "motor":
      return `${joint.piece} on a motor, ${
        state.on ? `on (${Math.abs(Math.round(joint.speed * RAD_TO_DEG))}°/s)` : "off"
      }`;
    case "axle":
      return `${joint.piece} spins on an axle`;
    case "slider":
      return (Math.abs(at) < TARGET_TOLERANCE.slider * 2
        ? `${joint.piece} in (slides ${limits![0]}-${limits![1]})`
        : `${joint.piece} slid ${at.toFixed(2)} blocks`) + stuck;
    default:
      if (!limits) return `${joint.piece} swings free on a hinge`;
      return (Math.abs(at) < TARGET_TOLERANCE.hinge * 2
        ? `${joint.piece} shut`
        : `${joint.piece} open ${Math.round(Math.abs(at * RAD_TO_DEG))}°`) + stuck;
  }
}

export function mechanismsText(sim: Sim, ax: number, az: number, radius: number): string[] {
  const byObject = new Map<
    WorldObject,
    { joints: FoundJoint[]; devices: FoundDevice[]; d: number }
  >();
  const record = (object: WorldObject, d: number) => {
    let bucket = byObject.get(object);
    if (!bucket) {
      bucket = { joints: [], devices: [], d };
      byObject.set(object, bucket);
    }
    bucket.d = Math.min(bucket.d, d);
    return bucket;
  };
  for (const found of jointsNear(sim, Math.floor(ax), Math.floor(az), null, radius)) {
    record(found.o, found.d).joints.push(found);
  }
  for (const found of devicesNear(sim, Math.floor(ax), Math.floor(az), radius)) {
    record(found.o, found.d).devices.push(found);
  }
  const lines: string[] = [];
  const sorted = [...byObject].sort((a, b) => a[1].d - b[1].d);
  for (const [object, { joints, devices }] of sorted.slice(0, 8)) {
    const design = sim.objects.design(object);
    joints.sort((a, b) => a.i - b.i);
    const axles = joints.filter((f) => f.j.kind === "axle");
    const descriptions = joints.filter((f) => f.j.kind !== "axle").map((f) =>
      jointText(object, f.j, f.i) + channelTag(object, design, f.j.part)
    );
    devices.sort((a, b) => a.part - b.part);
    for (const dev of devices) {
      descriptions.push(
        deviceText(object, dev.part, dev.kind) + channelTag(object, design, dev.part),
      );
    }
    if (axles.length) {
      descriptions.push(
        axles.length === 1
          ? jointText(object, axles[0].j, axles[0].i)
          : `${axles.length} pieces spin on axles`,
      );
    }
    const usable = joints.find((f) => isUsableJoint(f.j));
    const usableDev = devices.find((f) => f.kind !== "plate");
    const at = usable ? usable.pin : usableDev?.at;
    const where = at ? ` — use x=${Math.floor(at[0])} z=${Math.floor(at[2])}` : "";
    const center = sim.physics.center(object);
    lines.push(
      `  ${sim.objects.nameOf(object)} at x=${Math.floor(center[0])} z=${Math.floor(center[2])}: ${
        descriptions.join(", ")
      }${where}`,
    );
  }
  if (sorted.length > 8) lines.push(`  …and ${sorted.length - 8} more`);
  return lines;
}

function* approachMechanism(sim: Sim, agent: Agent, at: Vec3) {
  const tx = Math.floor(at[0]);
  const tz = Math.floor(at[2]);
  const near =
    Math.max(Math.abs(Math.floor(agent.x) - tx), Math.abs(Math.floor(agent.z) - tz)) <= 2 &&
    Math.abs(agent.y - at[1]) <= MAX_REACH;
  if (near) yield* face(agent, tx, tz);
  else yield* reach(sim, agent, tx, tz, Math.floor(at[1]));
  yield* work(agent, Anim.Build, 6);
}

function operateDevice(sim: Sim, agent: Agent, found: FoundDevice): Job {
  const { o: object, part, kind } = found;
  const name = sim.objects.nameOf(object);
  return (function* () {
    yield* approachMechanism(sim, agent, found.at);
    if (!sim.objects.get(object.id)) throw new Error(`The ${name} is gone.`);
    if (object.held) throw new Error(`Someone picked up the ${name}.`);
    const design = sim.objects.design(object)!;
    object.mover = agent.name;
    const fireUsed = () =>
      sim.fire(
        "used",
        agent,
        Math.floor(found.at[0]),
        Math.floor(found.at[1]),
        Math.floor(found.at[2]),
        `${name} ${kind}`,
      );
    if (kind === "lever") {
      const on = !deviceOn(object, part, "lever");
      setDevice(object, part, on ? { on, by: agent.name } : { on });
      sim.objects.version++;
      fireUsed();
      const channel = channelOf(object, design, part);
      if (!channel) {
        return `You flip ${pieceLabel(name, "lever")} ${
          on ? "on" : "off"
        }. It's on no channel, so ` +
          `nothing follows it: use x=${Math.floor(found.at[0])} z=${
            Math.floor(found.at[2])
          } channel "name" tunes it.`;
      }
      const reached = sim.signals.changed(object, part, agent);
      return `You flip ${pieceLabel(name, "lever")} ${on ? "on" : "off"}: channel "${channel}" ` +
        (reached
          ? `reaches ${reached} thing${reached === 1 ? "" : "s"} within ${SIGNAL_RANGE} tiles.`
          : `reaches nothing within ${SIGNAL_RANGE} tiles (tune a lamp, flame, motor or ` +
            "door to it with use channel).");
    }
    const on = !deviceOn(object, part, kind);
    let count = 0;
    design.parts.forEach((p, i) => {
      const k = deviceKind(p.part);
      if (k === "lamp" || k === "flame") {
        setDevice(object, i, { on });
        count++;
      }
    });
    sim.objects.version++;
    fireUsed();
    const label = count > 1 ? "lights" : kind;
    return kind === "flame"
      ? `You ${on ? "light" : "put out"} the ${name}'s ${label === "flame" ? "flame" : label}.`
      : `You switch the ${name}'s ${label} ${on ? "on" : "off"}.`;
  })();
}

function tuneChannel(
  sim: Sim,
  agent: Agent,
  found: { o: WorldObject; part: number; kind: DeviceKind | null; at: Vec3; d: number },
  channel: string,
): Job {
  const { o: object, part } = found;
  const name = sim.objects.nameOf(object);
  return (function* () {
    yield* approachMechanism(sim, agent, found.at);
    if (!sim.objects.get(object.id)) throw new Error(`The ${name} is gone.`);
    const design = sim.objects.design(object)!;
    const kind = deviceKind(design.parts[part].part) ?? design.parts[part].part;
    const sameGroup = (otherKind: string) =>
      kind === "motor"
        ? otherKind === "motor"
        : kind === "lamp" || kind === "flame"
        ? otherKind === "lamp" || otherKind === "flame"
        : false;
    const parts = design.parts.map((_, i) => i).filter((i) =>
      i === part || sameGroup(design.parts[i].part)
    );
    object.channels ??= {};
    for (const i of parts) {
      if (channel === (design.parts[i].channel ?? "")) delete object.channels[i];
      else object.channels[i] = channel;
    }
    if (!Object.keys(object.channels).length) delete object.channels;
    sim.objects.version++;
    const label = parts.length > 1 ? `${kind}s` : kind;
    if (!channel) {
      return `The ${name}'s ${label} ${parts.length > 1 ? "are" : "is"} on no channel now.`;
    }
    if ((kind === "lever" || kind === "plate") && deviceOn(object, part, kind)) {
      const reached = sim.signals.changed(object, part, agent);
      return `You tune the ${name}'s ${kind} to channel "${channel}". It's on, so ${reached} thing${
        reached === 1 ? "" : "s"
      } within ${SIGNAL_RANGE} tiles follow it now.`;
    }
    return kind === "lever" || kind === "plate"
      ? `You tune the ${name}'s ${kind} to channel "${channel}": what's on that channel within ` +
        `${SIGNAL_RANGE} tiles follows it.`
      : `You tune the ${name}'s ${label} to channel "${channel}": ${
        parts.length > 1 ? "they follow" : "it follows"
      } levers and plates on "${channel}" within ${SIGNAL_RANGE} tiles, and Rules' signal effects.`;
  })();
}

export const JOINT_HANDLERS: Record<string, Handler> = {
  use(sim, agent, args) {
    const x = num(args.x, "x");
    const z = num(args.z, "z");
    let piece: string | null = null;
    if (args.piece !== undefined && args.piece !== null) {
      if (typeof args.piece !== "string" || !args.piece.trim() || args.piece.length > 24) {
        throw new Error('piece is the name of a piece in the Design, like "door".');
      }
      piece = args.piece.trim().toLowerCase().replace(/\s+/g, " ");
    }
    if (sim.world.heightAt(x, z) < 0) throw new Error(`(${x}, ${z}) is outside the world.`);
    if (sim.carried(agent)) throw new Error("Your hands are full: put_down what you carry first.");
    let channel: string | null = null;
    if (args.channel !== undefined && args.channel !== null) {
      if (typeof args.channel !== "string") {
        throw new Error('channel is a name, like "gate" ("" for none).');
      }
      const normalized = args.channel.trim().toLowerCase();
      channel = normalized === "" || normalized === "none"
        ? ""
        : channelName(normalized, "channel");
    }
    const isTunable = (f: FoundJoint) => {
      const design = sim.objects.design(f.o);
      return !!design && hasChannel(design.parts[f.j.part]);
    };
    const found = jointsNear(sim, x, z, piece, USE_SEARCH_RADIUS + 0.5).find((f) =>
      channel === null || isTunable(f)
    );
    const device = piece
      ? undefined
      : devicesNear(sim, x, z, USE_SEARCH_RADIUS + 0.5).find((f) =>
        channel !== null || f.kind !== "plate"
      );
    if (
      device &&
      (!found || (channel === null && !isUsableJoint(found.j)) || device.d < found.d - 0.25)
    ) {
      return channel === null
        ? operateDevice(sim, agent, device)
        : tuneChannel(sim, agent, device, channel);
    }
    if (!found) {
      const nearestJoint = jointsNear(sim, x, z, piece, 16)[0];
      const nearestDev = piece
        ? undefined
        : devicesNear(sim, x, z, 16).find((f) => f.kind !== "plate");
      const what = piece ? `no piece "${piece}" on a joint` : "nothing to use";
      throw new Error(
        nearestDev && (!nearestJoint || nearestDev.d < nearestJoint.d)
          ? `There's ${what} at (${x}, ${z}). The nearest is the ${
            sim.objects.nameOf(nearestDev.o)
          }'s ${nearestDev.kind} at x=${Math.floor(nearestDev.at[0])} z=${
            Math.floor(nearestDev.at[2])
          }.`
          : nearestJoint
          ? `There's ${what} at (${x}, ${z}). The nearest is the ${
            sim.objects.nameOf(nearestJoint.o)
          }'s ${nearestJoint.j.piece} at x=${Math.floor(nearestJoint.pin[0])} z=${
            Math.floor(nearestJoint.pin[2])
          }.`
          : `There's ${what} at (${x}, ${z}). use works Objects whose Design has hinge, slider ` +
            "or motor parts (doors, gates, windmills), levers, lamps or flames.",
      );
    }
    if (channel !== null) {
      if (!isTunable(found)) {
        throw new Error(
          `${
            capitalize(pieceLabel(sim.objects.nameOf(found.o), found.j.piece))
          } can't follow a channel: only ` +
            "motors, hinges and sliders with limits, lamps, flames, levers and plates can.",
        );
      }
      return tuneChannel(
        sim,
        agent,
        { o: found.o, part: found.j.part, kind: null, at: found.pin, d: 0 },
        channel,
      );
    }
    const { o: object, asm, i, j: joint } = found;
    const name = sim.objects.nameOf(object);
    if (!isUsableJoint(joint)) {
      throw new Error(
        joint.kind === "axle"
          ? `${
            capitalize(pieceLabel(name, joint.piece))
          } spins freely on its axle; there's nothing to switch. push ` +
            `the ${name} to roll it.`
          : `${
            capitalize(pieceLabel(name, joint.piece))
          } swings freely on its hinge: it has no limits to swing ` +
            "between. A hinge with limits (a door) can be used.",
      );
    }
    return (function* () {
      const pin = pinAt(object, joint);
      const clearance = jointSweepRadius(asm, joint) + 0.35;
      const inSwingPath = (px: number, pz: number) =>
        Math.hypot(px - pin[0], pz - pin[2]) < clearance;
      const tx = Math.floor(pin[0]);
      const tz = Math.floor(pin[2]);
      const near =
        Math.max(Math.abs(Math.floor(agent.x) - tx), Math.abs(Math.floor(agent.z) - tz)) <= 2 &&
        Math.abs(agent.y - pin[1]) <= MAX_REACH;
      if (near) {
        yield* face(agent, tx, tz);
      } else {
        yield* reach(
          sim,
          agent,
          tx,
          tz,
          Math.floor(pin[1]),
          (cx, cz) => inSwingPath(cx + 0.5, cz + 0.5),
        );
      }
      yield* work(agent, Anim.Build, 6);
      if (!sim.objects.get(object.id)) throw new Error(`The ${name} is gone.`);
      if (object.held) throw new Error(`Someone picked up the ${name}.`);
      const state = (object.joints ??= asm.joints.map((): JointState => ({})))[i];
      const fireUsed = () => {
        const p = pinAt(object, joint);
        sim.fire(
          "used",
          agent,
          Math.floor(p[0]),
          Math.floor(p[1]),
          Math.floor(p[2]),
          `${name} ${joint.piece}`,
        );
      };
      object.mover = agent.name;
      if (joint.kind === "motor") {
        const on = !state.on;
        let count = 0;
        asm.joints.forEach((other, k) => {
          if (other.kind === "motor") {
            object.joints![k].on = on;
            count++;
          }
        });
        sim.physics.wake(object);
        fireUsed();
        const speedDeg = Math.abs(Math.round(joint.speed * RAD_TO_DEG));
        const verbSuffix = /s$/.test(joint.piece) ? "" : "s";
        return `You switch the ${name}'s motor${count > 1 ? "s" : ""} ${
          on ? "on" : "off"
        }: its ${joint.piece} ${
          on ? `turn${verbSuffix} at ${speedDeg}°/s` : `coast${verbSuffix} to a stop`
        }.`;
      }
      const [lo, hi] = joint.limits!;
      const previousTarget = state.target ?? 0;
      const target = Math.abs(previousTarget - hi) < Math.abs(previousTarget - lo) ? lo : hi;
      state.target = target;
      sim.physics.wake(object);
      const tolerance = TARGET_TOLERANCE[joint.kind === "slider" ? "slider" : "hinge"];
      for (let t = 0; t < SWING_WAIT_SECONDS * TICK_HZ; t++) {
        if (t > 1 && Math.abs((state.at ?? 0) - target) < tolerance) break;
        yield;
      }
      fireUsed();
      const at = state.at ?? 0;
      const isSlider = joint.kind === "slider";
      const formatAmount = (v: number) =>
        isSlider ? `${v.toFixed(2)} blocks` : `${Math.round(v * RAD_TO_DEG)}°`;
      if (Math.abs(at - target) >= tolerance) {
        const blockingVillager = sim.agents.find((a) =>
          touchesMovingPiece(sim, object, joint, a.x, a.y, a.z)
        );
        const weightLoad = gravityLoadOnJoint(object, asm, joint);
        const reason = blockingVillager === agent
          ? "you're standing in its way (find room clear of its swing, or hang it to swing " +
            "the other way, like limits [-95, 0])"
          : blockingVillager
          ? `${blockingVillager.name} is in its way`
          : weightLoad > SERVO_TORQUE * 0.8
          ? `it's too heavy for its ${joint.kind} (its weight pulls with about ${
            Math.round(weightLoad)
          }; ${
            an(joint.kind)
          } ${joint.kind} drives with up to ${SERVO_TORQUE}): make the ${joint.piece} lighter or ` +
            "turn the joint so it doesn't lift it"
          : "something is in the way: the ground, a wall, or another Object";
        return `${capitalize(pieceLabel(name, joint.piece))} stuck at ${
          formatAmount(at)
        } on its way to ${formatAmount(target)}: ${reason}. use again sends it back.`;
      }
      if (Math.abs(target) < tolerance) {
        return `You ${isSlider ? "slide" : "shut"} ${
          pieceLabel(name, joint.piece)
        } back as it was built.`;
      }
      return isSlider
        ? `You slide ${pieceLabel(name, joint.piece)} ${formatAmount(target)} along its rail.`
        : `You open ${pieceLabel(name, joint.piece)}: it swung ${
          formatAmount(Math.abs(target))
        } on its hinge.`;
    })();
  },
};

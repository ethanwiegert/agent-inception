import {
  type DesignContent,
  type DeviceKind,
  deviceKind,
  hasChannel,
  type JointKind,
  jointKind,
} from "./catalog_types.ts";
import type { DeviceState, WorldObject } from "./objects.ts";
import { poseBoxes } from "./physics_shapes.ts";
import type { Agent, Sim } from "./sim.ts";
import { SIGNAL_RANGE } from "./tooltypes.ts";

export { SIGNAL_RANGE };
export const SIGNAL_RECEIVERS = 32;
const PLATE_CHECK_INTERVAL = 4;

export interface Wire {
  o: WorldObject;
  part: number;
  kind: DeviceKind | JointKind;
  channel: string;
  joint: number;
  x: number;
  y: number;
  z: number;
}

export function channelOf(o: WorldObject, design: DesignContent, part: number): string | null {
  return o.channels?.[part] ?? design.parts[part].channel ?? null;
}

export function deviceOn(o: WorldObject, part: number, kind: DeviceKind): boolean {
  const state = o.devices?.[part];
  return kind === "lamp" || kind === "flame" ? state?.on !== false : state?.on === true;
}

export function setDevice(o: WorldObject, part: number, state: DeviceState) {
  (o.devices ??= {})[part] = state;
}

function isSender(kind: Wire["kind"]): boolean {
  return kind === "lever" || kind === "plate";
}

function withinSignalRange(
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number },
): boolean {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.z - b.z)) <= SIGNAL_RANGE;
}

export class Signals {
  constructor(private readonly sim: Sim) {}

  wires(includeUnwired = false): Wire[] {
    const sim = this.sim;
    const out: Wire[] = [];
    for (const o of sim.objects.list) {
      const design = sim.objects.design(o);
      if (!design) continue;
      let boxes: number[][] | null = null;
      let jointIndex = -1;
      for (let i = 0; i < design.parts.length; i++) {
        const part = design.parts[i];
        const jk = jointKind(part.part);
        const dk = deviceKind(part.part);
        if (jk && part.joins) jointIndex++;
        if (!jk && !dk) continue;
        const channel = channelOf(o, design, i);
        if (!channel && !(includeUnwired && (dk || hasChannel(part)))) continue;
        boxes ??= poseBoxes(design, o.pos, o.rot, o.pieces);
        const box = boxes[i];
        out.push({
          o,
          part: i,
          kind: (dk ?? jk)!,
          channel: channel ?? "",
          joint: jk ? jointIndex : -1,
          x: (box[0] + box[1]) * 0.5,
          y: (box[2] + box[3]) * 0.5,
          z: (box[4] + box[5]) * 0.5,
        });
      }
    }
    return out;
  }

  private sending(wire: Wire): boolean {
    return deviceOn(wire.o, wire.part, wire.kind as DeviceKind);
  }

  changed(o: WorldObject, part: number, by: Agent | null): number {
    const sim = this.sim;
    const wires = this.wires();
    const source = wires.find((w) => w.o === o && w.part === part);
    if (!source) return 0;
    const senders = wires.filter((w) => isSender(w.kind) && w.channel === source.channel);
    const targets: number[] = [];
    for (const receiver of wires) {
      if (
        isSender(receiver.kind) ||
        receiver.channel !== source.channel ||
        !withinSignalRange(source, receiver)
      ) {
        continue;
      }
      const powered = senders.some((sender) =>
        withinSignalRange(sender, receiver) && this.sending(sender)
      );
      this.apply(receiver, powered);
      targets.push(receiver.x, receiver.y, receiver.z);
    }
    const powered = this.sending(source);
    sim.events.push({
      type: "signal",
      from: [source.x, source.y, source.z],
      to: targets,
      on: powered,
    });
    sim.fire(
      "signal",
      by,
      Math.floor(source.x),
      Math.floor(source.y),
      Math.floor(source.z),
      `${source.channel} ${powered ? "on" : "off"}`,
    );
    return targets.length / 3;
  }

  send(channel: string, powered: boolean, at: [number, number, number] | null): number {
    const sim = this.sim;
    const targets: number[] = [];
    const origin = at ? { x: at[0] + 0.5, y: at[1] + 0.5, z: at[2] + 0.5 } : null;
    let reached = 0;
    for (const receiver of this.wires()) {
      if (reached >= SIGNAL_RECEIVERS) break;
      if (isSender(receiver.kind) || receiver.channel !== channel) continue;
      if (origin && !withinSignalRange(origin, receiver)) continue;
      this.apply(receiver, powered);
      targets.push(receiver.x, receiver.y, receiver.z);
      reached++;
    }
    if (origin && reached) {
      sim.events.push({
        type: "signal",
        from: [origin.x, origin.y, origin.z],
        to: targets,
        on: powered,
      });
    }
    return reached;
  }

  private apply(receiver: Wire, powered: boolean) {
    const sim = this.sim;
    const obj = receiver.o;
    if (receiver.kind === "lamp" || receiver.kind === "flame") {
      if (deviceOn(obj, receiver.part, receiver.kind) === powered) return;
      setDevice(obj, receiver.part, { on: powered });
      sim.objects.version++;
      return;
    }
    const assembly = sim.physics.assembly(obj.design);
    const joint = assembly?.joints[receiver.joint];
    if (!assembly || !joint) return;
    obj.joints ??= assembly.joints.map(() => ({}));
    const state = obj.joints[receiver.joint] ??= {};
    if (joint.kind === "motor") {
      state.on = powered;
    } else if (joint.limits) {
      const [lo, hi] = joint.limits;
      state.target = powered ? (Math.abs(hi) >= Math.abs(lo) ? hi : lo) : 0;
    }
    sim.physics.wake(obj);
  }

  step() {
    const sim = this.sim;
    if (sim.tick % PLATE_CHECK_INTERVAL) return;
    for (const o of sim.objects.list) {
      const design = sim.objects.design(o);
      if (!design || o.held || !design.parts.some((p) => p.part === "plate")) continue;
      const boxes = poseBoxes(design, o.pos, o.rot, o.pieces);
      for (let i = 0; i < design.parts.length; i++) {
        if (design.parts[i].part !== "plate") continue;
        const box = boxes[i];
        const standsOnPlate = (x: number, y: number, z: number) =>
          x > box[0] - 0.1 &&
          x < box[1] + 0.1 &&
          z > box[4] - 0.1 &&
          z < box[5] + 0.1 &&
          Math.abs(y - box[3]) < 0.6;
        const presser = sim.agents.find((a) => standsOnPlate(a.x, a.y, a.z));
        const pressed = !!presser ||
          sim.animals.some((a) => standsOnPlate(a.x, a.y, a.z)) ||
          this.weighed(o, box);
        if (pressed === deviceOn(o, i, "plate")) continue;
        setDevice(
          o,
          i,
          pressed ? { on: true, ...(presser ? { by: presser.name } : {}) } : { on: false },
        );
        sim.objects.version++;
        this.changed(o, i, presser ?? null);
      }
    }
  }

  private weighed(self: WorldObject, plateBox: number[]): boolean {
    const sim = this.sim;
    const plateCx = (plateBox[0] + plateBox[1]) * 0.5;
    const plateCy = (plateBox[2] + plateBox[3]) * 0.5;
    const plateCz = (plateBox[4] + plateBox[5]) * 0.5;
    const plateHalf = Math.max(
      plateBox[1] - plateBox[0],
      plateBox[3] - plateBox[2],
      plateBox[5] - plateBox[4],
    ) * 0.5;
    for (const o of sim.objects.list) {
      if (o === self || o.held) continue;
      const design = sim.objects.design(o);
      if (!design) continue;
      const shape = sim.physics.shape(o.design);
      if (shape) {
        const reach = shape.radius + Math.hypot(shape.com[0], shape.com[1], shape.com[2]) +
          plateHalf + 0.5;
        if (
          Math.abs(o.pos[0] - plateCx) > reach ||
          Math.abs(o.pos[1] - plateCy) > reach ||
          Math.abs(o.pos[2] - plateCz) > reach
        ) {
          continue;
        }
      }
      for (const box of poseBoxes(design, o.pos, o.rot, o.pieces)) {
        if (
          box[1] < plateBox[0] ||
          box[0] > plateBox[1] ||
          box[5] < plateBox[4] ||
          box[4] > plateBox[5]
        ) {
          continue;
        }
        if (box[2] <= plateBox[3] + 0.15 && box[3] >= plateBox[3] - 0.02) return true;
      }
    }
    return false;
  }
}

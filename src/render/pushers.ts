import type { Vec3 } from "../math.ts";
import type { AgentView, AnimalView, BodyPose } from "../simclient.ts";
import { F, MAX_PUSHERS } from "./frame.ts";

export class PusherCollector {
  private distSq = new Float32Array(MAX_PUSHERS);

  fill(
    frameData: Float32Array,
    agents: readonly AgentView[],
    animals: readonly AnimalView[],
    bodies: Map<number, BodyPose>,
    target: Vec3,
  ) {
    const tx = target[0];
    const tz = target[2];
    let count = 0;

    const insert = (x: number, y: number, z: number, radius: number) => {
      const dd = (x - tx) ** 2 + (z - tz) ** 2;
      if (count === MAX_PUSHERS && dd >= this.distSq[MAX_PUSHERS - 1]) return;
      let i = count < MAX_PUSHERS ? count++ : MAX_PUSHERS - 1;
      while (i > 0 && this.distSq[i - 1] > dd) {
        this.distSq[i] = this.distSq[i - 1];
        frameData.copyWithin(F.pushers + i * 4, F.pushers + (i - 1) * 4, F.pushers + i * 4);
        i--;
      }
      const offset = F.pushers + i * 4;
      frameData[offset] = x;
      frameData[offset + 1] = y;
      frameData[offset + 2] = z;
      frameData[offset + 3] = radius;
      this.distSq[i] = dd;
    };

    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];
      insert(a.x, a.y, a.z, 0.9);
    }
    for (let i = 0; i < animals.length; i++) {
      const a = animals[i];
      insert(a.x, a.y, a.z, 0.75);
    }
    for (const body of bodies.values()) {
      insert(body.pos[0], body.pos[1], body.pos[2], 0.85);
    }
    for (let i = count; i < MAX_PUSHERS; i++) {
      frameData[F.pushers + i * 4 + 3] = 0;
    }
  }
}

import {
  type CatalogLookup,
  type DesignContent,
  deviceKind,
  type MaterialContent,
} from "../sim/catalog_types.ts";
import { deviceLit } from "../sim/light.ts";
import type { Objects } from "../sim/objects.ts";
import { wornPos, yawQuat } from "../sim/physics_math.ts";
import { poseBoxes } from "../sim/physics_shapes.ts";
import { FIRE_STRIDE } from "../sim/protocol.ts";
import { hash2 } from "../sim/rng.ts";
import { Anim } from "../sim/sim_types.ts";
import type { BodyPose } from "../simclient.ts";
import { commonWgsl, frameWgsl } from "./frame.ts";
import { hexToLinearRgb } from "./gpu_util.ts";
import type { Layouts } from "./renderer.ts";

const FLOATS_PER_PARTICLE = 12;
const MAX_PARTICLES = 2048;
const MAX_BLENDED = MAX_PARTICLES / 4;
const MAX_ADDITIVE = MAX_PARTICLES - MAX_BLENDED;
const SPARK_SECONDS = 0.8;

const ParticleKind = {
  Flame: 0,
  Halo: 1,
  Spark: 2,
  Smoke: 3,
  Ripple: 4,
  Splash: 5,
} as const;

const FireKind = {
  Block: 0,
  Prop: 1,
  Crop: 2,
  Object: 3,
} as const;

const hasEmitterCache = new WeakMap<DesignContent, boolean>();

function designHasEmitters(design: DesignContent): boolean {
  let cached = hasEmitterCache.get(design);
  if (cached === undefined) {
    cached = design.parts.some((p) => {
      const kind = deviceKind(p.part);
      return kind === "flame" || kind === "lamp";
    });
    hasEmitterCache.set(design, cached);
  }
  return cached;
}

const particleShader = frameWgsl + commonWgsl + `
struct P { pos: vec3f, kind: f32, size: vec2f, seed: f32, fade: f32, color: vec3f, strength: f32 };
@group(1) @binding(0) var<storage, read> parts: array<P>;

struct Out {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) kind: u32,
  @location(2) seed: f32,
  @location(3) fade: f32,
  @location(4) color: vec3f,
  @location(5) world: vec3f,
};

@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> Out {
  let p = parts[ii];
  let corners = array<vec2f, 6>(
    vec2f(-0.5, 0.0), vec2f(0.5, 0.0), vec2f(0.5, 1.0),
    vec2f(-0.5, 0.0), vec2f(0.5, 1.0), vec2f(-0.5, 1.0),
  );
  let c = corners[vi];
  let toCam = frame.cameraPos.xyz - p.pos;
  var world: vec3f;
  if (p.kind > 3.5 && p.kind < 4.5) {
    world = p.pos + vec3f(c.x * p.size.x, 0.0, (c.y - 0.5) * p.size.y);
  } else if (p.kind < 0.5) {
    let right = normalize(vec3f(toCam.z, 0.0, -toCam.x) + vec3f(1e-5, 0.0, 0.0));
    world = p.pos + right * c.x * p.size.x + vec3f(0.0, c.y * p.size.y, 0.0);
  } else {
    let f = normalize(toCam);
    let right = normalize(cross(vec3f(0.0, 1.0, 0.0), f) + vec3f(1e-5, 0.0, 0.0));
    let up = cross(f, right);
    world = p.pos + right * c.x * p.size.x + up * (c.y - 0.5) * p.size.y;
  }
  var out: Out;
  out.pos = frame.viewProj * vec4f(world, 1.0);
  out.uv = c;
  out.kind = u32(p.kind + 0.5);
  out.seed = p.seed;
  out.fade = p.fade;
  out.color = p.color * p.strength;
  out.world = world;
  return out;
}

fn farFade(world: vec3f) -> f32 {
  let d = max(length(world - frame.cameraPos.xyz) - 90.0, 0.0);
  return exp(-d * frame.skyHorizon.w);
}

fn flame(uv: vec2f, seed: f32) -> vec4f {
  let t = frame.cameraPos.w;
  let n1 = valueNoise(vec2f(uv.x * 4.0 + seed * 13.0, uv.y * 3.0 - t * 4.5));
  let n2 = valueNoise(vec2f(uv.x * 9.0 - seed * 7.0, uv.y * 6.0 - t * 7.5));
  let x = abs(uv.x + (n1 - 0.5) * 0.3 * uv.y);
  let width = 0.46 * pow(max(1.0 - uv.y, 0.0), 0.7) * (0.55 + 0.45 * smoothstep(0.0, 0.2, uv.y));
  let d = x / max(width, 1e-3);
  let top = uv.y + (n2 - 0.5) * 0.35;
  let body = (1.0 - smoothstep(0.5, 1.0, d)) * (1.0 - smoothstep(0.55, 0.95, top));
  let core = (1.0 - smoothstep(0.0, 0.55, d)) * (1.0 - smoothstep(0.05, 0.5, top));
  let col = mix(vec3f(0.9, 0.16, 0.02), vec3f(1.0, 0.55, 0.12), body) + vec3f(1.0, 0.85, 0.5) * core;
  return vec4f(col * body, body);
}

@fragment fn fsGlow(in: Out) -> @location(0) vec4f {
  var c = vec3f(0.0);
  if (in.kind == ${ParticleKind.Flame}u) {
    c = flame(in.uv, in.seed).rgb * in.color;
  } else {
    let r = length(vec2f(in.uv.x, in.uv.y - 0.5)) * 2.0;
    let k = select(5.0, 14.0, in.kind == ${ParticleKind.Spark}u);
    var a = exp(-r * r * k) * (1.0 - smoothstep(0.85, 1.0, r));
    if (in.kind == ${ParticleKind.Halo}u) { a *= mix(0.1, 0.6, 1.0 - frame.extra.y); }
    c = in.color * a;
  }
  return vec4f(c * in.fade * farFade(in.world) / mix(1.0, frame.skyZenith.w, 0.7), 0.0);
}

@fragment fn fsSmoke(in: Out) -> @location(0) vec4f {
  let r = length(vec2f(in.uv.x, in.uv.y - 0.5)) * 2.0;
  if (in.kind == ${ParticleKind.Ripple}u) {
    let n = valueNoise(in.uv * 7.0 + vec2f(in.seed * 3.0, frame.cameraPos.w * 0.7));
    let ring = smoothstep(0.45, 0.78, r + (n - 0.5) * 0.18) * (1.0 - smoothstep(0.84, 1.0, r));
    let a = ring * in.fade * 0.48 * farFade(in.world);
    return vec4f(vec3f(0.72, 0.9, 0.95) * frame.skyZenith.w * a, a);
  }
  if (in.kind == ${ParticleKind.Splash}u) {
    let d = length((in.uv - vec2f(0.5, 0.45)) * vec2f(2.4, 3.0));
    let a = (1.0 - smoothstep(0.25, 1.0, d)) * in.fade * farFade(in.world);
    return vec4f(vec3f(0.68, 0.88, 0.96) * frame.skyZenith.w * a, a);
  }
  let n = valueNoise(in.uv * 3.0 + vec2f(in.seed * 5.0, frame.cameraPos.w * 0.3));
  let a = (1.0 - smoothstep(0.35, 1.0, r + (n - 0.5) * 0.4)) * in.fade * 0.45 * farFade(in.world);
  let sky = dot(frame.skyZenith.rgb, vec3f(0.3, 0.5, 0.2)) * frame.sunColor.w;
  let lit = vec3f(sky * 1.5) + frame.sunColor.rgb * frame.sunDir.w * 0.25;
  return vec4f(in.color * lit * a, a);
}
`;

interface SparkFlight {
  from: [number, number, number];
  to: number[];
  on: boolean;
  start: number;
}

export interface ParticleAgentView {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  body: number | null;
  anim?: number;
  stride?: number;
  expression?: string;
}

export interface ParticlePipelines {
  layout: GPUBindGroupLayout;
  glow: GPURenderPipeline;
  smoke: GPURenderPipeline;
}

export async function compileParticles(
  device: GPUDevice,
  layouts: Layouts,
): Promise<ParticlePipelines> {
  const layout = device.createBindGroupLayout({
    entries: [{
      binding: 0,
      visibility: GPUShaderStage.VERTEX,
      buffer: { type: "read-only-storage" },
    }],
  });
  const module = device.createShaderModule({ code: particleShader, label: "particles" });
  const createPipeline = (entryPoint: string, blend: GPUBlendState) =>
    device.createRenderPipelineAsync({
      label: `particles-${entryPoint}`,
      layout: device.createPipelineLayout({ bindGroupLayouts: [layouts.frame, layout] }),
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint, targets: [{ format: layouts.colorFormat, blend }] },
      primitive: { topology: "triangle-list" },
      depthStencil: {
        format: layouts.depthFormat,
        depthWriteEnabled: false,
        depthCompare: "less",
      },
      multisample: { count: layouts.samples },
    });
  const glow = createPipeline("fsGlow", {
    color: { srcFactor: "one", dstFactor: "one", operation: "add" },
    alpha: { srcFactor: "zero", dstFactor: "one", operation: "add" },
  });
  const smoke = createPipeline("fsSmoke", {
    color: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
    alpha: { srcFactor: "zero", dstFactor: "one", operation: "add" },
  });
  const [glowPipeline, smokePipeline] = await Promise.all([glow, smoke]);
  return { layout, glow: glowPipeline, smoke: smokePipeline };
}

export class ParticleRenderer {
  private data = new Float32Array(MAX_PARTICLES * FLOATS_PER_PARTICLE);
  private blendedData = new Float32Array(MAX_BLENDED * FLOATS_PER_PARTICLE);
  private buffer: GPUBuffer;
  private bindGroup: GPUBindGroup;
  private glowPipeline: GPURenderPipeline;
  private smokePipeline: GPURenderPipeline;
  private glowCount = 0;
  private blendedCount = 0;
  private flights: SparkFlight[] = [];

  constructor(private device: GPUDevice, compiled: ParticlePipelines) {
    this.buffer = device.createBuffer({
      size: this.data.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.bindGroup = device.createBindGroup({
      layout: compiled.layout,
      entries: [{ binding: 0, resource: { buffer: this.buffer } }],
    });
    this.glowPipeline = compiled.glow;
    this.smokePipeline = compiled.smoke;
  }

  spark(from: [number, number, number], to: number[], on: boolean, now: number) {
    if (!to.length) return;
    this.flights.push({ from, to, on, start: now });
    if (this.flights.length > 32) this.flights.shift();
  }

  update(
    objects: Objects | null,
    poses: Map<number, BodyPose>,
    agents: readonly ParticleAgentView[],
    catalog: CatalogLookup,
    fires: Float32Array,
    now: number,
  ) {
    let glowCount = 0;
    let blendedCount = 0;
    const additiveBuf = this.data;
    const blendedBuf = this.blendedData;

    const emit = (
      x: number,
      y: number,
      z: number,
      kind: number,
      w: number,
      h: number,
      seed: number,
      fade: number,
      r: number,
      g: number,
      b: number,
      strength: number,
    ) => {
      const alphaBlended = kind === ParticleKind.Smoke ||
        kind === ParticleKind.Ripple ||
        kind === ParticleKind.Splash;
      if (alphaBlended ? blendedCount >= MAX_BLENDED : glowCount >= MAX_ADDITIVE) return;
      const buf = alphaBlended ? blendedBuf : additiveBuf;
      const offset = (alphaBlended ? blendedCount++ : glowCount++) * FLOATS_PER_PARTICLE;
      buf[offset] = x;
      buf[offset + 1] = y;
      buf[offset + 2] = z;
      buf[offset + 3] = kind;
      buf[offset + 4] = w;
      buf[offset + 5] = h;
      buf[offset + 6] = seed;
      buf[offset + 7] = fade;
      buf[offset + 8] = r;
      buf[offset + 9] = g;
      buf[offset + 10] = b;
      buf[offset + 11] = strength;
    };

    const emitDesignDevices = (
      id: number,
      design: DesignContent,
      boxes: number[][],
      isLit: (partIndex: number) => boolean,
    ) => {
      for (let i = 0; i < design.parts.length; i++) {
        const part = design.parts[i];
        const kind = deviceKind(part.part);
        if ((kind !== "flame" && kind !== "lamp") || !isLit(i)) continue;
        const box = boxes[i];
        const cx = (box[0] + box[1]) / 2;
        const cz = (box[4] + box[5]) / 2;
        const w = Math.max(box[1] - box[0], box[5] - box[4]);
        const seed = hash2(id, i, 5);
        if (kind === "flame") {
          const h = box[3] - box[2];
          emit(cx, box[2], cz, ParticleKind.Flame, w * 1.5, h * 1.6, seed, 1, 1, 1, 1, 3);
          emit(
            cx,
            box[2] + h * 0.6,
            cz,
            ParticleKind.Halo,
            1.2 + w,
            1.2 + w,
            seed,
            1,
            1,
            0.45,
            0.12,
            0.5,
          );
          if (w > 0.3) {
            for (let k = 0; k < 2; k++) {
              const ph = (now * 0.3 + seed + k / 2) % 1;
              emit(
                cx,
                box[3] + 0.2 + ph * 2.5,
                cz,
                ParticleKind.Smoke,
                0.5 + ph,
                0.5 + ph,
                seed + k,
                Math.min(1, ph * 5) * (1 - ph) * 0.5,
                0.45,
                0.44,
                0.43,
                1,
              );
            }
          }
        } else {
          const mat = catalog.byName(part.material)?.content as MaterialContent | undefined;
          const [lr, lg, lb] = hexToLinearRgb(mat?.color ?? "#ffffff");
          emit(
            cx,
            (box[2] + box[3]) / 2,
            cz,
            ParticleKind.Halo,
            0.9 + w * 1.5,
            0.9 + w * 1.5,
            seed,
            1,
            lr,
            lg,
            lb,
            0.7,
          );
        }
      }
    };

    if (objects) {
      for (let oi = 0; oi < objects.list.length; oi++) {
        const obj = objects.list[oi];
        const entry = catalog.get(obj.design);
        if (entry?.kind !== "design") continue;
        const design = entry.content as DesignContent;
        if (!designHasEmitters(design)) continue;
        const root = poses.get(obj.id * 16);
        if (!root) continue;
        const pieces = obj.pieces?.map((piece, k) => {
          const posed = poses.get(obj.id * 16 + k + 1);
          return posed ? { ...piece, pos: posed.pos, rot: posed.rot } : piece;
        });
        emitDesignDevices(
          obj.id,
          design,
          poseBoxes(design, root.pos, root.rot, pieces),
          (i) => deviceLit(obj, i),
        );
      }
    }

    const farmerEntry = catalog.byName("farmer");
    const defaultFarmer = farmerEntry && catalog.current(farmerEntry);
    for (let ai = 0; ai < agents.length; ai++) {
      const a = agents[ai];
      const chosen = a.body === null ? undefined : catalog.get(a.body);
      let designEntry = chosen && catalog.current(chosen);
      if (
        designEntry?.kind !== "design" ||
        !(designEntry.content as DesignContent).parts.some((p) => p.role === "body")
      ) {
        designEntry = defaultFarmer;
      }
      if (designEntry?.kind === "design") {
        const design = designEntry.content as DesignContent;
        if (designHasEmitters(design)) {
          emitDesignDevices(
            ~a.id,
            design,
            poseBoxes(design, wornPos(a.x, a.y, a.z, a.yaw), yawQuat(a.yaw)),
            () => true,
          );
        }
      }

      const motePhase = (now * 0.32 + hash2(a.id, 9, 3)) % 1;
      if (a.expression && motePhase < 0.075) {
        const angry = a.expression === "angry";
        const sad = a.expression === "sad";
        const excited = a.expression === "excited";
        const r = angry ? 1.0 : sad ? 0.35 : 1.0;
        const g = angry ? 0.28 : sad ? 0.55 : excited ? 0.78 : 0.58;
        const b = angry ? 0.12 : sad ? 1.0 : excited ? 0.24 : 0.5;
        for (let k = 0; k < 2; k++) {
          const side = k ? -1 : 1;
          emit(
            a.x + side * 0.13,
            a.y + 1.72 + motePhase * 2.2 + k * 0.05,
            a.z + Math.sin(motePhase * 20 + k) * 0.08,
            ParticleKind.Spark,
            0.055,
            0.055,
            a.id + k * 7,
            1 - motePhase / 0.075,
            r,
            g,
            b,
            excited ? 1.3 : 0.9,
          );
        }
      }

      if (a.anim === Anim.Wade || a.anim === Anim.Swim) {
        const swimming = a.anim === Anim.Swim;
        const wakePhase = (now * (swimming ? 0.9 : 0.55) + hash2(a.id, 1, 3)) % 1;
        const size = (swimming ? 1.4 : 0.8) * (0.45 + wakePhase);
        emit(
          a.x,
          a.y + (swimming ? 1.22 : 0.48),
          a.z,
          ParticleKind.Ripple,
          size,
          size,
          a.id,
          1 - wakePhase,
          1,
          1,
          1,
          1,
        );
        if (swimming && wakePhase < 0.18) {
          emit(
            a.x + Math.sin(a.yaw) * 0.35,
            a.y + 1.25,
            a.z + Math.cos(a.yaw) * 0.35,
            ParticleKind.Splash,
            0.16,
            0.34,
            a.id + wakePhase,
            0.45,
            1,
            1,
            1,
            1,
          );
        }
      } else if (a.anim === Anim.Walk && (a.stride ?? 0) % 1.6 < 0.08) {
        emit(
          a.x,
          a.y + 0.08,
          a.z,
          ParticleKind.Smoke,
          0.35,
          0.22,
          a.id + Math.floor(a.stride ?? 0),
          0.18,
          0.45,
          0.34,
          0.2,
          0.45,
        );
      }
    }

    for (let i = 0; i < fires.length; i += FIRE_STRIDE) {
      const x0 = fires[i];
      const x1 = fires[i + 1];
      const y0 = fires[i + 2];
      const y1 = fires[i + 3];
      const z0 = fires[i + 4];
      const z1 = fires[i + 5];
      const kind = fires[i + 6];
      const seed0 = fires[i + 7];
      const w = x1 - x0;
      const h = y1 - y0;
      const dz = z1 - z0;
      const count = kind === FireKind.Prop
        ? 4
        : kind === FireKind.Object
        ? Math.min(5, 1 + Math.round(w * dz))
        : 2;
      for (let k = 0; k < count; k++) {
        const u = hash2(seed0, k, 11);
        const v = hash2(seed0, k, 12);
        const q = hash2(seed0, k, 13);
        const baseY = kind === FireKind.Block
          ? y1 - 0.15
          : y0 + h * (kind === FireKind.Prop ? 0.15 + 0.75 * q : 0.3 * q);
        const size = kind === FireKind.Prop ? 1.4 : kind === FireKind.Crop ? 0.8 : 1;
        emit(
          x0 + w * (0.2 + 0.6 * u),
          baseY,
          z0 + dz * (0.2 + 0.6 * v),
          ParticleKind.Flame,
          size * 0.9,
          size * (1 + 0.4 * q),
          seed0 + k,
          1,
          1,
          1,
          1,
          3.2,
        );
      }
      emit(
        (x0 + x1) / 2,
        y0 + h * 0.6,
        (z0 + z1) / 2,
        ParticleKind.Halo,
        3,
        3,
        seed0,
        1,
        1,
        0.4,
        0.1,
        0.6,
      );
      for (let k = 0; k < 3; k++) {
        const ph = (now * 0.25 + hash2(seed0, k, 14) + k / 3) % 1;
        emit(
          (x0 + x1) / 2 + (hash2(seed0, k, 15) - 0.5) * w,
          y1 + 0.3 + ph * 4,
          (z0 + z1) / 2 + (hash2(seed0, k, 16) - 0.5) * dz,
          ParticleKind.Smoke,
          0.9 + ph * 1.6,
          0.9 + ph * 1.6,
          seed0 + k,
          Math.min(1, ph * 6) * (1 - ph),
          0.35,
          0.33,
          0.32,
          1,
        );
      }
    }

    if (this.flights.length) {
      let write = 0;
      for (let i = 0; i < this.flights.length; i++) {
        const flight = this.flights[i];
        const age = now - flight.start;
        if (age >= SPARK_SECONDS + 0.6) continue;
        this.flights[write++] = flight;
        const r = flight.on ? 1 : 0.45;
        const g = flight.on ? 0.85 : 0.6;
        const b = flight.on ? 0.4 : 1;
        for (let j = 0; j < flight.to.length; j += 3) {
          const tx = flight.to[j];
          const ty = flight.to[j + 1];
          const tz = flight.to[j + 2];
          const dist = Math.hypot(tx - flight.from[0], tz - flight.from[2]);
          for (let k = 0; k < 4; k++) {
            const t = age / SPARK_SECONDS - k * 0.07;
            if (t < 0 || t > 1.4) continue;
            const progress = Math.min(1, t);
            const fade = t > 1 ? 1 - (t - 1) / 0.4 : 1 - k * 0.2;
            const lift = Math.sin(Math.PI * progress) * (0.4 + dist * 0.12);
            emit(
              flight.from[0] + (tx - flight.from[0]) * progress,
              flight.from[1] + (ty - flight.from[1]) * progress + lift,
              flight.from[2] + (tz - flight.from[2]) * progress,
              ParticleKind.Spark,
              0.35,
              0.35,
              k,
              fade,
              r,
              g,
              b,
              4,
            );
          }
        }
      }
      this.flights.length = write;
    }

    this.glowCount = glowCount;
    this.blendedCount = blendedCount;
    if (blendedCount) {
      additiveBuf.set(
        blendedBuf.subarray(0, blendedCount * FLOATS_PER_PARTICLE),
        glowCount * FLOATS_PER_PARTICLE,
      );
    }
    const total = glowCount + blendedCount;
    if (total) {
      this.device.queue.writeBuffer(this.buffer, 0, additiveBuf, 0, total * FLOATS_PER_PARTICLE);
    }
  }

  draw(pass: GPURenderPassEncoder) {
    if (!this.glowCount && !this.blendedCount) return;
    pass.setBindGroup(1, this.bindGroup);
    if (this.blendedCount) {
      pass.setPipeline(this.smokePipeline);
      pass.draw(6, this.blendedCount, 0, this.glowCount);
    }
    if (this.glowCount) {
      pass.setPipeline(this.glowPipeline);
      pass.draw(6, this.glowCount, 0, 0);
    }
  }

  destroy() {
    this.buffer.destroy();
  }
}

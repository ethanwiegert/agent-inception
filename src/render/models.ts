import type { Vec3 } from "../math.ts";
import { frameWgsl, lightingWgsl } from "./frame.ts";
import { createDataBuffer } from "./gpu_util.ts";
import { materialWgsl } from "./materials.ts";
import {
  INSTANCE_FLOATS,
  type InstanceBatch,
  type MeshLibrary,
  type MeshRange,
  VERTEX_BYTES,
} from "./meshes.ts";
import type { Layouts } from "./renderer.ts";

const modelShader = frameWgsl + lightingWgsl + materialWgsl + `
struct Instance { model: mat4x4f, tint: vec4f };
@group(1) @binding(0) var<storage, read> instances: array<Instance>;
@group(1) @binding(1) var<uniform> batch: vec4f;

struct VIn {
  @location(0) pos: vec3f,
  @location(1) normal: vec4f,
  @location(2) color: vec4f,
  @location(3) surf: vec4f,
};

struct Out {
  @builtin(position) pos: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) color: vec3f,
  @location(3) glow: f32,
  @location(4) leaf: f32,
  @location(5) rough: f32,
  @location(6) local: vec3f,
  @location(7) localNormal: vec3f,
  @location(8) @interpolate(flat) pattern: u32,
};

fn windOffset(world: vec3f, origin: vec3f, sway: f32) -> vec3f {
  if (sway <= 0.0) { return vec3f(0.0); }
  let t = frame.cameraPos.w;
  let w = frame.wind;
  let gust = valueNoise(origin.xz * 0.06 - w.xy * t * 0.8);
  let lean = gust * 0.8 + sin(t * 1.3 + dot(origin.xz, vec2f(0.37, 0.23))) * 0.25;
  let branch = sin(t * 2.9 + dot(origin.xz, vec2f(0.53, 0.71)) + gust * 4.0) * 0.12;
  let flutter = sin(t * 6.0 + dot(world, vec3f(3.1, 1.7, 2.3))) * 0.05;
  return (vec3f(w.x, 0.0, w.y) * (lean * 0.22 + branch) + vec3f(flutter, flutter * 0.5, -flutter)) *
    w.z * sway;
}

fn place(v: VIn, ii: u32) -> vec3f {
  let inst = instances[ii];
  let world = (inst.model * vec4f(v.pos, 1.0)).xyz;
  return world + windOffset(world, inst.model[3].xyz, v.color.a * inst.tint.a);
}

@vertex fn vs(v: VIn, @builtin(instance_index) ii: u32) -> Out {
  let inst = instances[ii];
  let world = place(v, ii);
  let n = normalize((inst.model * vec4f(v.normal.xyz, 0.0)).xyz);
  var albedo = pow(v.color.rgb, vec3f(2.2)) * inst.tint.rgb;
  albedo *= 0.9 + 0.2 * hash21(inst.model[3].xz);
  var clip = frame.viewProj * vec4f(world, 1.0);
  if (batch.x > 0.0) {
    let d = distance(inst.model[3].xyz, frame.cameraPos.xyz);
    let k = 1.0 - smoothstep(batch.x - batch.y, batch.x, d);
    let sunk = mix(inst.model[3].xyz, world, k);
    clip = select(frame.viewProj * vec4f(sunk, 1.0), vec4f(0.0, 0.0, 2.0, 1.0), k <= 0.0);
  }
  let g = v.normal.w;
  let glow = select(max(-g, 0.0) * step(0.0, inst.tint.a), g, g > 0.0);
  return Out(
    clip,
    world,
    n,
    albedo,
    glow,
    clamp(v.color.a * inst.tint.a, 0.0, 1.0),
    v.surf.x,
    v.pos,
    v.normal.xyz,
    u32(round(v.surf.y * 255.0)),
  );
}

@vertex fn vsShadow(v: VIn, @builtin(instance_index) ii: u32) -> @builtin(position) vec4f {
  return frame.lightViewProj * vec4f(place(v, ii), 1.0);
}

@fragment fn fs(in: Out) -> @location(0) vec4f {
  let p = in.local * 0.92;
  var grain: f32;
  var n = normalize(in.normal);
  if (frame.qualityParams.x < 0.5) {
    grain = textureSample(grainTiles, grainSampler, p.xz + vec2f(p.y, -p.y), in.pattern).r;
  } else {
    let sides = pow(abs(in.localNormal), vec3f(4.0));
    let weights = sides / max(dot(sides, vec3f(1.0)), 1e-5);
    grain = dot(weights, vec3f(
      textureSample(grainTiles, grainSampler, p.zy, in.pattern).r,
      textureSample(grainTiles, grainSampler, p.xz, in.pattern).r,
      textureSample(grainTiles, grainSampler, p.xy, in.pattern).r,
    ));
    n = reliefNormal(n, in.world, grain * 0.018);
  }
  let albedo = in.color * (1.0 + (grain - 0.5) * vec3f(0.98, 0.82, 0.7));
  let view = normalize(frame.cameraPos.xyz - in.world);
  let gloss = (1.0 - in.rough) * (1.0 - in.leaf);
  let back = pow(max(dot(-view, frame.sunDir.xyz), 0.0), 3.0) * in.leaf;
  let needSun = frame.sunDir.w > 0.001 && (dot(n, frame.sunDir.xyz) > -0.25 || gloss > 0.02);
  var cl = 1.0;
  var light = 0.0;
  if (needSun || back > 0.004) {
    cl = cloudLight(in.world);
    if (needSun) { light = shadowAt(in.world, n) * cl; }
  }
  var c = shadeWith(albedo, n, light, 1.0, 0.25) +
    albedo * (lampLight(in.world, n) + groundBounce(n)) +
    selfLit(albedo * in.glow * EMISSIVE);
  let wetTop = frame.weather2.y * smoothstep(0.3, 0.85, n.y) * (1.0 - in.leaf);
  c *= 1.0 - wetTop * 0.13;
  if (in.leaf > 0.3) { c *= mix(1.0, fieldAt(in.world.xz).x, 0.5); }
  let wetGloss = max(gloss, wetTop * 0.55);
  if (wetGloss > 0.02) {
    let hdir = normalize(view + frame.sunDir.xyz);
    c += frame.sunColor.rgb * frame.sunDir.w * light *
      pow(max(dot(n, hdir), 0.0), mix(12.0, 180.0, wetGloss * wetGloss)) * wetGloss * wetGloss * 0.6;
    c += skyColor(reflect(-view, n)) * pow(1.0 - max(dot(n, view), 0.0), 5.0) * wetGloss * 0.5;
  }
  let painterly = frame.lookParams.y;
  let rimPow = mix(3.0, 2.35, painterly);
  let rim = pow(clamp(1.0 - dot(n, view), 0.0, 1.0), rimPow) * (0.4 + 0.6 * max(n.y, 0.0));
  c += albedo * mix(frame.skyHorizon.rgb, frame.skyZenith.rgb, max(n.y, 0.0)) *
    frame.sunColor.w * rim * mix(0.6, 0.92, painterly);
  if (painterly > 0.01 && in.leaf < 0.25) {
    let upLift = smoothstep(0.15, 0.95, n.y) * (1.0 - in.rough * 0.5) * 0.14 * painterly;
    c += albedo * mix(vec3f(1.0, 0.94, 0.82), vec3f(0.72, 0.78, 1.0), frame.extra.x) * upLift;
  }
  if (back > 0.004) {
    c += albedo * frame.sunColor.rgb * frame.sunDir.w * back * 0.45 * cl;
  }
  return vec4f(fog(c, in.world), 1.0);
}
`;

const cullShader = `
struct Instance { model: mat4x4f, tint: vec4f };
struct Args {
  indexCount: u32,
  instanceCount: atomic<u32>,
  firstIndex: u32,
  baseVertex: i32,
  firstInstance: u32,
};
struct Cull { planes: array<vec4f, 6>, eye: vec3f, fade: f32, count: u32, templates: u32, lod: f32 };
@group(0) @binding(0) var<uniform> cull: Cull;
@group(0) @binding(1) var<storage, read> src: array<Instance>;
@group(0) @binding(2) var<storage, read> templates: array<u32>;
@group(0) @binding(3) var<storage, read> radii: array<f32>;
@group(0) @binding(4) var<storage, read_write> dst: array<Instance>;
@group(0) @binding(5) var<storage, read_write> args: array<Args>;

@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= cull.count) { return; }
  let inst = src[i];
  let t = templates[i];
  let m = inst.model;
  let c = m[3].xyz;
  let r = radii[t] * max(length(m[0].xyz), max(length(m[1].xyz), length(m[2].xyz))) + 0.5;
  for (var p = 0; p < 6; p++) {
    let plane = cull.planes[p];
    if (dot(plane.xyz, c) + plane.w < -r * length(plane.xyz)) { return; }
  }
  let d = distance(c, cull.eye);
  if (cull.fade > 0.0 && d > cull.fade) { return; }
  let slot = select(t, cull.templates + t, d >= cull.lod);
  let k = atomicAdd(&args[slot].instanceCount, 1u);
  dst[args[slot].firstInstance + k] = inst;
}
`;

const ARGS_BYTES = 20;

interface CullView {
  instances: GPUBuffer;
  args: GPUBuffer;
  uniform: GPUBuffer;
  cullGroup: GPUBindGroup | null;
  drawGroup: GPUBindGroup;
}

const vertexLayout: GPUVertexBufferLayout = {
  arrayStride: VERTEX_BYTES,
  attributes: [
    { shaderLocation: 0, offset: 0, format: "float32x3" },
    { shaderLocation: 1, offset: 12, format: "snorm8x4" },
    { shaderLocation: 2, offset: 16, format: "unorm8x4" },
    { shaderLocation: 3, offset: 20, format: "unorm8x4" },
  ],
};

export class ModelBatch {
  private buffer: GPUBuffer | null = null;
  private params: GPUBuffer | null = null;
  bindGroup: GPUBindGroup | null = null;
  private ids: GPUBuffer | null = null;
  templates = 0;
  private argsInit = new Uint32Array(0);
  views: CullView[] = [];
  private boundRadii: GPUBuffer | null = null;
  private cullData = new Float32Array(32);
  private cullU32 = new Uint32Array(this.cullData.buffer);

  constructor(readonly instances: InstanceBatch, readonly fade = 0, readonly cullViews = 0) {}

  upload(
    device: GPUDevice,
    layout: GPUBindGroupLayout,
    templates: number,
    cull: { layout: GPUBindGroupLayout; radii: GPUBuffer } | null,
  ) {
    const batch = this.instances;
    batch.sort(templates);
    this.templates = templates;
    if (!batch.count) return;
    const bytes = batch.count * INSTANCE_FLOATS * 4;
    if (!this.params) {
      this.params = createDataBuffer(
        device,
        new Float32Array([this.fade, this.fade * 0.2, 0, 0]),
        GPUBufferUsage.UNIFORM,
      );
    }
    const views = cull ? this.cullViews : 0;
    const argsTooSmall = views > 0 && (this.views[0]?.args.size ?? 0) < templates * 2 * ARGS_BYTES;
    if (!this.buffer || this.buffer.size < bytes || this.views.length !== views || argsTooSmall) {
      this.buffer?.destroy();
      this.ids?.destroy();
      for (const view of this.views) {
        view.instances.destroy();
        view.args.destroy();
        view.uniform.destroy();
      }
      const size = Math.max(bytes * 2, 4096);
      const storage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
      this.buffer = device.createBuffer({ size, usage: storage });
      this.ids = device.createBuffer({ size: (size / (INSTANCE_FLOATS * 4)) * 4, usage: storage });
      this.bindGroup = device.createBindGroup({
        layout,
        entries: [
          { binding: 0, resource: { buffer: this.buffer } },
          { binding: 1, resource: { buffer: this.params } },
        ],
      });
      this.views = [];
      for (let v = 0; v < views; v++) {
        const instances = device.createBuffer({ size: size * 2, usage: GPUBufferUsage.STORAGE });
        const args = device.createBuffer({
          size: Math.max(ARGS_BYTES, templates * 2 * ARGS_BYTES),
          usage: GPUBufferUsage.INDIRECT | storage,
        });
        const uniform = device.createBuffer({
          size: this.cullData.byteLength,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        this.views.push({
          instances,
          args,
          uniform,
          cullGroup: null,
          drawGroup: device.createBindGroup({
            layout,
            entries: [
              { binding: 0, resource: { buffer: instances } },
              { binding: 1, resource: { buffer: this.params } },
            ],
          }),
        });
      }
    }
    device.queue.writeBuffer(this.buffer, 0, batch.sorted, 0, batch.count * INSTANCE_FLOATS);
    if (views) device.queue.writeBuffer(this.ids!, 0, batch.sortedIds, 0, batch.count);
    this.boundRadii = null;
  }

  cull(
    device: GPUDevice,
    pass: GPUComputePassEncoder,
    v: number,
    planes: Float32Array,
    eye: Vec3,
    ranges: MeshRange[],
    cull: { layout: GPUBindGroupLayout; radii: GPUBuffer },
    lod: number,
  ) {
    const view = this.views[v];
    if (!view || !this.instances.count) return;
    if (this.boundRadii !== cull.radii) {
      this.boundRadii = cull.radii;
      for (const w of this.views) {
        w.cullGroup = device.createBindGroup({
          layout: cull.layout,
          entries: [
            { binding: 0, resource: { buffer: w.uniform } },
            { binding: 1, resource: { buffer: this.buffer! } },
            { binding: 2, resource: { buffer: this.ids! } },
            { binding: 3, resource: { buffer: cull.radii } },
            { binding: 4, resource: { buffer: w.instances } },
            { binding: 5, resource: { buffer: w.args } },
          ],
        });
      }
    }
    if (v === 0) this.fillArgs(ranges);
    const d = this.cullData;
    d.set(planes, 0);
    d.set(eye, 24);
    d[27] = this.fade;
    this.cullU32[28] = this.instances.count;
    this.cullU32[29] = this.templates;
    d[30] = lod;
    device.queue.writeBuffer(view.uniform, 0, d);
    device.queue.writeBuffer(view.args, 0, this.argsInit);
    pass.setBindGroup(0, view.cullGroup!);
    pass.dispatchWorkgroups(Math.ceil(this.instances.count / 64));
  }

  private fillArgs(ranges: MeshRange[]) {
    const n = this.templates;
    const batch = this.instances;
    if (this.argsInit.length !== n * 10) this.argsInit = new Uint32Array(n * 10);
    const args = this.argsInit;
    for (let t = 0; t < n; t++) {
      const range = ranges[t];
      args[t * 5] = range ? range.indexCount : 0;
      args[t * 5 + 1] = 0;
      args[t * 5 + 2] = range ? range.firstIndex : 0;
      args[t * 5 + 3] = range ? range.baseVertex : 0;
      args[t * 5 + 4] = batch.first[t];
      const low = range?.low;
      args[(n + t) * 5] = low ? low.indexCount : 0;
      args[(n + t) * 5 + 1] = 0;
      args[(n + t) * 5 + 2] = low ? low.firstIndex : 0;
      args[(n + t) * 5 + 3] = low ? low.baseVertex : 0;
      args[(n + t) * 5 + 4] = batch.count + batch.first[t];
    }
  }

  destroy() {
    this.buffer?.destroy();
    this.params?.destroy();
    this.ids?.destroy();
    for (const view of this.views) {
      view.instances.destroy();
      view.args.destroy();
      view.uniform.destroy();
    }
  }
}

export interface ModelPipelines {
  culling: { pipeline: GPUComputePipeline; layout: GPUBindGroupLayout } | null;
  layout: GPUBindGroupLayout;
  pipeline: GPURenderPipeline;
  shadowPipeline: GPURenderPipeline;
}

export async function compileModels(device: GPUDevice, layouts: Layouts): Promise<ModelPipelines> {
  let culling: Promise<ModelPipelines["culling"]> = Promise.resolve(null);
  if (device.features.has("indirect-first-instance")) {
    const C = GPUShaderStage.COMPUTE;
    const storage = (binding: number, type: GPUBufferBindingType): GPUBindGroupLayoutEntry => ({
      binding,
      visibility: C,
      buffer: { type },
    });
    const layout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: C, buffer: {} },
        storage(1, "read-only-storage"),
        storage(2, "read-only-storage"),
        storage(3, "read-only-storage"),
        storage(4, "storage"),
        storage(5, "storage"),
      ],
    });
    culling = device.createComputePipelineAsync({
      label: "models-cull",
      layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
      compute: {
        module: device.createShaderModule({ code: cullShader, label: "models-cull" }),
        entryPoint: "main",
      },
    }).then((pipeline) => ({ layout, pipeline }));
  }
  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: {} },
    ],
  });
  const module = device.createShaderModule({ code: modelShader, label: "models" });
  const pipeline = device.createRenderPipelineAsync({
    label: "models",
    layout: device.createPipelineLayout({ bindGroupLayouts: [layouts.frame, layout] }),
    vertex: { module, entryPoint: "vs", buffers: [vertexLayout] },
    fragment: { module, entryPoint: "fs", targets: [{ format: layouts.colorFormat }] },
    primitive: { topology: "triangle-list", cullMode: "back" },
    depthStencil: { format: layouts.depthFormat, depthWriteEnabled: true, depthCompare: "less" },
    multisample: { count: layouts.samples },
  });
  const shadowPipeline = device.createRenderPipelineAsync({
    label: "models-shadow",
    layout: device.createPipelineLayout({ bindGroupLayouts: [layouts.shadowFrame, layout] }),
    vertex: { module, entryPoint: "vsShadow", buffers: [vertexLayout] },
    primitive: { topology: "triangle-list", cullMode: "back" },
    depthStencil: {
      format: "depth32float",
      depthWriteEnabled: true,
      depthCompare: "less",
      depthBias: 2,
      depthBiasSlopeScale: 2.5,
    },
  });
  const [cullingResult, mainPipeline, shadow] = await Promise.all([
    culling,
    pipeline,
    shadowPipeline,
  ]);
  return { culling: cullingResult, layout, pipeline: mainPipeline, shadowPipeline: shadow };
}

export class ModelRenderer {
  readonly layout: GPUBindGroupLayout;
  private pipeline: GPURenderPipeline;
  private shadowPipeline: GPURenderPipeline;
  private vertices: GPUBuffer | null = null;
  private indices: GPUBuffer | null = null;
  private ranges: MeshRange[] = [];
  private libraryVersion = -1;
  private culling: { pipeline: GPUComputePipeline; layout: GPUBindGroupLayout } | null = null;
  private radii: GPUBuffer | null = null;
  private cullBind: { layout: GPUBindGroupLayout; radii: GPUBuffer } | null = null;

  constructor(
    private device: GPUDevice,
    readonly library: MeshLibrary,
    compiled: ModelPipelines,
  ) {
    this.culling = compiled.culling;
    this.layout = compiled.layout;
    this.pipeline = compiled.pipeline;
    this.shadowPipeline = compiled.shadowPipeline;
  }

  private syncLibrary() {
    if (this.libraryVersion === this.library.version) return;
    this.libraryVersion = this.library.version;
    const { vertices, indices, ranges } = this.library.pack();
    this.vertices?.destroy();
    this.indices?.destroy();
    this.vertices = createDataBuffer(this.device, vertices, GPUBufferUsage.VERTEX);
    this.indices = createDataBuffer(this.device, indices, GPUBufferUsage.INDEX);
    this.ranges = ranges;
    if (this.culling) {
      const radii = new Float32Array(Math.max(1, ranges.length));
      for (let i = 0; i < ranges.length; i++) radii[i] = ranges[i].radius;
      this.radii?.destroy();
      this.radii = createDataBuffer(this.device, radii, GPUBufferUsage.STORAGE);
      this.cullBind = { layout: this.culling.layout, radii: this.radii };
    }
  }

  destroy() {
    this.vertices?.destroy();
    this.indices?.destroy();
    this.radii?.destroy();
  }

  upload(batch: ModelBatch) {
    this.syncLibrary();
    batch.upload(this.device, this.layout, this.library.size, this.cullBind);
  }

  cull(
    pass: GPUComputePassEncoder,
    batch: ModelBatch,
    view: number,
    planes: Float32Array,
    eye: Vec3,
    lod: number,
  ) {
    if (!this.culling || !this.cullBind) return;
    pass.setPipeline(this.culling.pipeline);
    batch.cull(this.device, pass, view, planes, eye, this.ranges, this.cullBind, lod);
  }

  draw(pass: GPURenderPassEncoder, batch: ModelBatch, view = 0) {
    this.drawWith(pass, this.pipeline, batch, view, false);
  }

  drawShadow(pass: GPURenderPassEncoder, batch: ModelBatch, view = 0) {
    this.drawWith(pass, this.shadowPipeline, batch, view, true);
  }

  private drawWith(
    pass: GPURenderPassEncoder,
    pipeline: GPURenderPipeline,
    batch: ModelBatch,
    view: number,
    low: boolean,
  ) {
    const instances = batch.instances;
    if (!instances.count || !batch.bindGroup || !this.vertices || !this.indices) return;
    const culled = batch.views[view];
    pass.setPipeline(pipeline);
    pass.setBindGroup(1, culled ? culled.drawGroup : batch.bindGroup);
    pass.setVertexBuffer(0, this.vertices);
    pass.setIndexBuffer(this.indices, "uint32");
    for (let t = 0; t < this.ranges.length; t++) {
      const count = instances.counts[t];
      if (!count) continue;
      if (culled) {
        pass.drawIndexedIndirect(culled.args, t * ARGS_BYTES);
        pass.drawIndexedIndirect(culled.args, (batch.templates + t) * ARGS_BYTES);
        continue;
      }
      const range = low ? this.ranges[t].low : this.ranges[t];
      pass.drawIndexed(
        range.indexCount,
        count,
        range.firstIndex,
        range.baseVertex,
        instances.first[t],
      );
    }
  }
}

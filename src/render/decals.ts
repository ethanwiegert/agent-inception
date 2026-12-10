import type { Mat4 } from "../math.ts";
import { type Expression, type FloatseeArt, isPixelArt, type PixelArt } from "../sim/floatsee.ts";
import { drawExpression, drawTeePreset } from "./floatsee_art.ts";
import { frameWgsl, lightingWgsl } from "./frame.ts";
import { createDataBuffer, PREMULTIPLIED_BLEND } from "./gpu_util.ts";
import type { Layouts } from "./renderer.ts";

const TEX_SIZE = 64;
const MAX_LAYERS = 96;
const DECAL_FLOATS = 20;

export const DECAL_FLAT = 0;
export const DECAL_SPHERE = 1;
export const DECAL_CYL = 2;

const decalShader = frameWgsl + lightingWgsl + `
struct DecalInst {
  model: mat4x4f,
  params: vec4f,
};
@group(1) @binding(0) var<storage, read> instances: array<DecalInst>;
@group(1) @binding(1) var atlas: texture_2d_array<f32>;
@group(1) @binding(2) var smp: sampler;

struct VIn {
  @location(0) pos: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
};

struct Out {
  @builtin(position) pos: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) @interpolate(flat) params: vec4f,
};

@vertex fn vs(v: VIn, @builtin(instance_index) ii: u32) -> Out {
  let inst = instances[ii];
  let world = (inst.model * vec4f(v.pos, 1.0)).xyz;
  let n = normalize((inst.model * vec4f(v.normal, 0.0)).xyz);
  return Out(frame.viewProj * vec4f(world, 1.0), world, n, v.uv, inst.params);
}

@fragment fn fs(in: Out) -> @location(0) vec4f {
  let layer = i32(in.params.x + 0.5);
  let tex = textureSample(atlas, smp, in.uv, layer);
  let a = tex.a * in.params.w;
  if (a < 0.02) { discard; }
  let linear = pow(tex.rgb, vec3f(2.2));
  var c = vec3f(0.0);
  if (in.params.y > 0.5) {
    let luma = dot(linear, vec3f(0.299, 0.587, 0.114));
    let glowCore = smoothstep(0.14, 0.52, luma);
    let nightBoost = mix(1.0, 1.55, frame.extra.x);
    let mult = mix(0.45, in.params.z * nightBoost, glowCore);
    c = selfLit(linear * mult);
  } else {
    c = shade(linear, normalize(in.normal), in.world, 1.0, 0.25);
  }
  return vec4f(fog(c, in.world) * a, a);
}
`;

interface ShapeSlice {
  firstIndex: number;
  indexCount: number;
}

function buildDecalGeometry(): {
  vertices: Float32Array<ArrayBuffer>;
  indices: Uint16Array<ArrayBuffer>;
  slices: ShapeSlice[];
} {
  const verts: number[] = [];
  const idx: number[] = [];
  const slices: ShapeSlice[] = [];

  const pushPatch = (
    nx: number,
    ny: number,
    evalPt: (u: number, v: number) => [number, number, number, number, number, number],
  ) => {
    const firstIndex = idx.length;
    const base = verts.length / 8;
    for (let j = 0; j <= ny; j++) {
      const v = j / ny;
      for (let i = 0; i <= nx; i++) {
        const u = i / nx;
        const [x, y, z, nmx, nmy, nmz] = evalPt(u, v);
        verts.push(x, y, z, nmx, nmy, nmz, u, 1 - v);
      }
    }
    const stride = nx + 1;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const q = base + j * stride + i;
        idx.push(q, q + 1, q + stride + 1, q, q + stride + 1, q + stride);
      }
    }
    slices.push({ firstIndex, indexCount: idx.length - firstIndex });
  };

  pushPatch(1, 1, (u, v) => [u - 0.5, v - 0.5, 0, 0, 0, 1]);
  pushPatch(4, 4, (u, v) => {
    const ax = (u - 0.5) * 0.92;
    const ay = (v - 0.5) * 0.78;
    const ca = Math.cos(ax);
    const sa = Math.sin(ax);
    const cb = Math.cos(ay);
    const sb = Math.sin(ay);
    const nx = sa * cb;
    const ny = sb;
    const nz = ca * cb;
    return [nx * 0.54, ny * 0.54, (nz - 1) * 0.54, nx, ny, nz];
  });
  pushPatch(5, 1, (u, v) => {
    const ax = (u - 0.5) * 1.02;
    const nx = Math.sin(ax);
    const nz = Math.cos(ax);
    return [nx * 0.5, v - 0.5, (nz - 1) * 0.5, nx, 0, nz];
  });

  return {
    vertices: new Float32Array(verts),
    indices: new Uint16Array(idx),
    slices,
  };
}

const pixelArtKeyCache = new WeakMap<PixelArt, string>();

function artKey(art: FloatseeArt): string {
  if (typeof art === "string") return art;
  let cached = pixelArtKeyCache.get(art);
  if (!cached) {
    cached = JSON.stringify(art);
    pixelArtKeyCache.set(art, cached);
  }
  return cached;
}

export interface DecalPipelines {
  layout: GPUBindGroupLayout;
  pipeline: GPURenderPipeline;
}

export async function compileDecals(device: GPUDevice, layouts: Layouts): Promise<DecalPipelines> {
  const layout = device.createBindGroupLayout({
    entries: [
      {
        binding: 0,
        visibility: GPUShaderStage.VERTEX,
        buffer: { type: "read-only-storage" },
      },
      {
        binding: 1,
        visibility: GPUShaderStage.FRAGMENT,
        texture: { sampleType: "float", viewDimension: "2d-array" },
      },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
    ],
  });
  const module = device.createShaderModule({ code: decalShader, label: "floatsee-decals" });
  const pipeline = await device.createRenderPipelineAsync({
    label: "floatsee-decals",
    layout: device.createPipelineLayout({ bindGroupLayouts: [layouts.frame, layout] }),
    vertex: {
      module,
      entryPoint: "vs",
      buffers: [{
        arrayStride: 8 * 4,
        attributes: [
          { shaderLocation: 0, offset: 0, format: "float32x3" },
          { shaderLocation: 1, offset: 12, format: "float32x3" },
          { shaderLocation: 2, offset: 24, format: "float32x2" },
        ],
      }],
    },
    fragment: {
      module,
      entryPoint: "fs",
      targets: [{ format: layouts.colorFormat, blend: PREMULTIPLIED_BLEND }],
    },
    primitive: { topology: "triangle-list", cullMode: "back" },
    depthStencil: {
      format: layouts.depthFormat,
      depthWriteEnabled: false,
      depthCompare: "less-equal",
      depthBias: -2,
      depthBiasSlopeScale: -1,
    },
    multisample: { count: layouts.samples },
  });
  return { layout, pipeline };
}

export class FloatseeDecals {
  private pipeline: GPURenderPipeline;
  private bindLayout: GPUBindGroupLayout;
  private vertexBuffer: GPUBuffer;
  private indexBuffer: GPUBuffer;
  private slices: ShapeSlice[];
  private atlas: GPUTexture;
  private sampler: GPUSampler;
  private instBuffer: GPUBuffer;
  private instCapacity = 64;
  private bindGroup: GPUBindGroup;

  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private layerByKey = new Map<string, number>();
  private nextLayer = 0;

  private bucketData: [Float32Array, Float32Array, Float32Array] = [
    new Float32Array(32 * DECAL_FLOATS),
    new Float32Array(32 * DECAL_FLOATS),
    new Float32Array(16 * DECAL_FLOATS),
  ];
  private bucketCounts: [number, number, number] = [0, 0, 0];
  private uploadBuf = new Float32Array(64 * DECAL_FLOATS);
  private drawCounts: [number, number, number] = [0, 0, 0];
  private drawOffsets: [number, number, number] = [0, 0, 0];

  constructor(private device: GPUDevice, compiled: DecalPipelines) {
    this.pipeline = compiled.pipeline;
    this.bindLayout = compiled.layout;
    const geom = buildDecalGeometry();
    this.slices = geom.slices;
    this.vertexBuffer = createDataBuffer(device, geom.vertices, GPUBufferUsage.VERTEX);
    this.indexBuffer = createDataBuffer(device, geom.indices, GPUBufferUsage.INDEX);

    this.atlas = device.createTexture({
      size: [TEX_SIZE, TEX_SIZE, MAX_LAYERS],
      format: "rgba8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.sampler = device.createSampler({
      magFilter: "linear",
      minFilter: "linear",
      addressModeU: "clamp-to-edge",
      addressModeV: "clamp-to-edge",
    });

    this.instBuffer = device.createBuffer({
      size: this.instCapacity * DECAL_FLOATS * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.bindGroup = this.makeBindGroup();

    this.canvas = document.createElement("canvas");
    this.canvas.width = TEX_SIZE;
    this.canvas.height = TEX_SIZE;
    this.ctx = this.canvas.getContext("2d", { willReadFrequently: true })!;
  }

  private makeBindGroup(): GPUBindGroup {
    return this.device.createBindGroup({
      layout: this.bindLayout,
      entries: [
        { binding: 0, resource: { buffer: this.instBuffer } },
        { binding: 1, resource: this.atlas.createView({ dimension: "2d-array" }) },
        { binding: 2, resource: this.sampler },
      ],
    });
  }

  clear() {
    this.bucketCounts[0] = 0;
    this.bucketCounts[1] = 0;
    this.bucketCounts[2] = 0;
  }

  add(
    shape: number,
    model: Mat4,
    layer: number,
    emissive: boolean,
    boost = 1.6,
    alpha = 1,
  ) {
    if (layer < 0) return;
    const slot = shape >= 0 && shape < 3 ? shape : 0;
    const index = this.bucketCounts[slot];
    let buf = this.bucketData[slot];
    const needed = (index + 1) * DECAL_FLOATS;
    if (buf.length < needed) {
      const grown = new Float32Array(Math.max(needed, buf.length * 2));
      grown.set(buf);
      buf = this.bucketData[slot] = grown;
    }
    const offset = index * DECAL_FLOATS;
    buf.set(model, offset);
    buf[offset + 16] = layer;
    buf[offset + 17] = emissive ? 1 : 0;
    buf[offset + 18] = boost;
    buf[offset + 19] = alpha;
    this.bucketCounts[slot] = index + 1;
  }

  teeLayer(art: FloatseeArt): number {
    if (art === "none") return -1;
    const key = "tee:" + artKey(art);
    const hit = this.layerByKey.get(key);
    if (hit !== undefined) return hit;
    const layer = this.allocLayer(key);
    this.renderTee(layer, art);
    return layer;
  }

  expressionLayer(mood: Expression, custom: FloatseeArt | undefined, glowHex: string): number {
    const key = `expr:${mood}:${glowHex}:${custom ? artKey(custom) : "classic"}`;
    const hit = this.layerByKey.get(key);
    if (hit !== undefined) return hit;
    const layer = this.allocLayer(key);
    this.renderExpression(layer, mood, custom, glowHex);
    return layer;
  }

  private allocLayer(key: string): number {
    const layer = this.nextLayer % MAX_LAYERS;
    if (this.nextLayer >= MAX_LAYERS) {
      for (const [k, v] of this.layerByKey) {
        if (v === layer) this.layerByKey.delete(k);
      }
    }
    this.nextLayer++;
    this.layerByKey.set(key, layer);
    return layer;
  }

  private uploadCanvas(layer: number) {
    const img = this.ctx.getImageData(0, 0, TEX_SIZE, TEX_SIZE);
    this.device.queue.writeTexture(
      { texture: this.atlas, origin: [0, 0, layer] },
      img.data,
      { bytesPerRow: TEX_SIZE * 4, rowsPerImage: TEX_SIZE },
      [TEX_SIZE, TEX_SIZE, 1],
    );
  }

  private renderDataUrl(layer: number, url: string) {
    this.ctx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);
    this.uploadCanvas(layer);
    const img = new Image();
    img.onload = () => {
      this.ctx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);
      this.ctx.imageSmoothingEnabled = img.width > 24 || img.height > 24;
      this.ctx.drawImage(img, 0, 0, TEX_SIZE, TEX_SIZE);
      this.uploadCanvas(layer);
    };
    img.src = url;
  }

  private renderPixelArt(layer: number, art: PixelArt, bg?: string) {
    const { ctx } = this;
    ctx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);
    if (bg) {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    }
    const rows = art.pixels.length;
    const cols = art.pixels[0]?.length ?? 1;
    const cell = Math.floor(TEX_SIZE / Math.max(rows, cols));
    const ox = Math.floor((TEX_SIZE - cols * cell) / 2);
    const oy = Math.floor((TEX_SIZE - rows * cell) / 2);
    for (let r = 0; r < rows; r++) {
      const row = art.pixels[r];
      for (let c = 0; c < cols; c++) {
        const col = art.palette[row[c]];
        if (!col) continue;
        ctx.fillStyle = col;
        ctx.fillRect(ox + c * cell, oy + r * cell, cell, cell);
      }
    }
    this.uploadCanvas(layer);
  }

  private renderTee(layer: number, art: FloatseeArt) {
    if (isPixelArt(art)) {
      this.renderPixelArt(layer, art, "#f2e5c8");
      return;
    }
    if (art.startsWith("data:")) {
      this.renderDataUrl(layer, art);
      return;
    }
    this.ctx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);
    drawTeePreset(this.ctx, art, TEX_SIZE);
    this.uploadCanvas(layer);
  }

  private renderExpression(
    layer: number,
    mood: Expression,
    custom: FloatseeArt | undefined,
    glowHex: string,
  ) {
    if (custom && isPixelArt(custom)) {
      this.renderPixelArt(layer, custom);
      return;
    }
    if (typeof custom === "string" && custom.startsWith("data:")) {
      this.renderDataUrl(layer, custom);
      return;
    }
    const style = typeof custom === "string" ? custom : "classic";
    this.ctx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);
    drawExpression(this.ctx, mood, style, glowHex, TEX_SIZE);
    this.uploadCanvas(layer);
  }

  upload() {
    let total = 0;
    for (let s = 0; s < 3; s++) {
      const count = this.bucketCounts[s];
      this.drawOffsets[s] = total;
      this.drawCounts[s] = count;
      total += count;
    }
    if (total === 0) return;
    if (total > this.instCapacity) {
      while (this.instCapacity < total) this.instCapacity *= 2;
      this.instBuffer.destroy();
      this.instBuffer = this.device.createBuffer({
        size: this.instCapacity * DECAL_FLOATS * 4,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      this.bindGroup = this.makeBindGroup();
    }
    if (this.uploadBuf.length < total * DECAL_FLOATS) {
      this.uploadBuf = new Float32Array(this.instCapacity * DECAL_FLOATS);
    }
    let offset = 0;
    for (let s = 0; s < 3; s++) {
      const floats = this.bucketCounts[s] * DECAL_FLOATS;
      if (!floats) continue;
      this.uploadBuf.set(this.bucketData[s].subarray(0, floats), offset);
      offset += floats;
    }
    this.device.queue.writeBuffer(this.instBuffer, 0, this.uploadBuf, 0, total * DECAL_FLOATS);
  }

  draw(pass: GPURenderPassEncoder) {
    if (this.drawCounts[0] + this.drawCounts[1] + this.drawCounts[2] === 0) return;
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(1, this.bindGroup);
    pass.setVertexBuffer(0, this.vertexBuffer);
    pass.setIndexBuffer(this.indexBuffer, "uint16");
    for (let s = 0; s < 3; s++) {
      const count = this.drawCounts[s];
      if (!count) continue;
      const slice = this.slices[s];
      pass.drawIndexed(slice.indexCount, count, slice.firstIndex, 0, this.drawOffsets[s]);
    }
  }

  destroy() {
    this.vertexBuffer.destroy();
    this.indexBuffer.destroy();
    this.atlas.destroy();
    this.instBuffer.destroy();
  }
}

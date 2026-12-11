import { aabbVisible } from "../math.ts";
import { type BlockRegistry, MAX_BLOCKS, Pattern } from "../sim/blocks.ts";
import { CHUNK, World } from "../sim/world.ts";
import { createDataBuffer, srgbToLinear } from "./gpu_util.ts";
import { meshChunk } from "./mesher.ts";
import type { Layouts } from "./renderer.ts";
import type { SurfaceTexture } from "./surface.ts";
import { terrainShader } from "./terrain_shader.ts";

export interface PremeshedChunks {
  versions: Uint32Array;
  verts: (Uint32Array | null)[];
}

interface ChunkMesh {
  buffer: GPUBuffer | null;
  quads: number;
  version: number;
}

export interface TerrainPipelines {
  chunkLayout: GPUBindGroupLayout;
  pipeline: GPURenderPipeline;
  shadowPipeline: GPURenderPipeline;
}

export async function compileTerrain(
  device: GPUDevice,
  layouts: Layouts,
): Promise<TerrainPipelines> {
  const storage = (binding: number, visibility: number): GPUBindGroupLayoutEntry => ({
    binding,
    visibility,
    buffer: { type: "read-only-storage" },
  });
  const chunkLayout = device.createBindGroupLayout({
    entries: [
      storage(0, GPUShaderStage.VERTEX),
      storage(1, GPUShaderStage.FRAGMENT),
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "uint" } },
    ],
  });
  const module = device.createShaderModule({ code: terrainShader, label: "terrain" });
  const vertex: GPUVertexState = {
    module,
    entryPoint: "vs",
    buffers: [{
      arrayStride: 8,
      attributes: [
        { shaderLocation: 0, offset: 0, format: "uint32" },
        { shaderLocation: 1, offset: 4, format: "uint32" },
      ],
    }],
  };
  const pipeline = device.createRenderPipelineAsync({
    label: "terrain",
    layout: device.createPipelineLayout({ bindGroupLayouts: [layouts.frame, chunkLayout] }),
    vertex,
    fragment: { module, entryPoint: "fs", targets: [{ format: layouts.colorFormat }] },
    primitive: { topology: "triangle-list", cullMode: "back" },
    depthStencil: { format: layouts.depthFormat, depthWriteEnabled: true, depthCompare: "less" },
    multisample: { count: layouts.samples },
  });
  const shadowPipeline = device.createRenderPipelineAsync({
    label: "terrain-shadow",
    layout: device.createPipelineLayout({
      bindGroupLayouts: [layouts.shadowFrame, chunkLayout],
    }),
    vertex: { ...vertex, entryPoint: "vsShadow" },
    primitive: { topology: "triangle-list", cullMode: "back" },
    depthStencil: {
      format: "depth32float",
      depthWriteEnabled: true,
      depthCompare: "less",
      depthBias: 2,
      depthBiasSlopeScale: 2.5,
    },
  });
  const [mainPipeline, shadow] = await Promise.all([pipeline, shadowPipeline]);
  return { chunkLayout, pipeline: mainPipeline, shadowPipeline: shadow };
}

const INITIAL_CPU_CHUNKS = 32;
const INITIAL_BUDGET_MS = 8;
const PREMESHED_CHUNKS_PER_FRAME = 64;
const PREMESHED_BUDGET_MS = 6;

export class TerrainRenderer {
  totalQuads = 0;
  private chunks: ChunkMesh[];
  private maxY: Float32Array;
  private dirtyChunks: number[] = [];
  private indexBuffer: GPUBuffer | null = null;
  private originBuffer: GPUBuffer;
  private indexQuads = 0;
  private bindGroup: GPUBindGroup;
  private paletteBuffer: GPUBuffer;
  private palette = new Float32Array(MAX_BLOCKS * 4);
  private paletteVersion = -1;
  private warmedUp = false;
  private pipeline: GPURenderPipeline;
  private shadowPipeline: GPURenderPipeline;
  private premeshed: PremeshedChunks | null = null;
  private premeshedRemaining = 0;

  constructor(
    private device: GPUDevice,
    private world: World,
    surface: SurfaceTexture,
    compiled: TerrainPipelines,
  ) {
    this.pipeline = compiled.pipeline;
    this.shadowPipeline = compiled.shadowPipeline;
    const chunkCount = world.chunksX * world.chunksZ;
    this.chunks = Array.from(
      { length: chunkCount },
      () => ({ buffer: null, quads: 0, version: 0 }),
    );
    this.maxY = new Float32Array(chunkCount);
    for (let i = 0; i < chunkCount; i++) this.computeChunkMaxY(i);

    const origins = new Float32Array(chunkCount * 4);
    for (let i = 0; i < chunkCount; i++) {
      origins[i * 4] = (i % world.chunksX) * CHUNK;
      origins[i * 4 + 2] = Math.floor(i / world.chunksX) * CHUNK;
    }
    this.originBuffer = createDataBuffer(device, origins, GPUBufferUsage.STORAGE, "chunk-origins");
    this.paletteBuffer = device.createBuffer({
      label: "block-palette",
      size: this.palette.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    this.bindGroup = device.createBindGroup({
      layout: compiled.chunkLayout,
      entries: [
        { binding: 0, resource: { buffer: this.originBuffer } },
        { binding: 1, resource: { buffer: this.paletteBuffer } },
        { binding: 2, resource: surface.view },
      ],
    });
  }

  setPremeshed(premeshed: PremeshedChunks) {
    this.premeshed = premeshed;
    let count = 0;
    for (let i = 0; i < premeshed.verts.length; i++) {
      if (premeshed.verts[i] !== null) count++;
    }
    this.premeshedRemaining = count;
  }

  hasDirtyChunks(): boolean {
    for (let i = 0; i < this.chunks.length; i++) {
      if (this.chunks[i].version !== this.world.chunkVersion[i]) return true;
    }
    return false;
  }

  setBlocks(blocks: BlockRegistry) {
    if (blocks.version === this.paletteVersion) return;
    this.paletteVersion = blocks.version;
    for (let id = 0; id < MAX_BLOCKS; id++) {
      const def = blocks.get(id);
      if (!def) continue;
      const offset = id * 4;
      const color = def.color;
      this.palette[offset] = srgbToLinear(color >> 16);
      this.palette[offset + 1] = srgbToLinear((color >> 8) & 255);
      this.palette[offset + 2] = srgbToLinear(color & 255);
      this.palette[offset + 3] = Pattern[def.pattern] + Math.min(0.99, def.glows);
    }
    this.device.queue.writeBuffer(this.paletteBuffer, 0, this.palette);
  }

  private computeChunkMaxY(index: number) {
    const { world } = this;
    const chunksX = world.chunksX;
    const ox = (index % chunksX) * CHUNK;
    const oz = Math.floor(index / chunksX) * CHUNK;
    const endZ = Math.min(world.sizeZ, oz + CHUNK);
    const endX = Math.min(world.sizeX, ox + CHUNK);
    let maxHeight = 0;
    for (let z = oz; z < endZ; z++) {
      const row = z * world.sizeX;
      for (let x = ox; x < endX; x++) {
        const top = world.top[row + x] + 1;
        if (top > maxHeight) maxHeight = top;
      }
    }
    this.maxY[index] = maxHeight;
  }

  update(cameraX = 0, cameraZ = 0, maxChunks = 4, budgetMs = 2): number {
    const dirty = this.dirtyChunks;
    dirty.length = 0;
    for (let i = 0; i < this.chunks.length; i++) {
      if (this.chunks[i].version !== this.world.chunkVersion[i]) dirty.push(i);
    }
    if (!dirty.length) {
      this.warmedUp = true;
      this.premeshed = null;
      this.premeshedRemaining = 0;
      return 0;
    }
    if (dirty.length > 1) {
      const cx = this.world.chunksX;
      dirty.sort((a, b) => {
        const ax = (a % cx) * CHUNK + CHUNK / 2 - cameraX;
        const az = Math.floor(a / cx) * CHUNK + CHUNK / 2 - cameraZ;
        const bx = (b % cx) * CHUNK + CHUNK / 2 - cameraX;
        const bz = Math.floor(b / cx) * CHUNK + CHUNK / 2 - cameraZ;
        return ax * ax + az * az - (bx * bx + bz * bz);
      });
    }
    const initial = !this.warmedUp;
    const flushAll = !Number.isFinite(maxChunks);
    const cpuLimit = initial ? INITIAL_CPU_CHUNKS : maxChunks;
    const cpuBudget = initial ? INITIAL_BUDGET_MS : budgetMs;
    const uploadBudget = initial ? INITIAL_BUDGET_MS : Math.max(budgetMs, PREMESHED_BUDGET_MS);
    let rebuilt = 0;
    let cpuMeshed = 0;
    const startTime = performance.now();
    for (let d = 0; d < dirty.length; d++) {
      const i = dirty[d];
      const chunk = this.chunks[i];
      const version = this.world.chunkVersion[i];
      if (chunk.version === version) continue;
      const hasPre = this.hasPremeshed(i, version);
      if (!flushAll) {
        const elapsed = performance.now() - startTime;
        if (hasPre) {
          if (rebuilt >= PREMESHED_CHUNKS_PER_FRAME || elapsed >= uploadBudget) break;
        } else {
          if (cpuMeshed >= cpuLimit || elapsed >= cpuBudget) break;
        }
      }
      const preVerts = hasPre ? this.takePremeshed(i, version) : null;
      const verts = preVerts ??
        meshChunk(this.world, i % this.world.chunksX, Math.floor(i / this.world.chunksX));
      if (!preVerts) cpuMeshed++;
      const nextQuads = verts.length / 8;
      this.totalQuads += nextQuads - chunk.quads;
      chunk.quads = nextQuads;
      chunk.version = version;
      if (nextQuads === 0) {
        chunk.buffer?.destroy();
        chunk.buffer = null;
      } else {
        if (!chunk.buffer || chunk.buffer.size < verts.byteLength) {
          chunk.buffer?.destroy();
          chunk.buffer = this.device.createBuffer({
            size: verts.byteLength,
            usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
          });
        }
        this.device.queue.writeBuffer(chunk.buffer, 0, verts);
        this.ensureIndices(nextQuads);
      }
      this.computeChunkMaxY(i);
      rebuilt++;
    }
    this.warmedUp = true;
    if (this.premeshed && (this.premeshedRemaining <= 0 || !this.hasDirtyChunks())) {
      this.premeshed = null;
      this.premeshedRemaining = 0;
    }
    return rebuilt;
  }

  private hasPremeshed(index: number, version: number): boolean {
    const premeshed = this.premeshed;
    if (!premeshed || premeshed.verts[index] === null) return false;
    if (premeshed.versions[index] !== version) {
      premeshed.verts[index] = null;
      this.premeshedRemaining--;
      return false;
    }
    return true;
  }

  private takePremeshed(index: number, version: number): Uint32Array | null {
    const premeshed = this.premeshed;
    if (!premeshed || premeshed.versions[index] !== version) return null;
    const verts = premeshed.verts[index];
    if (verts !== null) {
      premeshed.verts[index] = null;
      this.premeshedRemaining--;
    }
    return verts;
  }

  draw(pass: GPURenderPassEncoder, planes: Float32Array) {
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(1, this.bindGroup);
    this.drawChunks(pass, planes);
  }

  drawShadow(pass: GPURenderPassEncoder, planes: Float32Array) {
    pass.setPipeline(this.shadowPipeline);
    pass.setBindGroup(1, this.bindGroup);
    this.drawChunks(pass, planes);
  }

  private drawChunks(pass: GPURenderPassEncoder, planes: Float32Array) {
    if (!this.indexBuffer) return;
    pass.setIndexBuffer(this.indexBuffer, "uint32");
    const { chunksX } = this.world;
    for (let i = 0; i < this.chunks.length; i++) {
      const chunk = this.chunks[i];
      if (!chunk.buffer || !chunk.quads) continue;
      const x = (i % chunksX) * CHUNK;
      const z = Math.floor(i / chunksX) * CHUNK;
      if (!aabbVisible(planes, x, 0, z, x + CHUNK, this.maxY[i], z + CHUNK)) continue;
      pass.setVertexBuffer(0, chunk.buffer);
      pass.drawIndexed(chunk.quads * 6, 1, 0, 0, i);
    }
  }

  private ensureIndices(quads: number) {
    if (quads <= this.indexQuads) return;
    this.indexQuads = Math.max(quads, this.indexQuads * 2, 4096);
    const indices = new Uint32Array(this.indexQuads * 6);
    for (let q = 0; q < this.indexQuads; q++) {
      const v = q * 4;
      const offset = q * 6;
      indices[offset] = v;
      indices[offset + 1] = v + 1;
      indices[offset + 2] = v + 2;
      indices[offset + 3] = v;
      indices[offset + 4] = v + 2;
      indices[offset + 5] = v + 3;
    }
    this.indexBuffer?.destroy();
    this.indexBuffer = createDataBuffer(this.device, indices, GPUBufferUsage.INDEX);
  }

  destroy() {
    for (const chunk of this.chunks) chunk.buffer?.destroy();
    this.indexBuffer?.destroy();
    this.originBuffer.destroy();
    this.paletteBuffer.destroy();
  }
}

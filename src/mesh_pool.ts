import type { PremeshedChunks } from "./render/terrain.ts";
import { CHUNK, type World } from "./sim/world.ts";

export interface MeshSlab {
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  slabCz0: number;
  blocks: Uint8Array<ArrayBuffer>;
  top: Int16Array<ArrayBuffer>;
}

export interface MeshJob {
  slab: MeshSlab;
  chunks: number[];
}

export interface MeshResult {
  chunks: number[];
  verts: Uint32Array<ArrayBuffer>[];
}

const MAX_MESH_WORKERS = 2;
const THREADS_KEPT_FOR_PAGE_AND_SIM = 2;
const SLOPE_BORDER_ROWS = 2;

function meshWorkerCount(): number {
  const threads = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 1 : 1;
  return Math.max(1, Math.min(MAX_MESH_WORKERS, threads - THREADS_KEPT_FOR_PAGE_AND_SIM));
}

export function splitChunkRows(chunksZ: number, workers: number): [number, number][] {
  const count = Math.max(1, Math.min(workers, chunksZ));
  const ranges: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    const start = Math.floor((i * chunksZ) / count);
    const end = Math.floor(((i + 1) * chunksZ) / count);
    if (end > start) ranges.push([start, end]);
  }
  return ranges;
}

export function sliceWorldSlab(world: World, czStart: number, czEnd: number): MeshSlab {
  const slabCz0 = Math.max(0, czStart - 1);
  const zStart = slabCz0 * CHUNK;
  const zEnd = Math.min(world.sizeZ, czEnd * CHUNK + SLOPE_BORDER_ROWS);
  const slabSizeZ = zEnd - zStart;
  const { sizeX, sizeY, sizeZ } = world;
  if (zStart === 0 && slabSizeZ === sizeZ) {
    return {
      sizeX,
      sizeY,
      sizeZ,
      slabCz0: 0,
      blocks: world.blocks.slice(),
      top: world.top.slice(),
    };
  }
  const layerSize = sizeX * sizeZ;
  const slabLayer = sizeX * slabSizeZ;
  const blocks = new Uint8Array(slabLayer * sizeY);
  const rowStart = zStart * sizeX;
  const rowEnd = zEnd * sizeX;
  for (let y = 0; y < sizeY; y++) {
    const srcOffset = y * layerSize;
    blocks.set(world.blocks.subarray(srcOffset + rowStart, srcOffset + rowEnd), y * slabLayer);
  }
  const top = world.top.slice(rowStart, rowEnd);
  return { sizeX, sizeY, sizeZ: slabSizeZ, slabCz0, blocks, top };
}

function spawnMeshWorker(): Worker | null {
  try {
    return new Worker(new URL("mesh_worker.js", import.meta.url), { type: "module" });
  } catch {
    return null;
  }
}

function runWorkerJob(worker: Worker | null, job: MeshJob): Promise<MeshResult | null> {
  if (!worker) return Promise.resolve(null);
  return new Promise((resolve) => {
    const finish = (result: MeshResult | null) => {
      worker.onmessage = null;
      worker.onerror = null;
      resolve(result);
    };
    worker.onmessage = (e: MessageEvent<MeshResult>) => finish(e.data);
    worker.onerror = (e) => {
      e.preventDefault();
      finish(null);
    };
    worker.postMessage(job, [job.slab.blocks.buffer, job.slab.top.buffer]);
  });
}

export class MeshPool {
  private prewarmed: (Worker | null)[];
  private readonly workerCount: number;

  constructor() {
    this.workerCount = meshWorkerCount();
    this.prewarmed = Array.from({ length: this.workerCount }, spawnMeshWorker);
  }

  private takeWorkers(needed: number): (Worker | null)[] {
    const workers = this.prewarmed.splice(0, needed);
    while (workers.length < needed) workers.push(spawnMeshWorker());
    return workers;
  }

  async mesh(world: World): Promise<PremeshedChunks> {
    const chunkCount = world.chunksX * world.chunksZ;
    const versions = world.chunkVersion.slice();
    const verts: (Uint32Array | null)[] = new Array(chunkCount).fill(null);
    const ranges = splitChunkRows(world.chunksZ, this.workerCount);
    const workers = this.takeWorkers(ranges.length);
    try {
      const results = await Promise.all(ranges.map(([czStart, czEnd], i) => {
        const chunks: number[] = [];
        for (let cz = czStart; cz < czEnd; cz++) {
          const row = cz * world.chunksX;
          for (let cx = 0; cx < world.chunksX; cx++) chunks.push(row + cx);
        }
        const slab = sliceWorldSlab(world, czStart, czEnd);
        return runWorkerJob(workers[i], { slab, chunks });
      }));
      for (const result of results) {
        if (!result) continue;
        for (let k = 0; k < result.chunks.length; k++) {
          verts[result.chunks[k]] = result.verts[k];
        }
      }
    } finally {
      for (const worker of workers) worker?.terminate();
    }
    return { versions, verts };
  }
}

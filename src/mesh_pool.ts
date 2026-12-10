import type { PremeshedChunks } from "./render/terrain.ts";
import type { World, WorldData } from "./sim/world.ts";

export interface MeshJob {
  world: WorldData;
  chunks: number[];
}

export interface MeshResult {
  chunks: number[];
  verts: Uint32Array<ArrayBuffer>[];
}

const MAX_MESH_WORKERS = 2;
const THREADS_KEPT_FOR_PAGE_AND_SIM = 2;

function meshWorkerCount(): number {
  const threads = navigator.hardwareConcurrency || 1;
  return Math.max(1, Math.min(MAX_MESH_WORKERS, threads - THREADS_KEPT_FOR_PAGE_AND_SIM));
}

function worldCopy(world: World): WorldData {
  return {
    sizeX: world.sizeX,
    sizeY: world.sizeY,
    sizeZ: world.sizeZ,
    blocks: world.blocks.slice(),
    top: world.top.slice(),
    waterTop: world.waterTop.slice(),
  };
}

function spawnMeshWorker(): Worker | null {
  try {
    return new Worker(new URL("mesh_worker.js", import.meta.url), { type: "module" });
  } catch {
    return null;
  }
}

/**
 * Persistent meshing workers. Spawning them at page start lets them load and warm up while the
 * GPU adapter and simulation are still starting, so the world snapshot meshes in parallel later.
 */
export class MeshPool {
  private readonly workers: (Worker | null)[];
  private readonly running: (((value: MeshResult | null) => void) | null)[];

  constructor() {
    this.workers = Array.from({ length: meshWorkerCount() }, spawnMeshWorker);
    this.running = new Array(this.workers.length).fill(null);
    this.workers.forEach((worker, i) => {
      if (!worker) return;
      worker.onmessage = (e: MessageEvent<MeshResult>) => {
        const done = this.running[i];
        this.running[i] = null;
        done?.(e.data);
      };
      worker.onerror = (e) => {
        e.preventDefault();
        const done = this.running[i];
        this.running[i] = null;
        done?.(null);
      };
    });
  }

  private run(index: number, job: MeshJob): Promise<MeshResult | null> {
    const worker = this.workers[index];
    if (!worker || this.running[index]) return Promise.resolve(null);
    return new Promise((resolve) => {
      this.running[index] = resolve;
      worker.postMessage(job, [
        job.world.blocks.buffer,
        job.world.top.buffer,
        job.world.waterTop.buffer,
      ]);
    });
  }

  /** Meshes every terrain chunk across workers; unmeshed chunks fall back to the main thread. */
  async mesh(world: World): Promise<PremeshedChunks> {
    const chunkCount = world.chunksX * world.chunksZ;
    const versions = world.chunkVersion.slice();
    const verts: (Uint32Array | null)[] = new Array(chunkCount).fill(null);
    const jobs: number[][] = Array.from({ length: this.workers.length }, () => []);
    for (let i = 0; i < chunkCount; i++) jobs[i % jobs.length].push(i);
    const copies = jobs.map(() => worldCopy(world));
    const results = await Promise.all(
      jobs.map((chunks, i) => this.run(i, { world: copies[i], chunks })),
    );
    results.forEach((result) => {
      if (!result) return;
      for (let k = 0; k < result.chunks.length; k++) verts[result.chunks[k]] = result.verts[k];
    });
    return { versions, verts };
  }
}

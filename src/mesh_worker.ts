/// <reference lib="webworker" />
import type { MeshJob, MeshResult } from "./mesh_pool.ts";
import { meshChunk } from "./render/mesher.ts";
import { World } from "./sim/world.ts";
import { generateWorld } from "./sim/worldgen.ts";

const WARMUP_SEED = 1;
const WARMUP_SIZE = 64;

const scope = self as unknown as DedicatedWorkerGlobalScope;

function meshChunks(world: World, chunks: readonly number[]): Uint32Array<ArrayBuffer>[] {
  return chunks.map((i) =>
    meshChunk(world, i % world.chunksX, Math.floor(i / world.chunksX)).slice()
  );
}

function warmUpMesher() {
  const world = generateWorld({ seed: WARMUP_SEED, sizeX: WARMUP_SIZE, sizeZ: WARMUP_SIZE });
  meshChunks(world, Array.from({ length: world.chunksX * world.chunksZ }, (_, i) => i));
}

warmUpMesher();

scope.onmessage = (e: MessageEvent<MeshJob>) => {
  const { world: data, chunks } = e.data;
  const verts = meshChunks(new World(data.sizeX, data.sizeY, data.sizeZ, data), chunks);
  const result: MeshResult = { chunks, verts };
  scope.postMessage(result, verts.map((v) => v.buffer));
};

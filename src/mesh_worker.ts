/// <reference lib="webworker" />
import type { MeshJob, MeshResult } from "./mesh_pool.ts";
import { meshChunk } from "./render/mesher.ts";
import { World } from "./sim/world.ts";

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = (e: MessageEvent<MeshJob>) => {
  const { slab, chunks } = e.data;
  const world = new World(slab.sizeX, slab.sizeY, slab.sizeZ, {
    sizeX: slab.sizeX,
    sizeY: slab.sizeY,
    sizeZ: slab.sizeZ,
    blocks: slab.blocks,
    top: slab.top,
    waterTop: new Int16Array(slab.sizeX * slab.sizeZ).fill(-1),
  });
  const chunksX = world.chunksX;
  const verts = chunks.map((i) =>
    meshChunk(world, i % chunksX, Math.floor(i / chunksX) - slab.slabCz0).slice()
  );
  const result: MeshResult = { chunks, verts };
  scope.postMessage(result, verts.map((v) => v.buffer));
};

import { deepStrictEqual as assertEquals } from "node:assert/strict";
import { sliceWorldSlab, splitChunkRows } from "./mesh_pool.ts";
import { meshChunk } from "./render/mesher.ts";
import { World } from "./sim/world.ts";
import { generateWorld } from "./sim/worldgen.ts";

Deno.test("splitChunkRows divides chunk rows evenly across workers", () => {
  assertEquals(splitChunkRows(16, 2), [[0, 8], [8, 16]]);
  assertEquals(splitChunkRows(16, 1), [[0, 16]]);
  assertEquals(splitChunkRows(3, 5), [[0, 1], [1, 2], [2, 3]]);
});

Deno.test("sliceWorldSlab meshes identically to the full world across slab seams", () => {
  const world = generateWorld({ seed: 7, sizeX: 128, sizeZ: 128 });
  const ranges = splitChunkRows(world.chunksZ, 2);
  for (const [czStart, czEnd] of ranges) {
    const slab = sliceWorldSlab(world, czStart, czEnd);
    const slabWorld = new World(slab.sizeX, slab.sizeY, slab.sizeZ, {
      sizeX: slab.sizeX,
      sizeY: slab.sizeY,
      sizeZ: slab.sizeZ,
      blocks: slab.blocks,
      top: slab.top,
      waterTop: new Int16Array(slab.sizeX * slab.sizeZ).fill(-1),
    });
    for (let cz = czStart; cz < czEnd; cz++) {
      for (let cx = 0; cx < world.chunksX; cx++) {
        const expected = meshChunk(world, cx, cz).slice();
        const actual = meshChunk(slabWorld, cx, cz - slab.slabCz0).slice();
        assertEquals(actual, expected);
      }
    }
  }
});

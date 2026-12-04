import { ok as assert, strictEqual } from "node:assert/strict";
import { Block } from "../sim/blocks.ts";
import { generateWorld } from "../sim/worldgen.ts";
import { meshChunk } from "./mesher.ts";
import { CHUNK, World } from "../sim/world.ts";

/** Decode the quads of one chunk: [x, y, z, face, ao] per vertex. */
function decode(verts: Uint32Array) {
  const out: { x: number; y: number; z: number; face: number; ao: number }[] = [];
  for (let i = 0; i < verts.length; i += 2) {
    const w = verts[i];
    out.push({
      x: w & 63,
      y: (w >> 6) & 127,
      z: (w >> 13) & 63,
      face: (w >> 19) & 7,
      ao: (w >> 22) & 3,
    });
  }
  return out;
}

const AXES = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

Deno.test("an empty world meshes to nothing; a single block to six quads", () => {
  const empty = new World(CHUNK, 16, CHUNK);
  strictEqual(meshChunk(empty, 0, 0).length, 0);
  const box = new World(CHUNK, 16, CHUNK);
  box.set(5, 5, 5, Block.Stone);
  strictEqual(meshChunk(box, 0, 0).length / 8, 6);
});

Deno.test("a flat 2x2 slab merges into six quads and keeps outward winding", () => {
  const world = new World(CHUNK, 16, CHUNK);
  for (const [x, z] of [[5, 5], [6, 5], [5, 6], [6, 6]] as const) {
    world.set(x, 3, z, Block.Stone);
  }
  const quads = meshChunk(world, 0, 0);
  strictEqual(quads.length / 8, 6, "all faces merge into one quad each");
  const v = decode(quads);
  for (let q = 0; q < v.length; q += 4) {
    const [a, b, c] = [v[q], v[q + 1], v[q + 2]];
    const e1 = [b.x - a.x, b.y - a.y, b.z - a.z];
    const e2 = [c.x - a.x, c.y - a.y, c.z - a.z];
    const n = [
      e1[1] * e2[2] - e1[2] * e2[1],
      e1[2] * e2[0] - e1[0] * e2[2],
      e1[0] * e2[1] - e1[1] * e2[0],
    ];
    const axis = AXES[a.face];
    const d = n[0] * axis[0] + n[1] * axis[1] + n[2] * axis[2];
    assert(d > 0, `quad ${q / 4} winds against its face normal`);
  }
});

Deno.test("concave corners keep their ambient occlusion", () => {
  // Two blocks side by side plus a block above one of them: the shared top corner is occluded.
  const flat = new World(CHUNK, 16, CHUNK);
  flat.set(4, 1, 4, Block.Stone);
  for (const v of decode(meshChunk(flat, 0, 0))) assert(v.ao === 3, "open sky is unoccluded");
  const concave = new World(CHUNK, 16, CHUNK);
  concave.set(4, 1, 4, Block.Stone);
  concave.set(5, 1, 4, Block.Stone);
  concave.set(5, 2, 4, Block.Stone);
  const aos = decode(meshChunk(concave, 0, 0)).map((v) => v.ao);
  assert(aos.some((a) => a < 3), "the touching face corners are darkened");
});

Deno.test("merging never exceeds half the naive face count on generated terrain", () => {
  const world = generateWorld({ seed: 7, sizeX: 64, sizeZ: 64 });
  let quads = 0;
  for (let z = 0; z < world.chunksZ; z++) {
    for (let x = 0; x < world.chunksX; x++) quads += meshChunk(world, x, z).length / 8;
  }
  assert(quads < 4700, `64x64 seed 7 meshed to ${quads} quads (expected < 4700)`);
});

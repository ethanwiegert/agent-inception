import { strictEqual } from "node:assert/strict";
import { Block } from "../sim/blocks.ts";
import { generateWorld } from "../sim/worldgen.ts";
import { fillSurfaceTexels } from "./surface.ts";
import { FieldMapData, type PropsLike } from "./fieldmap.ts";

const W = 96, H = 96, SEED = 11;

function makeWorld() {
  return generateWorld({ seed: SEED, sizeX: W, sizeZ: H });
}

function freshTexels(world: ReturnType<typeof makeWorld>): Uint16Array {
  const t = new Uint16Array(W * H * 4);
  fillSurfaceTexels(world, t, 0, 0, W, H);
  return t;
}

function assertBytesEqual(a: FieldMapData, b: FieldMapData, msg: string) {
  strictEqual(a.bytes.length, b.bytes.length);
  for (let i = 0; i < a.bytes.length; i++) {
    strictEqual(
      a.bytes[i],
      b.bytes[i],
      `${msg}: byte ${i} differs (column ${(i >> 1) % W}, row ${Math.floor(i / 2 / W)})`,
    );
  }
}

class FakeProps implements PropsLike {
  map = new Map<number, { design: number; planted: number; grow: number }>();
  private dirty = new Set<number>();
  add(key: number, design: number, planted: number, grow: number) {
    this.map.set(key, { design, planted, grow });
    this.dirty.add(key);
  }
  remove(key: number) {
    this.map.delete(key);
    this.dirty.add(key);
  }
  takeDirtyTiles(): Set<number> {
    const d = this.dirty;
    this.dirty = new Set();
    return d;
  }
  info(p: { design: number }) {
    return p.design === 1 ? { floats: false, solid: true, small: false } : null;
  }
  growth(p: { planted: number; grow: number }, tick: number): number {
    return Math.min(1, Math.max(0, (tick - p.planted) / p.grow));
  }
}

Deno.test("incremental rebuild matches a full rebuild after a height edit", () => {
  const world = makeWorld();
  const t1 = freshTexels(world);
  const a = new FieldMapData(W, H);
  a.update(t1, null, 0, []);

  const x = 48, z = 40, top = world.top[z * W + x];
  world.set(x, top + 1, z, Block.Stone);
  world.set(x, top + 2, z, Block.Stone);
  const t2 = freshTexels(world);
  a.update(t2, null, 0, [{ x0: x - 4, z0: z - 4, x1: x + 5, z1: z + 5 }]);

  const b = new FieldMapData(W, H);
  b.update(t2, null, 0, []);
  assertBytesEqual(a, b, "height edit");
});

Deno.test("incremental rebuild matches a full rebuild after digging to water", () => {
  const world = makeWorld();
  const t1 = freshTexels(world);
  const a = new FieldMapData(W, H);
  a.update(t1, null, 0, []);

  // Find a land column near water and carve it down below the waterline.
  let tx = -1, tz = -1, top = -1;
  outer: for (let z = 1; z < H - 1; z++) {
    for (let x = 1; x < W - 1; x++) {
      const h = world.top[z * W + x];
      if (h > 0 && world.waterTop[z * W + x] < 0 && world.waterTop[z * W + x + 1] >= 0) {
        tx = x;
        tz = z;
        top = h;
        break outer;
      }
    }
  }
  if (tx < 0) return; // no shoreline in this seed; nothing to test
  for (let y = world.waterTop[tz * W + tx + 1]; y <= top + 1; y++) world.set(tx, y, tz, Block.Air);
  const t2 = freshTexels(world);
  a.update(t2, null, 0, [{ x0: tx - 4, z0: tz - 4, x1: tx + 5, z1: tz + 5 }]);

  const b = new FieldMapData(W, H);
  b.update(t2, null, 0, []);
  assertBytesEqual(a, b, "shoreline edit");
});

Deno.test("incremental rebuild matches a full rebuild after planting a tree", () => {
  const world = makeWorld();
  const texels = freshTexels(world);
  const props = new FakeProps();
  const a = new FieldMapData(W, H);
  a.update(texels, props, 0, []);

  const key = 20 * W + 30;
  props.add(key, 1, 0, 100);
  a.update(texels, props, 0, []);

  const bProps = new FakeProps();
  bProps.add(key, 1, 0, 100);
  const b = new FieldMapData(W, H);
  b.update(texels, bProps, 0, []);
  assertBytesEqual(a, b, "planted tree");
});

Deno.test("growing crowns are picked up without any other edit", () => {
  const world = makeWorld();
  const texels = freshTexels(world);
  const props = new FakeProps();
  const key = 40 * W + 60;
  props.add(key, 1, 0, 100);
  const a = new FieldMapData(W, H);
  a.update(texels, props, 0, []);
  a.update(texels, props, 40, []);

  const bProps = new FakeProps();
  bProps.add(key, 1, 0, 100);
  const b = new FieldMapData(W, H);
  b.update(texels, bProps, 40, []);
  assertBytesEqual(a, b, "growing tree at tick 40");
});

Deno.test("incremental rebuild matches a full rebuild after removing a tree", () => {
  const world = makeWorld();
  const texels = freshTexels(world);
  const props = new FakeProps();
  const key = 30 * W + 50;
  props.add(key, 1, 0, 100);
  const a = new FieldMapData(W, H);
  a.update(texels, props, 50, []);
  props.remove(key);
  a.update(texels, props, 50, []);

  const b = new FieldMapData(W, H);
  b.update(texels, new FakeProps(), 50, []);
  assertBytesEqual(a, b, "removed tree");
});

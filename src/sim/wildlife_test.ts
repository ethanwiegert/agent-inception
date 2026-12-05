import { ok as assert } from "node:assert/strict";
import { SPECIES } from "./animals.ts";
import { Sim } from "./sim.ts";

Deno.test("wildlife: songbird, frog and bee are Catalog-backed species", () => {
  for (const name of ["songbird", "frog", "bee"]) {
    assert(SPECIES.some((s) => s.name === name), name);
  }
  const sim = new Sim(7);
  for (const name of ["songbird", "frog", "bee"]) assert(sim.catalog.byName(name), name);
});

Deno.test("wildlife: bees near a crop pollinate it about twenty percent faster", () => {
  const sim = new Sim(7);
  sim.tick = 100;
  const crop = { design: 1, planted: 0, grow: 400 };
  const key = 20 + 20 * sim.world.sizeX;
  const before = sim.cropGrowth(crop, key);
  const species = SPECIES.findIndex((s) => s.name === "bee");
  sim.animals.push({
    id: 999,
    species,
    herd: 999,
    x: 21,
    y: 20,
    z: 21,
    yaw: 0,
    anim: 0,
    stride: 0,
    mode: 0,
    timer: 0,
    tx: 21,
    tz: 21,
    readyAt: 0,
  });
  const after = sim.cropGrowth(crop, key);
  assert(after > before * 1.15, `${before} -> ${after}`);
});

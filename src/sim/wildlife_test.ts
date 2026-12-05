import { deepStrictEqual as assertEquals, ok as assert } from "node:assert/strict";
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

Deno.test("wildlife: young animals are present, smaller-flagged, and productless", () => {
  const sim = new Sim(7);
  const young = sim.animals.filter((a) => a.young);
  assert(young.length > 0, "select herds include a youngling");
  assert(young.every((a) => a.readyAt > sim.tick), "younglings give no product yet");
  sim.tick = Math.max(...young.map((a) => a.readyAt));
  for (let i = 0; i < 3; i++) sim.step();
  assert(sim.animals.every((a) => !a.young), "younglings mature");
});

Deno.test("wildlife: bees rest in rain and fish scatter from swimmers", async () => {
  const { Rng } = await import("./rng.ts");
  const { stepAnimals, AnimalMode } = await import("./animals.ts");
  const { stepSchools } = await import("./fish.ts");
  const sim = new Sim(7);
  const beeSpecies = SPECIES.findIndex((s) => s.name === "bee");
  const bee = {
    id: 1000,
    species: beeSpecies,
    herd: 1000,
    x: 30.5,
    y: 20,
    z: 30.5,
    yaw: 0,
    anim: 0,
    stride: 0,
    mode: 0,
    timer: 10,
    tx: 30.5,
    tz: 30.5,
    readyAt: 0,
  };
  stepAnimals([bee], sim.world, new Rng(1), [], false, 20, new Rng(2), 0.5);
  assert(bee.mode === AnimalMode.Sleep, "rain puts bees to rest");

  const school = sim.schools[0];
  school.tx = school.x, school.tz = school.z;
  stepSchools([school], sim.world, new Rng(3), sim.tick, 20, [
    { x: school.x + 0.4, z: school.z + 0.4, swimming: true },
  ]);
  assert(Math.hypot(school.tx - school.x, school.tz - school.z) > 1, "school darts away");
});

Deno.test("wildlife: frog, songbird and bee habitats populate 512² deterministically", () => {
  const a = new Sim(7), b = new Sim(7);
  for (const name of ["frog", "songbird", "bee"]) {
    const species = SPECIES.findIndex((s) => s.name === name);
    assert(a.animals.some((animal) => animal.species === species), `${name} spawned`);
  }
  const frogSpecies = SPECIES.findIndex((s) => s.name === "frog");
  for (const frog of a.animals.filter((animal) => animal.species === frogSpecies)) {
    let water = false;
    for (let dz = -3; dz <= 3 && !water; dz++) {
      for (let dx = -3; dx <= 3 && !water; dx++) {
        const x = Math.floor(frog.x) + dx, z = Math.floor(frog.z) + dz;
        const floor = a.world.floorBelow(x, z, a.world.sizeY - 1);
        water = a.world.waterDepth(x, z, floor) > 0;
      }
    }
    assert(water, `frog at ${frog.x},${frog.z} is near water`);
  }
  for (let i = 0; i < 300; i++) a.step(), b.step();
  assertEquals(a.save(0), b.save(0));
});

Deno.test("wildlife: ripened crops stay ripe when bees rest", async () => {
  const { AnimalMode } = await import("./animals.ts");
  const sim = new Sim(7);
  sim.tick = 100;
  const key = 20 + 20 * sim.world.sizeX;
  sim.crops.set(key, { design: 1, planted: 0, grow: 400, progress: 0.997 });
  const species = SPECIES.findIndex((s) => s.name === "bee");
  const bee = {
    id: 1001,
    species,
    herd: 1001,
    x: 20.5,
    y: 20,
    z: 20.5,
    yaw: 0,
    anim: 0,
    stride: 0,
    mode: AnimalMode.Idle as number,
    timer: 0,
    tx: 20.5,
    tz: 20.5,
    readyAt: 0,
  };
  sim.animals.push(bee);
  sim.step();
  assert(sim.cropGrowth(sim.crops.get(key)!, key) === 1, "bee boost finishes ripening");
  bee.mode = AnimalMode.Sleep;
  assert(sim.cropGrowth(sim.crops.get(key)!, key) === 1, "ripe never regresses");
});

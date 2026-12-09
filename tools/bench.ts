import { meshChunk } from "../src/render/mesher.ts";
import type { Vec3 } from "../src/sim/catalog_types.ts";
import { LightField, type LightSource } from "../src/sim/light.ts";
import type { WorldObject } from "../src/sim/objects.ts";
import { yawQuat } from "../src/sim/physics_math.ts";
import { generateProps } from "../src/sim/props_gen.ts";
import { Sim } from "../src/sim/sim.ts";
import { CHUNK, World } from "../src/sim/world.ts";
import { generateWorld } from "../src/sim/worldgen.ts";

const SEED = 7;

interface Stats {
  mean: number;
  p99: number;
  max: number;
}

function summarize(samples: number[]): Stats {
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  const p99 = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.99) - 1)];
  return { mean, p99, max: sorted[sorted.length - 1] };
}

const roundMs = (t: number) => Math.round(t * 1000) / 1000;

function meshAll(world: World): { ms: number; quads: number; chunks: number } {
  const cx = Math.ceil(world.sizeX / CHUNK);
  const cz = Math.ceil(world.sizeZ / CHUNK);
  let quads = 0;
  const t0 = performance.now();
  for (let z = 0; z < cz; z++) {
    for (let x = 0; x < cx; x++) quads += meshChunk(world, x, z).length / 8;
  }
  return { ms: performance.now() - t0, quads, chunks: cx * cz };
}

function worldgenProps512() {
  const warm = generateWorld({ seed: SEED + 1 });
  generateProps(warm, SEED + 1);
  const samples: number[] = [];
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    const world = generateWorld({ seed: SEED });
    generateProps(world, SEED);
    samples.push(performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  return roundMs(samples[1]);
}

function benchmarkWorldgen(size: number) {
  const t0 = performance.now();
  const world = generateWorld({ seed: SEED, sizeX: size, sizeZ: size });
  const genMs = performance.now() - t0;
  const mesh = meshAll(world);
  return {
    worldgenMs: roundMs(genMs),
    meshMs: roundMs(mesh.ms),
    meshMsPerChunk: roundMs(mesh.ms / mesh.chunks),
    terrainQuads: mesh.quads,
    chunks: mesh.chunks,
  };
}

function measureTicks(sim: Sim, ticks: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < ticks; i++) {
    const t0 = performance.now();
    sim.step();
    out.push(performance.now() - t0);
  }
  return out;
}

const createCrateDesign = (sim: Sim) =>
  sim.catalog.add(
    {
      kind: "design",
      name: "bench crate",
      description: "bench",
      content: {
        parts: [{ part: "box", material: "planks", at: [0.5, 0.5, 0.5], size: [1, 1, 1] }],
      },
    },
    "bench",
    0,
  ).id;

function spawnObject(sim: Sim, design: number, pos: Vec3): WorldObject {
  const obj: WorldObject = {
    id: sim.objects.nextId(),
    design,
    x: Math.floor(pos[0]),
    y: Math.floor(pos[1]),
    z: Math.floor(pos[2]),
    turn: 0,
    by: "bench",
    pos: [...pos],
    rot: [...yawQuat(0)],
    vel: [0, 0, 0],
    spin: [0, 0, 0],
    asleep: false,
  };
  sim.objects.add(obj);
  return obj;
}

function findFlatSite(world: World, radius: number): { x: number; z: number; g: number } {
  for (let r = 8; r < 100; r += 2) {
    for (let z = 128 - r; z < 128 + r; z += 2) {
      for (let x = 128 - r; x < 128 + r; x += 2) {
        const h = world.heightAt(x, z);
        if (h <= 0) continue;
        let flat = true;
        for (let dz = -radius; dz <= radius && flat; dz += radius) {
          for (let dx = -radius; dx <= radius && flat; dx += radius) {
            if (world.heightAt(x + dx, z + dz) !== h) flat = false;
          }
        }
        if (flat) return { x, z, g: h + 1 };
      }
    }
  }
  return { x: 128, z: 128, g: world.heightAt(128, 128) + 1 };
}

function spawnCratesSpread(sim: Sim, count: number) {
  const design = createCrateDesign(sim);
  const site = findFlatSite(sim.world, 3);
  const cols = Math.ceil(Math.sqrt(count));
  for (let i = 0; i < count; i++) {
    const x = site.x + (i % cols) * 3 - (cols * 3) / 2;
    const z = site.z + Math.floor(i / cols) * 3 - (cols * 3) / 2;
    spawnObject(sim, design, [x, sim.world.heightAt(Math.floor(x), Math.floor(z)) + 1.5, z]);
  }
}

function spawnCratesPiled(sim: Sim, count: number) {
  const design = createCrateDesign(sim);
  const site = findFlatSite(sim.world, 6);
  const side = Math.ceil(Math.cbrt(count));
  let placed = 0;
  for (let y = 0; placed < count; y++) {
    for (let dz = 0; dz < side && placed < count; dz++) {
      for (let dx = 0; dx < side && placed < count; dx++) {
        spawnObject(sim, design, [
          site.x + dx * 1.1 - side / 2,
          site.g + y * 1.05,
          site.z + dz * 1.1 - side / 2,
        ]);
        placed++;
      }
    }
  }
}

function warmPhysicsBench() {
  const sim = new Sim(SEED + 1, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  spawnCratesSpread(sim, 500);
  for (let i = 0; i < 120; i++) sim.step();
}

function physicsBench(kind: "spread" | "piled" | "carts"): Stats {
  const sim = new Sim(SEED, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  if (kind === "carts") {
    const cart = sim.catalog.byName("hand cart");
    if (!cart) throw new Error("hand cart missing from the Catalog");
    const site = findFlatSite(sim.world, 12);
    const cols = 10;
    for (let i = 0; i < 100; i++) {
      spawnObject(sim, cart.id, [
        site.x + (i % cols) * 4 - (cols * 4) / 2,
        site.g,
        site.z + Math.floor(i / cols) * 4 - (Math.ceil(100 / cols) * 4) / 2,
      ]);
    }
  } else if (kind === "spread") {
    spawnCratesSpread(sim, 500);
  } else {
    spawnCratesPiled(sim, 500);
  }
  return summarize(measureTicks(sim, 120));
}

function lightBench() {
  const world = generateWorld({ seed: SEED, sizeX: 256, sizeZ: 256 });
  const field = new LightField(world);
  const sources: LightSource[] = [];
  for (let i = 0; i < 50; i++) {
    const x = 20 + (i % 10) * 24;
    const z = 20 + Math.floor(i / 10) * 48;
    const y = world.heightAt(x, z) + 2;
    sources.push({
      key: `lamp:${i}`,
      x: x + 0.5,
      y: y + 0.5,
      z: z + 0.5,
      r: 1,
      g: 0.8,
      b: 0.5,
      reach: 8,
      flicker: 0,
    });
  }
  const t0 = performance.now();
  field.update(sources);
  const fullFloodMs = performance.now() - t0;
  sources[0] = { ...sources[0], x: sources[0].x + 0.5 };
  const t1 = performance.now();
  field.update(sources);
  const movingLampMs = performance.now() - t1;
  return { fullFloodMs: roundMs(fullFloodMs), movingLampMs: roundMs(movingLampMs) };
}

const results: Record<string, unknown> = {};
const log = (s: string) => console.error(s);

log("bench: worldgen + mesh 256…");
const w256 = benchmarkWorldgen(256);
log(`  256^2: gen ${w256.worldgenMs} ms, mesh ${w256.meshMs} ms (${w256.terrainQuads} quads)`);
log("bench: worldgen + mesh 512…");
const w512 = benchmarkWorldgen(512);
log(`  512^2: gen ${w512.worldgenMs} ms, mesh ${w512.meshMs} ms (${w512.terrainQuads} quads)`);

log("bench: worldgen_props_512…");
const worldgenProps512Ms = worldgenProps512();
log(`  512^2 worldgen+props: ${worldgenProps512Ms} ms`);

log("bench: sim_empty_200ticks…");
{
  const sim = new Sim(SEED);
  for (let i = 0; i < 20; i++) sim.step();
  results["sim_empty_200ticks"] = summarize(measureTicks(sim, 200));
}

log("bench: wildlife_512_200ticks…");
{
  const sim = new Sim(SEED);
  for (let i = 0; i < 20; i++) sim.step();
  results["wildlife_512_200ticks"] = summarize(measureTicks(sim, 200));
}

log("bench: physics_500_spread…");
warmPhysicsBench();
results["physics_500_spread"] = physicsBench("spread");
log("bench: physics_500_piled…");
results["physics_500_piled"] = physicsBench("piled");
log("bench: physics_100_carts…");
results["physics_100_carts"] = physicsBench("carts");

log("bench: light_50_lamps…");
results["light_50_lamps"] = lightBench();

const stat = (key: string) => results[key] as Stats;
const budgets: Record<string, { actual: number; limit: number; ok: boolean }> = {
  "sim_empty_200ticks.mean_ms<1.5": {
    actual: roundMs(stat("sim_empty_200ticks").mean),
    limit: 1.5,
    ok: stat("sim_empty_200ticks").mean < 1.5,
  },
  "physics_500_spread.mean_ms<2.5": {
    actual: roundMs(stat("physics_500_spread").mean),
    limit: 2.5,
    ok: stat("physics_500_spread").mean < 2.5,
  },
  "worldgen_props_512.median_ms<120": {
    actual: worldgenProps512Ms,
    limit: 120,
    ok: worldgenProps512Ms < 120,
  },
  "physics_500_piled.mean_ms<4.0": {
    actual: roundMs(stat("physics_500_piled").mean),
    limit: 4.0,
    ok: stat("physics_500_piled").mean < 4.0,
  },
  "wildlife_512_200ticks.mean_ms<2.0": {
    actual: roundMs(stat("wildlife_512_200ticks").mean),
    limit: 2.0,
    ok: stat("wildlife_512_200ticks").mean < 2.0,
  },
};

const report = {
  seed: SEED,
  worldgen_256: {
    worldgenMs: w256.worldgenMs,
    meshMs: w256.meshMs,
    meshMsPerChunk: w256.meshMsPerChunk,
    terrainQuads: w256.terrainQuads,
  },
  worldgen_512: {
    worldgenMs: w512.worldgenMs,
    meshMs: w512.meshMs,
    meshMsPerChunk: w512.meshMsPerChunk,
    terrainQuads: w512.terrainQuads,
  },
  worldgen_props_512: { medianMs: worldgenProps512Ms },
  mesh_256_all: { ms: w256.meshMs, meshMsPerChunk: w256.meshMsPerChunk, quads: w256.terrainQuads },
  mesh_512_all: { ms: w512.meshMs, meshMsPerChunk: w512.meshMsPerChunk, quads: w512.terrainQuads },
  ...results,
  budgets,
};

console.log(JSON.stringify(report, null, 2));
log("");
log("budgets:");
let failed = 0;
for (const [name, budget] of Object.entries(budgets)) {
  log(`  ${budget.ok ? "PASS" : "FAIL"}  ${name}  (actual ${budget.actual})`);
  if (!budget.ok) failed++;
}
Deno.exit(failed ? 1 : 0);

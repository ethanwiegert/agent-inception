/**
 * Headless performance yardstick for v1.1. Runs in plain Deno — no browser, no GPU.
 *
 *   deno task bench
 *
 * Prints a human summary on stderr and a machine-readable JSON object on stdout, then
 * exits non-zero if any hard budget below fails. Budgets are the v1.1 Feature 01 gates;
 * the terrainQuads reduction is checked against the recorded baseline, not here.
 */
import { meshChunk } from "../src/render/mesher.ts";
import { CHUNK, World } from "../src/sim/world.ts";
import { generateWorld } from "../src/sim/worldgen.ts";
import { generateProps } from "../src/sim/props_gen.ts";
import { LightField, type LightSource } from "../src/sim/light.ts";
import { Sim } from "../src/sim/sim.ts";
import type { Vec3 } from "../src/sim/catalog.ts";
import type { WorldObject } from "../src/sim/objects.ts";
import { yawQuat } from "../src/sim/physics.ts";

const SEED = 7;

interface Stats {
  mean: number;
  p99: number;
  max: number;
}

function stats(samples: number[]): Stats {
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  const p99 = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.99) - 1)];
  return { mean, p99, max: sorted[sorted.length - 1] };
}

const ms = (t: number) => Math.round(t * 1000) / 1000;

/** Mesh every chunk of a world; returns total ms and total quads emitted. */
function meshAll(world: World): { ms: number; quads: number; chunks: number } {
  const cx = Math.ceil(world.sizeX / CHUNK), cz = Math.ceil(world.sizeZ / CHUNK);
  let quads = 0;
  const t0 = performance.now();
  for (let z = 0; z < cz; z++) {
    for (let x = 0; x < cx; x++) {
      quads += meshChunk(world, x, z).length / 8;
    }
  }
  return { ms: performance.now() - t0, quads, chunks: cx * cz };
}

/** Median 512² world generation plus wild-prop placement, after one exact-size JIT warm-up. */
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
  return ms(samples[1]);
}

function worldgen(size: number) {
  const t0 = performance.now();
  const world = generateWorld({ seed: SEED, sizeX: size, sizeZ: size });
  const genMs = performance.now() - t0;
  const mesh = meshAll(world);
  return {
    worldgenMs: ms(genMs),
    meshMs: ms(mesh.ms),
    meshMsPerChunk: ms(mesh.ms / mesh.chunks),
    terrainQuads: mesh.quads,
    chunks: mesh.chunks,
  };
}

/** Step `ticks` ticks, returning per-tick ms samples. */
function tickTimes(sim: Sim, ticks: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < ticks; i++) {
    const t0 = performance.now();
    sim.step();
    out.push(performance.now() - t0);
  }
  return out;
}

const crateDesign = (sim: Sim) =>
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

function spawn(sim: Sim, design: number, pos: Vec3): WorldObject {
  const o: WorldObject = {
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
  sim.objects.add(o);
  return o;
}

/** A flat-ish patch of ground to pile things on, near the middle of the map. */
function flatSite(world: World, need: number): { x: number; z: number; g: number } {
  for (let r = 8; r < 100; r += 2) {
    for (let z = 128 - r; z < 128 + r; z += 2) {
      for (let x = 128 - r; x < 128 + r; x += 2) {
        const h = world.heightAt(x, z);
        if (h <= 0) continue;
        let ok = true;
        for (let dz = -need; dz <= need && ok; dz += need) {
          for (let dx = -need; dx <= need && ok; dx += need) {
            if (world.heightAt(x + dx, z + dz) !== h) ok = false;
          }
        }
        if (ok) return { x, z, g: h + 1 };
      }
    }
  }
  return { x: 128, z: 128, g: world.heightAt(128, 128) + 1 };
}

function spawnCratesSpread(sim: Sim, n: number) {
  const design = crateDesign(sim);
  const site = flatSite(sim.world, 3);
  const cols = Math.ceil(Math.sqrt(n));
  for (let i = 0; i < n; i++) {
    const x = site.x + (i % cols) * 3 - (cols * 3) / 2;
    const z = site.z + Math.floor(i / cols) * 3 - (cols * 3) / 2;
    spawn(sim, design, [x, sim.world.heightAt(Math.floor(x), Math.floor(z)) + 1.5, z]);
  }
}

function spawnCratesPiled(sim: Sim, n: number) {
  const design = crateDesign(sim);
  const site = flatSite(sim.world, 6);
  const side = Math.ceil(Math.cbrt(n));
  let placed = 0;
  for (let y = 0; placed < n; y++) {
    for (let dz = 0; dz < side && placed < n; dz++) {
      for (let dx = 0; dx < side && placed < n; dx++) {
        spawn(sim, design, [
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
  // Let the JIT and reusable physics buffers reach the measured scale; compilation and
  // first-use typed-array growth are not per-tick physics cost.
  const sim = new Sim(SEED + 1, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  spawnCratesSpread(sim, 500);
  for (let i = 0; i < 120; i++) sim.step();
}

function physicsBench(kind: "spread" | "piled" | "carts"): Stats {
  // Physics budgets are comparable with Feature 01: use the same 256² v1 world, independent of
  // the expanded-world population scaling measured separately by sim_empty.
  const sim = new Sim(SEED, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  if (kind === "carts") {
    const cart = sim.catalog.byName("hand cart");
    if (!cart) throw new Error("hand cart missing from the Catalog");
    const site = flatSite(sim.world, 12);
    const cols = 10;
    for (let i = 0; i < 100; i++) {
      spawn(sim, cart.id, [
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
  // Measure while the bodies are awake (the first stretch after the drop).
  return stats(tickTimes(sim, 120));
}

function lightBench() {
  const world = generateWorld({ seed: SEED, sizeX: 256, sizeZ: 256 });
  const field = new LightField(world);
  const sources: LightSource[] = [];
  for (let i = 0; i < 50; i++) {
    const x = 20 + (i % 10) * 24, z = 20 + Math.floor(i / 10) * 48;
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
  // A single lamp drifts half a block: only its neighbourhood refloods.
  sources[0] = { ...sources[0], x: sources[0].x + 0.5 };
  const t1 = performance.now();
  field.update(sources);
  const movingLampMs = performance.now() - t1;
  return { fullFloodMs: ms(fullFloodMs), movingLampMs: ms(movingLampMs) };
}

const results: Record<string, unknown> = {};
const err = (s: string) => console.error(s);

err("bench: worldgen + mesh 256…");
const w256 = worldgen(256);
err(`  256^2: gen ${w256.worldgenMs} ms, mesh ${w256.meshMs} ms (${w256.terrainQuads} quads)`);
err("bench: worldgen + mesh 512…");
const w512 = worldgen(512);
err(`  512^2: gen ${w512.worldgenMs} ms, mesh ${w512.meshMs} ms (${w512.terrainQuads} quads)`);

err("bench: worldgen_props_512…");
const worldgenProps512Ms = worldgenProps512();
err(`  512^2 worldgen+props: ${worldgenProps512Ms} ms`);

err("bench: sim_empty_200ticks…");
{
  const sim = new Sim(SEED);
  for (let i = 0; i < 20; i++) sim.step(); // warm up JIT outside the measurement
  results["sim_empty_200ticks"] = stats(tickTimes(sim, 200));
}

err("bench: wildlife_512_200ticks…");
{
  const sim = new Sim(SEED);
  for (let i = 0; i < 20; i++) sim.step();
  results["wildlife_512_200ticks"] = stats(tickTimes(sim, 200));
}

err("bench: physics_500_spread…");
warmPhysicsBench();
results["physics_500_spread"] = physicsBench("spread");
err("bench: physics_500_piled…");
results["physics_500_piled"] = physicsBench("piled");
err("bench: physics_100_carts…");
results["physics_100_carts"] = physicsBench("carts");

err("bench: light_50_lamps…");
results["light_50_lamps"] = lightBench();

const s = (k: string) => results[k] as Stats;
const budgets: Record<string, { actual: number; limit: number; ok: boolean }> = {
  "sim_empty_200ticks.mean_ms<1.5": {
    actual: ms(s("sim_empty_200ticks").mean),
    limit: 1.5,
    ok: s("sim_empty_200ticks").mean < 1.5,
  },
  "physics_500_spread.mean_ms<2.5": {
    actual: ms(s("physics_500_spread").mean),
    limit: 2.5,
    ok: s("physics_500_spread").mean < 2.5,
  },
  "worldgen_props_512.median_ms<120": {
    actual: worldgenProps512Ms,
    limit: 120,
    ok: worldgenProps512Ms < 120,
  },
  "physics_500_piled.mean_ms<4.0": {
    actual: ms(s("physics_500_piled").mean),
    limit: 4.0,
    ok: s("physics_500_piled").mean < 4.0,
  },
  "wildlife_512_200ticks.mean_ms<2.0": {
    actual: ms(s("wildlife_512_200ticks").mean),
    limit: 2.0,
    ok: s("wildlife_512_200ticks").mean < 2.0,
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
err("");
err("budgets:");
let failed = 0;
for (const [name, b] of Object.entries(budgets)) {
  err(`  ${b.ok ? "PASS" : "FAIL"}  ${name}  (actual ${b.actual})`);
  if (!b.ok) failed++;
}
Deno.exit(failed ? 1 : 0);

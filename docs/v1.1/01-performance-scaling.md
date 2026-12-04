# Feature 01 — Performance & Scaling Foundation (GPU + Sim)

- **Estimated Effort:** ~14 hours
- **Depends On:** None (must land **first** before Feature 02 expands the world 4×)
- **Save Version Impact:** None
- **Target Scope:** `src/render/`, `src/sim/physics.ts`, `src/main.ts`, `tools/bench.ts`,
  `tools/shotset.ts`, `deno.json`

## Goal & Design Intent

Significantly increase real-world frame rate, responsiveness, and memory efficiency on both
integrated desktop GPUs and mobile WebGPU — **and** clear every O(world-area) or O(world-volume)
bottleneck before Feature 02 scales the island from `256×256×64` to `512×512×64` (4× area, 4×
voxels).

Every optimization must preserve visual quality (PBR Neutral colors, smooth sloped hills, crisp
shadows, painterly detail) and deterministic simulation output. Measure before and after with real
numbers — never guess.

## Current Baseline in Repo

Inspect these files before editing:

- [`src/render/fieldmap.ts`](../../src/render/fieldmap.ts): `FieldMap.build()` recomputes the entire
  `sizeX × sizeZ` sky-occlusion and shore-distance grid on the CPU and uploads the full texture up
  to 4×/second (`REBUILD_TICKS = 5`) whenever surface/props change or _any_ prop is growing. At
  `512×512` that becomes 262,144 columns per rebuild on the main thread.
- [`src/render/lighttex.ts`](../../src/render/lighttex.ts): allocates a full-world 3D `rgba8unorm`
  texture `[world.sizeX, world.sizeY, world.sizeZ]`. At `256×64×256` that is 16 MB; at `512×64×512`
  it jumps to **64 MB of 3D VRAM**, risking mobile OOM and bandwidth stalls.
- [`src/render/mesher.ts`](../../src/render/mesher.ts) &
  [`src/render/terrain.ts`](../../src/render/terrain.ts): `meshChunk()` emits one quad per visible
  block face with no coplanar merging, and `TerrainRenderer.update()` rebuilds every dirty chunk
  synchronously in a single frame.
- [`src/render/renderer.ts`](../../src/render/renderer.ts):
  - Line ~513: Cascade 1 (`shadowFarView`) draws `this.flora` **unculled** (`view 2` does not exist
    in `ModelBatch`), meaning every tree/bush in the world is rasterized into the far shadow pass.
  - `ModelBatch` supports 2 LODs (`high` / `low` via `LOD_DISTANCES`), but distant trees past
    ~100–160 blocks still submit full low-poly branch/crown geometry.
- [`src/sim/physics.ts`](../../src/sim/physics.ts):
  - `step()` uses a 1D x-axis insertion sort broadphase and an O(movers × all) `wakeByMovers()`
    scan. Known gap from `docs/ROADMAP.md`: **500 piled bodies take 6–9 ms/tick** on a cloud CPU
    (budget: `< 4 ms`).
- [`src/render/grass.ts`](../../src/render/grass.ts): already scales canopy stride (`frame.wind.w`)
  for larger worlds, but `MAX_BLADES = 900_000` (28.8 MB storage buffer) can be tuned per quality
  tier (`lightweight` / mobile doesn't need 900k blade capacity).

## Detailed Deliverables

### Sub-Task A — Deterministic Perf & Telemetry Harness (`tools/bench.ts`, `tools/shotset.ts`, `deno.json`)

Build the measurement yardstick first so every later optimization is provably real.

1. Add `tools/bench.ts` and `"bench": "deno run -A tools/bench.ts"` in `deno.json`. It must run
   headless in Deno (no browser needed) and print a structured JSON + human summary for:
   - `worldgen_256` and `worldgen_512` (ms to generate voxels + props)
   - `mesh_256_all` and `mesh_512_all` (total ms, mean ms/chunk, total quads/vertices emitted)
   - `sim_empty_200ticks` (mean & p99 ms/tick with 4 idle agents + animals + schools)
   - `physics_500_spread` (mean & p99 ms/tick for 500 awake crates dropped apart)
   - `physics_500_piled` (mean & p99 ms/tick for 500 awake crates piled together)
   - `physics_100_carts` (mean & p99 ms/tick for 100 jointed hand carts)
   - `light_50_lamps` (ms for full flood + moving lamp tick)
2. Extend `RenderStats` (`src/render/renderer.ts`) and `__perf.summary()` (`src/main.ts`) to expose
   cheap frame counters:
   - `terrainQuads`, `floraInstances`, `bodyInstances`, `grassBlades`, `chunksRebuilt`,
     `fieldMapMs`, `estVramMB` (estimated GPU texture + storage buffer footprint).
3. Record baseline numbers in a short comment block or initial report before starting Sub-Task B.

### Sub-Task B — Incremental Dirty-Region `FieldMap` (`src/render/fieldmap.ts`, `src/render/surface.ts`)

Eliminate full-world main-thread CPU rebuilds.

1. Track dirty column bounds (or dirty `CHUNK` tiles) from `SurfaceTexture` edits and `Props`
   changes (including only the specific props whose crown is still growing, rather than re-scanning
   the entire world every 5 ticks).
2. Expand the dirty rectangle by `SHORE_REACH` + max crown radius (12 blocks), recompute sky
   occlusion and signed shore distance **only** inside that padded region, and upload only the dirty
   sub-rectangle via `device.queue.writeTexture` (respecting WebGPU `bytesPerRow` alignment — pad
   rows cleanly or copy into a reusable row-aligned scratch buffer).
3. On initial world load, compute once across the world (fast single pass), then strictly
   incremental thereafter.
4. Add unit/verification test checking that an incremental rebuild after editing blocks or planting
   a sapling produces texel-identical output to a full rebuild!

### Sub-Task C — Camera-Windowed 3D `LightTexture` (`src/render/lighttex.ts`, `src/render/frame.ts`, `src/render/renderer.ts`)

Cap 3D light texture VRAM regardless of world size.

1. Allocate `LightTexture` at fixed window dimensions
   `[min(world.sizeX, 256), world.sizeY,
   min(world.sizeZ, 256)]` (or `[192, world.sizeY, 192]`
   when `lightweight: true` on mobile — cutting mobile 3D light VRAM from 16 MB → 9 MB and 512²
   desktop VRAM from 64 MB → 16 MB).
2. Snap the window origin `(originX, originZ)` to multiples of `LIGHT_CHUNK` (`16`) centered on
   `camera.target` (with hysteresis of 1 chunk so small camera jitters never thrash uploads).
3. When the origin shifts, re-upload only the newly exposed border chunks (or toroidal wrap/clear
   slots cleanly using modular chunk coordinates, updating `lightOrigin` in `Frame`).
4. Add `lightOrigin: vec4f` (origin x, origin z, 1/width, 1/depth) to `F` and `Frame` in
   `src/render/frame.ts` (keep offsets & WGSL in lockstep!), and update `lampLight()` in
   `lightingWgsl` so sampling returns `vec4f(0.0)` cleanly outside the window with zero seams.
5. Verify night-lamps shots on both 256² and simulated 512² coordinates match baseline
   pixel-for-pixel inside the window.

### Sub-Task D — Greedy Coplanar Terrain Meshing & Budgeted Chunk Rebuilds (`src/render/mesher.ts`, `src/render/terrain.ts`)

Cut terrain triangle count by 40–65% with zero visual regression.

1. In `src/render/mesher.ts`, greedy-merge adjacent coplanar faces within each `32×32` chunk slice
   when **all** of the following match:
   - Same face direction (`0..5`),
   - Same `block` id,
   - Same 4-corner AO tuple (`ao[0..3]`),
   - Same 4-corner packed normals (this automatically excludes curved/sloped hill tops and smooth
     normals, merging flat plains, cliff faces, floors, walls, roofs, and riverbeds cleanly without
     breaking smooth shading or AO interpolation!).
2. Check vertex coordinate bit-packing in `terrain.ts` (`local x: 0..32` fits in 6 bits `0..63`,
   `y: 0..64` fits in 7 bits `0..127`, `z: 0..32` fits in 6 bits `0..63` — already supports full
   `32`-wide merged quads with zero shader format changes!). Verify `faceUV(world, face)` uses
   interpolated `world` position, so merged quads tile procedural patterns seamlessly!
3. In `TerrainRenderer.update()`, keep initial startup load fast (build visible chunks around camera
   first, or build all within startup), and during live gameplay cap rebuilds to a time budget
   (e.g., max 4 dirty chunks or 2 ms per frame, prioritizing chunks nearest the camera so large
   `terraform` calls never stall a frame).
4. Add unit tests in `src/render/meshes_test.ts` (or a new `src/render/mesher_test.ts`) verifying:
   - Greedy meshing reduces quad count by ≥ 40% on generated terrain,
   - Sloped columns and vertex AO boundaries remain exact (no cracks, no flipped winding).

### Sub-Task E — Far Shadow Culling, Prop LODs & Lightweight GPU Buffers (`src/render/renderer.ts`, `src/render/models.ts`, `src/render/grass.ts`)

Eliminate redundant GPU vertex & shadow work.

1. **Cull cascade 1 flora shadows:** Give `this.flora` a 3rd cull view (`views = 3` in
   `ModelBatch`), run
   `this.models.cull(cull, this.flora, 2, this.farLightPlanes, camera.eye, farLodDist)` only on
   frames when cascade 1 actually redraws, and draw `this.models.drawShadow(farPass, this.flora, 2)`
   instead of unculled draws!
2. **Quality-scaled grass storage buffers:** Size `GrassRenderer`'s `blades` storage buffer from
   `lightweight` / adapter limits (e.g., `320_000` on lightweight/mobile vs `900_000` on desktop),
   saving ~18 MB VRAM on phones.
3. **Chunk frustum + distance polish:** Audit `TerrainRenderer.draw()` and `WaterRenderer.draw()` to
   ensure zero per-frame JS allocations and tight AABB culling (`maxY` per chunk instead of full
   `world.sizeY = 64` so sky-high empty air above flat beaches doesn't pass frustum tests!).

### Sub-Task F — Physics Spatial Hash Broadphase & Sleeping Islands (`src/sim/physics.ts`)

Hit the standing `< 4 ms` 500-piled-bodies budget deterministically in pure TypeScript.

1. Replace the global O(n²) pair scan & O(movers × all) `wakeByMovers` scan with a deterministic
   fixed-cell **2D/3D spatial hash grid** (cell size = 4 blocks, pre-allocated typed-array head/next
   buckets — zero per-tick allocations!). Sort candidate pairs deterministically by `(a.key, b.key)`
   before narrowphase so results are 100% deterministic regardless of bucket order.
2. Add **warm-starting** (cache normal & tangent impulses by `(bodyA, bodyB, featureKey)` across
   substeps/ticks in a reusable flat map, clamped safely) and **contact-graph sleeping islands**
   (connected components of touching bodies sleep together once every body in the island is below
   `SLEEP_SPEED` / `SLEEP_SPIN` for `SLEEP_TICKS`, and wake together when struck).
3. Audit `src/sim/physics.ts` for hidden per-tick allocations (e.g., `applyImpulse` currently does
   `new Float64Array(9)` and `center()` does `[0, 1, 2].map(...)`!) and replace them with module
   scratch arrays.
4. All existing tests in `src/sim/physics_test.ts` and `src/sim/joints_test.ts` must continue to
   pass, plus determinism tests verifying identical state after 200 ticks across two fresh `Sim`
   instances.

## Explicit Non-Goals & Scope Guardrails

- **Do NOT** add Zig/WASM or any third-party npm/jsr dependencies.
- **Do NOT** change the default world size yet (that is Feature 02 — keep `256×256×64` default here
  so before/after perf comparisons are apples-to-apples).
- **Do NOT** weaken visual quality or disable existing passes (GTAO, shafts, bloom, refraction,
  clouds) on `high` tier to hit numbers.
- **Do NOT** change save format or gameplay behavior.

## Verification & Acceptance Gate

- [ ] `deno task check` passes cleanly.
- [ ] `deno task test` passes cleanly (including new mesher, FieldMap incremental parity, and
      physics determinism tests).
- [ ] `deno task bench` passes these hard budgets on the cloud VM:
  - `terrainQuads` reduced by **≥ 40%** compared to baseline on seed 7.
  - `sim_empty_200ticks` mean **< 1.5 ms/tick**.
  - `physics_500_spread` mean **< 2.5 ms/tick**.
  - `physics_500_piled` mean **< 4.0 ms/tick** (down from 6–9 ms).
  - `fieldMapMs` on incremental single-block/sapling update **< 0.5 ms** even on `512×512`.
- [ ] `deno task shotset /tmp/after-01` completes with `gpuErrors: []` on every shot and shows zero
      visual regressions against `/tmp/before-01` across `noon-wide`, `morning-close`, `shore`,
      `river`, `night-lamps`, and `village`.
- [ ] Write verification report in `docs/playtests/0014-v1.1-01-perf.md` with before/after benchmark
      table and update `docs/v1.1/README.md`.

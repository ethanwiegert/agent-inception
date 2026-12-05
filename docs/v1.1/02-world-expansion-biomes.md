# Feature 02 — Expanded 512×512×64 World, Biomes & Visual Detail

- **Estimated Effort:** ~14 hours
- **Depends On:** Feature 01 (Performance & Scaling Foundation)
- **Save Version Impact:** `SAVE_VERSION` 4 → 5 (backward-compatible migration keeping existing
  `256×256×64` worlds 100% playable)
- **Target Scope:** `src/sim/worldgen.ts`, `src/sim/props.ts`, `src/sim/sim.ts`, `src/sim/save.ts`,
  `src/sim/nature.ts`, `src/sim/animals.ts`, `src/sim/fish.ts`, `src/sim/path.ts`,
  `src/render/terrain.ts`, `src/render/water.ts`, `src/render/grass.ts`, `src/render/designs.ts`,
  `src/render/look.ts`, `src/camera.ts`, `src/render/renderer.ts`

## Goal & Design Intent

Expand the default island to **`512×512×64`** (4× the playable area) — and make every square block
of it worth looking at and exploring.

Rather than simply stretching the current noise field over a bigger square, this milestone uses the
extra space to create **coherent, painterly biomes, gentler river systems with tributaries, rare
tasteful natural landmarks, and a focused graphical detail pass** on terrain, cliffs, shores, water,
and trees. Existing `256×256×64` v4 saves must load cleanly without corrupting edits or shifting
structures.

## Current Baseline in Repo

Inspect these files before editing:

- [`src/sim/worldgen.ts`](../../src/sim/worldgen.ts): defaults to
  `sizeX = 256, sizeZ = 256, sizeY =
  64`, `SEA_LEVEL = 18`. Single monolithic rolling-hill +
  terrace + warped-river formula with one grass/sand/clay/gravel surface palette.
- [`src/sim/sim.ts`](../../src/sim/sim.ts) & [`src/sim/save.ts`](../../src/sim/save.ts):
  `SAVE_VERSION = 4`. `SaveData` currently does **not** record `sizeX`, `sizeY`, `sizeZ`, or
  `genVersion`, and `edits` / `crops` / `props` encode flat indices dependent on `sizeX` and
  `sizeZ`. Changing default dimensions without storing them in `SaveData` would break every existing
  save!
- [`src/sim/props.ts`](../../src/sim/props.ts): `generateProps` runs on a 3×3 jittered grid with
  zones `forest`, `highland`, `meadow`, `shore`, `shallows` read from `nature.ts` Designs.
- [`src/sim/animals.ts`](../../src/sim/animals.ts) & [`src/sim/fish.ts`](../../src/sim/fish.ts):
  hardcoded fixed herd counts (`3, 2, 2, 3, 3`) and fixed fish school counts (`5, 5, 4, 6, 4`), plus
  `Math.hypot(x - cx, z - cz) > 45` for starter river schools.
- [`src/camera.ts`](../../src/camera.ts): `MAX_DIST = 160` (too tight to frame a sweeping 512²
  island vista).
- [`src/render/renderer.ts`](../../src/render/renderer.ts): far shadow cascade (`lightViewProj1`)
  covers `±260` blocks; `look.ts` alternates (`crisp`, `lush`, `storybook`) still need tuning for
  the PBR Neutral tonemap (from `docs/ROADMAP.md` Known Gaps).

## Detailed Deliverables

### Sub-Task A — Explicit World Dimensions & `SAVE_VERSION` 4 → 5 Migration (`src/sim/save.ts`, `src/sim/sim.ts`, `src/sim/worldgen.ts`)

Make world size and generator version first-class saved properties.

1. Bump `SAVE_VERSION` from `4` to `5` in `src/sim/save.ts`.
2. Add optional/persisted fields to `SaveData`:
   - `sizeX: number` (default `512` for new worlds)
   - `sizeY: number` (default `64`)
   - `sizeZ: number` (default `512`)
   - `genVersion: number` (`1` = original v1 `256²` generator; `2` = v1.1 biome generator)
3. Add `MIGRATIONS[4]` in `src/sim/save.ts` that stamps
   `version: 5, sizeX: 256, sizeY: 64, sizeZ:
   256, genVersion: 1` onto any v4 save! Keep
   `generateWorldV1` intact so migrated v4 saves regenerate their exact original terrain, rivers,
   and props before replaying `edits`.
4. Support an optional `?size=256` URL param (for dev/perf comparisons) while defaulting all new
   worlds to `512×512×64` (`genVersion: 2`).
5. Update `Sim.spawn()` (`r < 64` → proportional radius up to `128`), `findPath` (`maxNodes` default
   scaled from `8000` → `16000` for longer walks across 512²), and `save_test.ts` with a regression
   test loading a realistic v4 `256²` save fixture with block edits, crops, and agents and verifying
   every coordinate and block matches 100%.

### Sub-Task B — Coherent 512×512×64 Geography & Painterly Biomes (`src/sim/worldgen.ts`, `src/sim/props.ts`, `src/sim/nature.ts`)

Give the larger island distinct, discoverable character while keeping the center welcoming.

1. Keep the **central sanctuary clearing** around `(sizeX/2, sizeZ/2)` as gentle sunlit meadow near
   a calm river bend (so newly joined agents immediately have flat ground, trees, stone, and water
   within easy walking distance).
2. Add deterministic low-frequency climate/elevation fields (`moisture`, `elevation`, `ruggedness`
   from seeded `fbm2`) producing 5 cohesive, smoothly blended biome zones (stored as a lightweight
   deterministic helper `biomeAt(x, z, seed, sizeX, sizeZ)` usable by worldgen, props, wildlife, and
   `look`!):
   - **Sunlit Meadow** (central heartland: rolling clover slopes, oak groves, wildflowers)
   - **Birch & Blossom Glades** (warm bright hillsides: silver birch stands, denser berry bushes and
     flower drifts)
   - **Pine Highlands & Terraced Cliffs** (higher ridges `h > SEA_LEVEL + 10`: tall evergreens,
     dramatic 2–4 block terraced limestone/stone faces, alpine boulders, scenic overlooks)
   - **Sandy Coves & Turquoise Lagoon** (sheltered coastal bays with gentle shallow shelves, smooth
     sandbars, sea boulders, driftwood logs)
   - **Willow River Delta & Marsh** (low-lying river mouths: clay banks, lush reeds, dense lily-pad
     ponds, weeping/broad canopy trees)
3. Upgrade river carving for 512²:
   - Carve a primary winding river plus 1–2 gentle tributaries meeting it, widening gracefully into
     a shallow delta/cove where it meets the sea, with occasional calm inland ponds.
   - Ensure `generateWorld` + `generateProps` completes in **< 120 ms** for `512×512×64` (keep using
     memoized noise gradients, zero per-column allocations).
4. Add 1–2 tasteful Catalog flora Designs in `src/sim/nature.ts` (still pure Catalog data per ADR
   0002!) to reinforce biome variety — e.g., `willow` (for marsh/riverbanks) and `mossy boulder` /
   `driftwood` (for highlands & coves) — keeping total Catalog entries lean and purposeful.

### Sub-Task C — Rare, Tasteful Natural Landmarks (`src/sim/worldgen.ts`, `src/sim/props.ts`)

Make exploring the 512² world rewarding without cluttering agent build space.

1. Place **3–5 deterministic micro-landmarks** per 512² island (well outside the central 40-block
   spawn meadow, checked for gentle terrain):
   - A weathered **mossy stone arch** or ancient standing-stone circle on a highland ridge.
   - A small **weathered wooden fishing pier** extending 5–6 blocks into a calm cove or river bend.
   - A **hilltop stone cairn** overlooking the sea.
   - A **springhead pool** tucked into a terraced rock shelf with mossy boulders and reeds.
2. Build landmarks solely out of existing Catalog blocks (stone, cobble, planks, log) and props so
   agents can inspect, repair, expand, or dismantle them naturally with existing tools!
3. Add a subtle biome hint to `look` (e.g., `"Biome: Birch Glade"`) so agents understand where they
   are exploring and can journal or build to fit the landscape.

### Sub-Task D — Terrain, Shoreline, Water & Flora Graphical Detail Pass (`src/render/terrain.ts`, `src/render/water.ts`, `src/render/grass.ts`, `src/render/designs.ts`, `src/render/look.ts`)

Directly answer Ethan's goal of **increasing graphical detail and polish across existing assets**:

1. **Terrain & cliff micro-detail (`src/render/terrain.ts`):**
   - Fix the ROADMAP Known Gap where sloped side triangles read as dark facets in shade at close,
     low camera views (smooth normal blend / soft sky-fill clamp on sloped side faces).
   - Enrich exposed cliff stone faces with subtle stratified color banding, warm crevice darkening,
     and mossy top-edge overhangs.
   - Gently tint meadow turf & grass blades by biome moisture/altitude (subtle warm sunlit meadow,
     richer emerald near marsh/shores, slightly cooler highland turf — preserving PBR Neutral hue
     truth!).
2. **Shoreline & shallow-water craft (`src/render/water.ts`, `src/render/terrain.ts`):**
   - Add crisp animated underwater **sunlight caustics** dancing across shallow sandy riverbeds and
     lagoons (fading smoothly with depth and cloud cover, zero extra passes — computed in `water.ts`
     / `terrain.ts`!).
   - Refine shoreline wet-sand gradient and lapping foam breakup so beaches and coves feel crisp and
     tactile at both close and wide camera angles.
3. **Tree & flora silhouette craft (`src/render/designs.ts`, `src/sim/nature.ts`):**
   - Enhance existing tree Designs (oak, pine, birch, bushes) with richer tiered low-poly canopy
     clusters, slightly varied trunk root flares, warmer bark/foliage grain contrast, and soft
     sunlit crown translucency — still zero texture assets and well within triangle budgets!
4. **Look preset parity (`src/render/look.ts`):**
   - Re-tune `Crisp`, `Lush`, and `Storybook` under PBR Neutral (closing the ROADMAP Known Gap) so
     every preset looks publication-ready for postcards in Feature 08.

### Sub-Task E — Scaling Camera, Shadows, Animals, Fish & Ambient Life to 512² (`src/camera.ts`, `src/render/renderer.ts`, `src/sim/animals.ts`, `src/sim/fish.ts`)

Make every world-bound system feel natural at 512×512.

1. **Camera (`src/camera.ts`):** Scale `MAX_DIST` dynamically with world size (`160` on 256², `240`
   on 512²) and adjust default pan bounds cleanly to `worldSize`.
2. **Shadows (`src/render/renderer.ts`):** Verify `lightViewProj1` far-cascade coverage (`±260`–
   `±320` around camera target) gives crisp horizon shadows across the wider terrain without
   peter-panning or shadow acne.
3. **Population scaling (`src/sim/animals.ts`, `src/sim/fish.ts`):** Scale herd counts and fish
   school counts smoothly by `areaScale = Math.max(1, Math.round((sizeX * sizeZ) / (256 * 256)))`
   (e.g., ~2.5×–3× herds/schools on 512², spaced cleanly across biomes so no corner feels deserted
   while keeping sim tick cost negligible).

## Explicit Non-Goals & Scope Guardrails

- **Do NOT** raise `sizeY` above `64` (keeps chunk vertex packing, 3D light window, and memory
  lean).
- **Do NOT** add underground cave networks (breaks column-top `top[]` / `SurfaceTexture` assumptions
  and hurts pathfinding/meshing simplicity).
- **Do NOT** place giant pre-built villages or NPC towns — landmarks must be tiny, sparse, and
  natural so **AI agents** remain the builders of civilization.
- **Do NOT** break `256×256` v4 save loading or overwrite newer saves.

## Verification & Acceptance Gate

- [ ] `deno task check` and `deno task test` pass.
- [ ] `src/sim/save_test.ts` proves v4 `256×256` save → v5 migration preserves exact terrain, edits,
      crops, objects, and villagers, AND new v5 `512×512` save/load round-trips bit-identically.
- [ ] `deno task bench` confirms `worldgen_512` + `generateProps` **< 120 ms**, and sim tick on a
      populated `512×512` island stays **< 2.0 ms**.
- [ ] `deno task shotset /tmp/after-02` passes with `gpuErrors: []` across all shots, including new
      poses showcasing at least 3 distinct biomes (meadow, highland cliffs, cove/lagoon) and all 4
      look presets (`natural`, `crisp`, `lush`, `storybook`).
- [ ] Visual inspection confirms smooth sloped faces (no dark facet stripes), crisp shallow-water
      caustics, natural biome transitions, and clean landmarks.
- [ ] Write report in `docs/playtests/0015-v1.1-02-world-biomes.md` and update
      `docs/v1.1/README.md`.

# Feature 05 — Tactile World Physics: Swimming, Currents, Wind & Responsive Motion

- **Estimated Effort:** ~14 hours
- **Depends On:** Features 01 (Physics Perf), 03 (Living Weather & Wind), & 04 (Wildlife)
- **Save Version Impact:** `SAVE_VERSION` 6 → 7 (if new Part kinds / tether links persist in
  `WorldObject`; ensure seamless migration of older saves + nature Catalog entries on load!)
- **Target Scope:** `src/sim/waterflow.ts` (new), `src/sim/physics.ts`, `src/sim/path.ts`,
  `src/sim/sim.ts`, `src/sim/catalog.ts`, `src/sim/nature.ts`, `src/sim/bodytools.ts`,
  `src/sim/tools.ts`, `src/sim/rules.ts`, `src/render/body.ts`, `src/render/water.ts`,
  `src/render/grass.ts`, `src/render/particles.ts`, `src/render/renderer.ts`, `src/render/frame.ts`,
  `src/audio.ts`

## Goal & Design Intent

Make the physical world feel **tactile, playful, and genuinely alive** — upgrading how water, wind,
grass, bodies, and swimmers physically respond to one another rather than adding dry academic
complexity.

When a Floatsee steps into a river, they should splash in, bob on the surface, swim with visible
strokes, and trail a foam wake behind them. Floating crates and boats should tilt on swells and
drift naturally downstream with river currents. Rolling barrels and trotting sheep should part tall
grass and kick up tiny dust puffs. Wind gusts should spin idle windmills, billow sails, and sway
hanging lanterns.

## Current Baseline in Repo

Inspect these files before editing:

- [`src/sim/path.ts`](../../src/sim/path.ts): `MAX_WADE = 1`, `MAX_SWIM = 3`, `SWIM_DEPTH = 1.25`.
  `standY()` simply lowers feet below `waterTop`, while `Anim` in `src/sim/sim.ts` has no `Wade` or
  `Swim` state — so villagers currently play a dry-land walk animation underwater with no splashes
  or wakes!
- [`src/sim/physics.ts`](../../src/sim/physics.ts): deterministic sampled-point rigid-body + joint
  solver with vertical-only per-part buoyancy (`forces()`, lines ~1072–1098) and uniform
  `WATER_DRAG`, no water flow velocity, no wind forces, and no elastic/rope constraints.
- [`src/render/frame.ts`](../../src/render/frame.ts) &
  [`src/render/renderer.ts`](../../src/render/renderer.ts): `frame.pushers` holds up to 16
  `(x, y, z, radius)` spheres for grass bending (currently filled from villagers and animals near
  the target, not rolling Objects).
- [`src/render/particles.ts`](../../src/render/particles.ts): procedural quads for `Flame`, `Halo`,
  `Spark`, and `Smoke` (`MAX = 2048`). Cleanly extensible for water splashes, wake rings, and soft
  landing dust!
- [`src/sim/catalog.ts`](../../src/sim/catalog.ts): engine Parts (`box`, `sphere`, `cylinder`,
  `cone`, joints `hinge`/`axle`/`slider`/`motor`, devices `lamp`/`flame`/`lever`/`plate`, furniture
  `mattress`).

## Detailed Deliverables

### Sub-Task A — True Swimming, Wading, Wakes & Splashes (`src/sim/sim.ts`, `src/sim/path.ts`, `src/render/body.ts`, `src/render/particles.ts`, `src/render/water.ts`, `src/audio.ts`)

Make entering, crossing, and exiting water feel joyful and alive.

1. **Dedicated `Wade` & `Swim` animation states (`src/sim/sim.ts`, `src/sim/protocol.ts`):**
   - Extend `Anim` with `Wade: 10` and `Swim: 11`.
   - When a villager moves through 1-block-deep water (`0 < depth <= MAX_WADE`), set `Anim.Wade`
     (slower deliberate step, gentle knee-deep splashes).
   - When in deeper water (`depth > MAX_WADE`, up to `MAX_SWIM` — optionally allowing short coastal
     swims up to depth 4 near coves!), set `Anim.Swim`: Floatsee tilts forward slightly, arms pull
     in smooth alternating breaststroke/freestyle arcs, floating head bobs warmly above the surface
     matching wave height!
   - When entering water from dry land (or dropping in from a ledge/pier), emit a **splash event**
     scaled by entry speed.
2. **Water wake rings & splash particles (`src/render/particles.ts`, `src/render/water.ts`):**
   - Add procedural `Splash` (droplet arcs with gravity) and `Ripple` (expanding flat translucent
     foam ring on `waterTop - SURFACE_DROP`) particle kinds in `src/render/particles.ts` (zero
     allocations — fixed ring buffer of transient visual effects!).
   - Moving swimmers, wading villagers, paddling ducks, leaping fish (from Feature 04), and rigid
     bodies hitting/floating in water emit soft expanding wakes and droplet splashes + subtle
     positional splash audio in `src/audio.ts`.

### Sub-Task B — Deterministic River & Coastal Currents + Wave Buoyancy (`src/sim/waterflow.ts`, `src/sim/physics.ts`, `src/render/water.ts`)

Give rivers direction, motion, and real physical push without an expensive cellular fluid solver.

1. **Lightweight deterministic 2D flow field (`src/sim/waterflow.ts`):**
   - Computed once at world load (fast O(wet columns), < 10 ms on 512²) from terrain elevation &
     distance-to-sea gradients: inland rivers flow smoothly downhill toward their delta/sea mouth
     (`speed ~ 0.6–1.4 blocks/s`), calm ponds stay nearly still (`~0.05`), and open coastal coves
     have a gentle rhythmic swell/longshore drift.
   - Store as a compact `Int8Array(sizeX * sizeZ * 2)` (`flowX`, `flowZ` quantized to `[-127, 127]`,
     just 512 KB on 512²!), regenerated deterministically from `World` so **nothing extra needs to
     be saved**!
2. **Currents & multi-point wave buoyancy in `Physics` (`src/sim/physics.ts`):**
   - Inside `Physics.forces()`, apply water drag relative to `(flowX, flowZ)` rather than `(0, 0)`
     so floating crates, logs, barrels, and boats naturally **drift downstream** along rivers and
     turn gently in eddies!
   - Sample buoyancy at 4 corners/endpoints of wide submerged parts (using the deterministic wave
     height function shared with `water.ts`!) so rafts and floating Objects **pitch and roll
     organically on waves** instead of bobbing rigidly flat!
   - Gentle swimmer drift: swimming villagers still follow their A* path cleanly, with visual lean
     into the current.
3. **Visual flow alignment (`src/render/water.ts`):**
   - Upload the compact `rg8snorm` flow map texture (or derive flow direction in `water.ts`) so
     river water ripples and foam streaks visibly glide downstream in the exact direction objects
     drift!

### Sub-Task C — Physical Wind Forces & World Foliage Contact (`src/sim/physics.ts`, `src/render/renderer.ts`, `src/render/grass.ts`, `src/render/particles.ts`)

Connect Feature 03's wind and Feature 05's physical motion across every surface.

1. **Wind forces on rigid bodies & mechanisms (`src/sim/physics.ts`):**
   - Pass deterministic `(windX, windZ, windSpeed)` from `Sim` into `Physics.step()`.
   - Apply gentle aerodynamic push to awake/light Objects proportional to exposed area and wind
     gusts (heavy stone/anchored builds stay rock solid; light crates, hanging hinged
     lanterns/signs, and `sail` parts sway, billow, or roll!).
   - Free axles/unpowered windmills with broad blades catch gusts and turn softly on breezy days!
2. **Rich grass & dust contact (`src/render/renderer.ts`, `src/render/grass.ts`,
   `src/render/particles.ts`):**
   - Expand `frame.pushers` from `16` to **`32`** `vec4f` slots (`src/render/frame.ts`, lockstep TS
     & WGSL) and include moving/awake rigid bodies alongside villagers and animals so rolling
     barrels, sliding carts, and hopping bunnies visibly bend grass & wildflowers aside!
   - Emit tiny warm **footstep/landing dust puffs** (and fallen leaf flutters when bumping/chopping
     trees) via `src/render/particles.ts`.

### Sub-Task D — Curated Tactile Parts (`sail`, `spring`, `tether`) & Playful `toss` (`src/sim/catalog.ts`, `src/sim/physics.ts`, `src/sim/nature.ts`, `src/sim/bodytools.ts`, `src/sim/tools.ts`, `src/render/flora.ts`)

Extend the Catalog with **3 high-leverage alive Parts** (strictly bounded, deterministic) plus
playful tossing:

1. **Three new Catalog Parts (`src/sim/catalog.ts`, `src/sim/nature.ts`):**
   - **`sail`** (`shape: "box"`, unlocked at `hamlet`): catches wind cleanly along its face normal
     (driving sailboats, weathervanes, and wind-powered mills; also billows subtly in `models.ts`
     wind sway!).
   - **`spring`** (`joint: "spring"`, unlocked at `hamlet`): elastic linear/axial constraint
     connecting two pieces with damped Hooke restitution (for cart suspensions, bobbing dock buoys,
     bouncy platforms, and playful traps!).
   - **`tether`** (`shape: "cylinder"`, unlocked at `hamlet`, or mooring/rope constraint between an
     Object and a fixed anchor/post/second Object within 8 blocks): pulls smoothly when taut and
     draws as a gently sagging catenary rope between endpoints! Ideal for mooring boats to piers or
     hanging lanterns/swings.
   - Add 2–3 clean worked-example Designs in `src/sim/nature.ts` (e.g., `mooring buoy`, `wind vane`,
     `hanging lantern` — sailboats arrive in Feature 06!) and ensure worlds saved before v7 gain
     these Catalog entries on load.
2. **Playful `toss` tool (or `throw` args on `put_down` — recommend dedicated `toss` or extending
   `put_down` cleanly in `src/sim/bodytools.ts`):**
   - Lets a villager carrying a light Object (≤ 150 kg) toss it along a bounded parabolic arc toward
     `(x, z)` (max distance 8 tiles, deterministic launch velocity), firing existing `landed` Rule
     triggers and triggering splashes if tossed into a river!

## Explicit Non-Goals & Scope Guardrails

- **Do NOT** make terrain voxels fall or crumble (no sand gravity or structural collapse — agent
  builds must remain safe and reliable).
- **Do NOT** build a 3D cellular or Navier-Stokes water simulation where digging floods/drains the
  entire ocean (keep water blocks deterministic & cheap, with the flow-field layer providing lively
  current visuals & drift).
- **Do NOT** introduce nondeterministic frame-delta physics — every force, current, wind gust, and
  spring runs strictly on the fixed 20 Hz sim tick.
- **Do NOT** regress `deno task bench` budgets (`physics_500_piled < 4.0 ms/tick`).

## Verification & Acceptance Gate

- [ ] `deno task check` and `deno task test` pass, including new unit tests in
      `src/sim/physics_test.ts` and `src/sim/joints_test.ts` for:
  - River current drifting a floating crate downstream deterministically.
  - Wind pushing a `sail` Object and gently spinning an unpowered windmill.
  - `spring` bounce & damping stability (never explodes / NaN across 500 ticks).
  - `tether` mooring preventing a floating Object from drifting past max length.
  - `toss` arc, splash event, weight cap enforcement, and adversary out-of-bounds checks.
  - Swimming/wading animation state transitions (`Idle`/`Walk`/`Wade`/`Swim`).
- [ ] `deno task bench` confirms all physics and sim tick budgets remain green.
- [ ] `deno task shotset /tmp/after-05` passes with `gpuErrors: []`, including new poses:
      `villager-swimming` (Floatsee stroke + wake ring), `river-drift` (floating objects & flow
      streaks), `breezy-sails`, and `grass-pushers`.
- [ ] Write report in `docs/playtests/0018-v1.1-05-alive-physics.md` and update
      `docs/v1.1/README.md`.

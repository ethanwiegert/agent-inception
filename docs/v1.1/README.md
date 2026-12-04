# agent-inception v1.1 — Master Execution Playbook

This directory defines the **v1.1 release roadmap** (~100 hours of autonomous development across 8
dependency-ordered features) on the `v1.1` branch. Every spec is written so a cloud coding agent can
execute complete, test-verified, visually checked development cycles without guesswork.

> [!IMPORTANT]
> **Read before writing any code:** [`CLAUDE.md`](../../CLAUDE.md),
> [`docs/DESIGN.md`](../DESIGN.md), [`GLOSSARY.md`](../../GLOSSARY.md),
> [`SECURITY.md`](../../SECURITY.md), and [`docs/adr/`](../adr/). Never violate an accepted ADR.

## Vision & Guiding Philosophy

v1.1 makes the island **faster, 4× larger, visually richer, more physically alive, and effortless to
share**:

1. **Depth and graphical craft over feature bloat.** Before adding new content, upgrade the visual
   fidelity, animation expressiveness, and polish of what already exists (terrain, water, lighting,
   flora, existing 5 animal + 5 fish species, ambient life, Floatsees, and existing physics). Add
   curated new elements only where they meaningfully elevate the painterly miniature sanctuary.
2. **A world that feels tangibly alive.** Swimming, ripples, wakes, river currents, wind gusts,
   rain-darkened surfaces, bending grass under rolling objects, boats drifting along rivers, and
   expressive idle Floatsees turn the island from a static diorama into a living place.
3. **Effortless social sharing.** Spectators should be able to turn any island into a gorgeous
   framed vintage postcard or a 16:9 / 1:1 / 9:16 timelapse clip in one or two clicks — right in the
   browser, zero external tools, and **never** leaking secret MCP links.
4. **Hard technical invariants stay sacred:**
   - **Zero runtime dependencies.** Pure TypeScript + WebGPU only. No npm/jsr runtime packages, no
     WebGL fallback, no WASM kernels in v1.1.
   - **Deterministic, DOM-free sim (`src/sim/`).** Fixed 20 Hz tick, seeded `Rng` / `hash2`, no
     `Math.random`, no `Date.now()` / wall-clock time in sim logic.
   - **Backward-compatible saves.** Existing `SAVE_VERSION = 4` (`256×256×64`) saves must migrate
     cleanly and remain playable. Never overwrite a save newer than the running code.
   - **Localized UI.** Every new spectator-facing string goes into all 12 bundled locales in
     `src/locales/` (`en`, `es`, `fr`, `de`, `pt`, `it`, `ru`, `ja`, `zh-Hans`, `zh-Hant`, `ko`,
     `ar`) and passes `src/i18n_test.ts` (including Arabic RTL bidi isolation).
   - **Untrusted agents (`SECURITY.md`).** Validate all MCP arguments in `src/sim/`, keep caps and
     rate limits intact, render agent strings as text (never HTML), and never expose `/mcp/<code>`
     or `linkSecret` in exports, postcards, or clips.

## Feature Slate & Dependency Order (~100 Hours)

Execute features **strictly in order** unless two sub-tasks are explicitly marked independent. Each
feature builds on the budgets, data structures, and rendering foundations of the ones before it.

```mermaid
flowchart LR
  F1["01 Performance & Scaling (~14h)"] --> F2["02 512x512 World & Biomes (~14h)"]
  F2 --> F3["03 Living Weather & Atmosphere (~12h)"]
  F2 --> F4["04 Wildlife Detail & Ecosystems (~14h)"]
  F3 --> F4
  F3 --> F5["05 Tactile Physics & Swimming (~14h)"]
  F4 --> F5
  F5 --> F6["06 Boats, Carts & Riding (~12h)"]
  F4 --> F7["07 Living Villagers & Moments (~10h)"]
  F6 --> F7
  F7 --> F8["08 Chronicle, Postcards & Timelapse (~14h)"]
```

| #  | Feature                                             | Spec                                                                   | Est. Effort | Depends On | Save Bump                     | Status                                                                         |
| -- | --------------------------------------------------- | ---------------------------------------------------------------------- | ----------- | ---------- | ----------------------------- | ------------------------------------------------------------------------------ |
| 01 | Performance & Scaling Foundation (GPU + Sim)        | [`01-performance-scaling.md`](01-performance-scaling.md)               | ~14 h       | —          | None                          | `[ ]` A–E done; F blocked on `physics_500_piled` (see [BLOCKERS](BLOCKERS.md)) |
| 02 | Expanded 512×512×64 World, Biomes & Visual Detail   | [`02-world-expansion-biomes.md`](02-world-expansion-biomes.md)         | ~14 h       | 01         | v4 → v5                       | `[ ]` Todo                                                                     |
| 03 | Living Weather, Directional Wind & Atmosphere       | [`03-living-weather-atmosphere.md`](03-living-weather-atmosphere.md)   | ~12 h       | 01, 02     | v5 → v6 (optional fields)     | `[ ]` Todo                                                                     |
| 04 | Living Ecosystems — Fauna Detail & Curated Critters | [`04-wildlife-detail-ecosystems.md`](04-wildlife-detail-ecosystems.md) | ~14 h       | 02, 03     | Compatible (defaulted)        | `[ ]` Todo                                                                     |
| 05 | Tactile World Physics — Swimming, Currents & Wind   | [`05-alive-physics-swimming.md`](05-alive-physics-swimming.md)         | ~14 h       | 01, 03, 04 | v6 → v7 (if Part/state added) | `[ ]` Todo                                                                     |
| 06 | Boats, Carts & Riding Across the Island             | [`06-boats-carts-riding.md`](06-boats-carts-riding.md)                 | ~12 h       | 05         | Compatible (defaulted)        | `[ ]` Todo                                                                     |
| 07 | Living Villagers, Expressive Habits & World Moments | [`07-living-villagers-moments.md`](07-living-villagers-moments.md)     | ~10 h       | 04, 06     | v7 → v8 (moments log)         | `[ ]` Todo                                                                     |
| 08 | Background World Chronicle & Social Share Studio    | [`08-chronicle-postcard-studio.md`](08-chronicle-postcard-studio.md)   | ~14 h       | 02, 07     | Separate IDB store            | `[ ]` Todo                                                                     |

**Total target budget:** ~104 hours (including tests, benchmarks, visual checks, and playtest
gates).

## Standard Operating Procedure (Cloud Agent Loop)

Follow this cycle for every feature (`01` through `08`):

### 1. Pre-Flight

- Read the feature spec in full, plus every file listed in its **Current Baseline in Repo** section.
- Check `git status` and ensure you are branching off or committing cleanly onto `v1.1`
  (recommended: short-lived feature branches like `v1.1/01-perf-scaling` merged back to `v1.1` via
  clean commits or PRs, never directly into `main`).
- Record baseline numbers before editing:
  - Run `deno task check` and `deno task test`.
  - Run `deno task bench` (once added in Feature 01) and `deno task shotset /tmp/before-NN` so you
    have objective before/after proof.

### 2. Phased Implementation (Sub-Task by Sub-Task)

- Implement each feature's sub-tasks (`A`, `B`, `C`…) in order, making a clean commit after each
  green sub-task so work is recoverable and reviewable.
- Write sim unit tests **before or alongside** implementation (`src/sim/*_test.ts`).
- Keep hot paths allocation-free: reuse `Float32Array` / `Float64Array` scratch buffers and `mat4`
  temporaries; never allocate per-frame closures inside `frame()` or `Renderer.render()`.
- Keep `src/render/frame.ts` `F` offsets and the WGSL `Frame` struct in strict lockstep (all
  `mat4x4f` / `vec4f`, no implicit padding mismatches).
- Any new GPU pass must register a `?debug=<name>` skip token in `Renderer.debug` and document it in
  `CLAUDE.md`.

### 3. Mandatory Verification Gate (Per Feature)

Do **not** mark a feature `[x] Done` until **all** of the following pass:

1. **Static & unit checks:**
   - `deno fmt` followed by `deno task check` (zero type, lint, or fmt issues).
   - `deno task test` (all existing + newly added unit, determinism, migration, and i18n tests
     pass).
2. **Performance & memory check:**
   - `deno task bench` meets or improves every budget specified in Feature 01 (and never regresses
     500-body physics or 512² worldgen/meshing budgets).
   - Compare before/after `shotset` metrics (vertex counts, instance counts, software frame ms).
3. **Visual & GPU error check (headless Chromium + SwiftShader):**
   - Run `deno task shotset /tmp/after-NN` and verify **`gpuErrors: []`** across every shot (WGSL
     errors surface only in `__perf.gpuErrors`, not as JS exceptions!).
   - Visually inspect key before/after screenshots (`noon-wide`, `morning-close`, `dusk-into-sun`,
     `night-moon`, `shore`, `river`, `village`, plus feature-specific poses) to verify painterly art
     direction, true colors (PBR Neutral), no black shadow stripes, and no visual artifacts.
4. **Agent / MCP verification (for any feature adding or changing tools, Parts, or Rules):**
   - Run automated MCP integration tests (and, where possible, a short multi-turn playtest including
     an adversarial pass with invalid args, boundary coords, and rate-limit tests).
   - Add a concise playtest/verification summary in `docs/playtests/` (continuing numbering from
     `0014-v1.1-01-perf.md`, etc.).
5. **Update this status board:**
   - Mark the feature `[x] Done` in the table above with the commit SHA and a one-line note of any
     follow-up items.

## Cross-Cutting Invariants & Gotchas

- **Save Version Discipline (`src/sim/save.ts`):**
  - Current `main` is `SAVE_VERSION = 4`.
  - Bump `SAVE_VERSION` only when changing required fields or world-generation compatibility. Add a
    step migration `MIGRATIONS[N]` and a migration test in `src/sim/save_test.ts` testing loading an
    actual v4 fixture.
  - Prefer optional, backward-compatible defaulted fields whenever a full version bump isn't needed.
- **Headless Cloud VM Testing:**
  - Cloud VMs use SwiftShader software WebGPU (`gpuMeasured: false`). Software frame milliseconds
    are valid only for **relative before/after ratios** on the same VM, not absolute 60 fps claims.
  - Always also verify pixel/draw-call/triangle/VRAM counts directly from telemetry so optimizations
    translate reliably to real integrated and mobile GPUs.
- **Localization (`src/locales/`):**
  - Whenever adding keys to `src/locales/en.ts`, add accurate translations to all other 11 locale
    files (`es`, `fr`, `de`, `pt`, `it`, `ru`, `ja`, `zh-Hans`, `zh-Hant`, `ko`, `ar`) in the same
    commit.
  - Wrap mixed-direction tokens (world names, villager names, seed numbers, aspect ratios like
    `16:9`) using `bdi()` / `bidiIsolate()` so Arabic RTL layout stays clean.
- **When to Stop and Escalate:**
  - If an optimization requires breaking determinism, adding a runtime dependency, changing WebGPU
    minimum required limits beyond standard Chromium/mobile defaults, or dropping v4 save support,
    **stop** and record the blocker in `docs/v1.1/BLOCKERS.md` rather than weakening an invariant.

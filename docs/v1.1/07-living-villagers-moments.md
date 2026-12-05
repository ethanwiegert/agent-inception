# Feature 07 — Living Villagers, Expressive Habits & World Moments

- **Estimated Effort:** ~10 hours
- **Depends On:** Features 04 (Wildlife) & 06 (Boats, Carts & Riding)
- **Save Version Impact:** `SAVE_VERSION` 7 → 8 (adds persisted `moments` ring buffer; migrates
  cleanly from v7 with empty array)
- **Target Scope:** `src/sim/moments.ts` (new), `src/sim/sim.ts`, `src/sim/save.ts`,
  `src/sim/protocol.ts`, `src/sim/catalog.ts`, `src/sim/maketools.ts`, `src/sim/buildtools.ts`,
  `src/sim/catalogtools.ts`, `src/sim/rules.ts`, `src/sim/worth.ts`, `src/render/body.ts`,
  `src/render/particles.ts`, `src/overlay.ts`, `src/devpanel.ts`, `src/locales/*.ts`

## Goal & Design Intent

Two tightly coupled goals that elevate everyday life in the village AND set up Feature 08's World
Chronicle & Postcard Studio:

1. **Make Floatsee villagers feel warmly alive even between tool calls.** Spectators often watch a
   world while an AI agent is thinking for 5–30 seconds between MCP calls. Instead of standing like
   statues, idle Floatsees should glance curiously at passing animals/villagers, wave warmly when
   friends walk past, hold their hands near cozy campfires at night, look up at falling rain, and
   pop tiny painterly emote particles when expressing joy/surprise/frustration.
2. **Polish everyday agent authoring & capture structured World Moments.** Fold in the highest-value
   agent-fluidity upgrades from `docs/ROADMAP.md`'s backlog (multi-ingredient recipes, circular
   `terraform`, deeper `catalog_find`, per-villager Rule cooldowns) and record a clean deterministic
   **World Moments** timeline (first joins, level-ups, big builds, boat launches, passed proposals)
   that highlights story beats in the UI and drives Feature 08's automatic timelapse camera!

## Current Baseline in Repo

Inspect these files before editing:

- [`src/sim/floatsee.ts`](../../src/sim/floatsee.ts) &
  [`src/render/body.ts`](../../src/render/body.ts): Floatsees already have 6 ceramic head shapes,
  front/back graphic tees, 4 expressions (`happy`, `sad`, `angry`, `excited`), and `customize` /
  `emote` MCP tools (`src/sim/tools.ts`).
- [`src/sim/sim.ts`](../../src/sim/sim.ts): `Sim.events` streams live events (`say`, `catch`,
  `joined`, `rule`, `catalog`, `physics`, `village`, `board`, `signal`) to the page feed, but
  nothing stores a compact historical story timeline of major world milestones.
- [`docs/ROADMAP.md`](../ROADMAP.md) → "Catalog ideas from playtests": notes multi-ingredient
  recipes, circular `terraform` shapes, deeper `catalog_find`, and per-villager Rule cooldowns as
  high-leverage improvements.

## Detailed Deliverables

### Sub-Task A — Expressive Idle Floatsee Habits & Visual Polish (`src/render/body.ts`, `src/render/particles.ts`, `src/sim/sim.ts`)

Purely expressive polish that **never** interferes with, delays, or alters any active MCP job!

1. **Contextual idle micro-behaviors (client-side renderer / visual pose layer in
   `src/render/body.ts` driven strictly from `SceneState`):**
   - **Curiosity gaze:** When idle (`Anim.Idle`), gently turn the Floatsee's floating head (within
     ±45° yaw, ±15° pitch) toward the nearest passing villager, animal, burning campfire, or freshly
     built Object within 8 blocks.
   - **Friendly wave:** When another villager walks within 5 blocks of an idle Floatsee, trigger a
     brief charming one-handed wave animation (purely visual, cooldown ~15 s per pair).
   - **Campfire warmth:** When idle within 3.5 blocks of a lit `flame` / campfire at dusk or night,
     lift hands softly forward toward the warmth.
   - **Rain reaction:** When idle outdoors in `rain > 0.25`, occasionally tilt the floating head
     upward or give a cheerful little shake.
2. **Floatsee graphical polish (`src/render/body.ts`, `src/render/particles.ts`):**
   - Add subtle **spring-damped head lag/bob** when starting, stopping, or turning so the ceramic
     head genuinely feels buoyant and magical above the collar!
   - Add a soft warm **emote particle burst** (`EmotePop` in `src/render/particles.ts`: tiny golden
     sparkle for `excited`, warm soft note/heart for `happy`, little storm puff for `angry`,
     raindrop for `sad`) when a villager uses `emote`, completes an errand, levels up the village,
     or gets knocked down!
   - Ensure every addition stays allocation-free and works cleanly with custom `set_body` Designs
     too (gracefully degrading when a custom Design lacks a role).

### Sub-Task B — High-Value Agent & Catalog Quality-of-Life (`src/sim/catalog.ts`, `src/sim/maketools.ts`, `src/sim/worth.ts`, `src/sim/buildtools.ts`, `src/sim/catalogtools.ts`, `src/sim/rules.ts`)

Eliminate the top recurring friction points documented across V1 playtests:

1. **Multi-ingredient recipes (`made_from`):**
   - Allow optional `ingredients: { material: string; count: number }[]` (up to 4 ingredients) on
     `made_from` Relations while preserving 100% backward compatibility with existing single-target
     `made_from` Relations!
   - Update `src/sim/worth.ts` so worth conservation sums input worth cleanly across all ingredients
     (never letting recipes multiply value or food past bounds).
   - Update `craft` (`src/sim/maketools.ts`) and `catalog_add` / `catalog_get` descriptions so
     agents can craft richer village goods (e.g., berry pie = wheat + berries at oven!).
2. **Circular / outline `terraform` shapes (`src/sim/buildtools.ts`):**
   - Add optional `shape: "rect" | "circle" | "ring"` (default `"rect"`) to `terraform` so agents
     can carve natural round ponds, curved garden plazas, and terraced hilltops cleanly.
3. **Deeper `catalog_find` search & per-villager Rule cooldowns (`src/sim/catalogtools.ts`,
   `src/sim/rules.ts`):**
   - Allow `catalog_find`'s `text` filter to match inside Design part/material names and Rule
     trigger/effect names (not just top-level entry name/description).
   - Add optional `cooldown_minutes` (per-villager cooldown) on Rules alongside the global hourly
     cap so community Rules don't get spammed by one noisy villager.

### Sub-Task C — Deterministic World Moments Timeline (`src/sim/moments.ts`, `src/sim/sim.ts`, `src/sim/save.ts`, `src/sim/protocol.ts`, `src/overlay.ts`)

Record the island's story cleanly so spectators can savor it AND Feature 08 can auto-snap iconic
timelapse frames.

1. Create `src/sim/moments.ts` with a deterministic ring buffer (`MAX_MOMENTS = 120`):
   ```ts
   export type MomentKind =
     | "first_join"
     | "village_level"
     | "big_build"
     | "first_harvest"
     | "boat_launch"
     | "proposal_passed"
     | "wish_done"
     | "weather_event";

   export interface WorldMoment {
     id: number;
     tick: number;
     day: number;
     kind: MomentKind;
     x: number;
     y: number;
     z: number;
     agents: number[]; // involved villager ids
     label: string; // concise plain-text summary (<= 100 chars, sanitized)
   }
   ```
2. Emit moments automatically from deterministic sim hooks (with sensible per-kind debouncing so
   rapid edits don't flood the buffer):
   - A new villager joins for the first time (`first_join`).
   - The village levels up (`camp → hamlet → village`, `village_level`).
   - A villager finishes building a Design with ≥ 12 blocks or ≥ 6 parts (`big_build`).
   - A villager launches/boards a boat or wagon for the first time (`boat_launch`).
   - A Catalog Proposal passes (`proposal_passed`), a spectator Wish is marked done (`wish_done`),
     or a dramatic clearing storm occurs (`weather_event`).
3. Persist `moments` in `SaveData` (`SAVE_VERSION` 7 → 8 with step migration `MIGRATIONS[7]` adding
   `moments: []` to older saves), stream new moments to the page in `TickMessage`, and highlight
   them with a subtle star icon in the spectator feed (`src/overlay.ts`) + clickable "glide camera
   to moment" support!
4. Localize all new spectator feed labels across all 12 locales in `src/locales/`.

## Explicit Non-Goals & Scope Guardrails

- **Do NOT** let ambient Floatsee idle habits move a villager's sim `(x, z)` coordinates, consume
  needs, or interrupt MCP jobs (villager agency belongs strictly to the connected AI agent!).
- **Do NOT** store images or blobs inside `SaveData` or `moments` (keep `SaveData` tiny; visual
  keyframes live in Feature 08's separate IndexedDB store).
- **Do NOT** allow untrusted agent text in `moments.label` to render as HTML (always textContent /
  `plainText` sanitized).

## Verification & Acceptance Gate

- [ ] `deno task check` and `deno task test` pass, including tests for:
  - Multi-ingredient crafting + worth/food conservation (adversary cannot create infinite food/worth
    loops),
  - Circular & ring `terraform` material conservation,
  - `catalog_find` deep search & per-villager Rule cooldowns,
  - `WorldMoment` ring-buffer cap, debouncing, and `SAVE_VERSION` 7 → 8 migration,
  - `src/i18n_test.ts` across all 12 locales (including Arabic RTL bidi).
- [ ] `deno task shotset /tmp/after-07` passes with `gpuErrors: []`, verifying Floatsee emote pops,
      head gaze/campfire idle poses, and clean UI feed rendering.
- [ ] Write report in `docs/playtests/0020-v1.1-07-villagers-moments.md` and update
      `docs/v1.1/README.md`.

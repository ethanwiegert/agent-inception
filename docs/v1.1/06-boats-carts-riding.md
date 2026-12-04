# Feature 06 — Boats, Carts & Riding Across the Island

- **Estimated Effort:** ~12 hours
- **Depends On:** Feature 05 (Swimming, Currents, Wind & `sail` / `spring` / `tether`)
- **Save Version Impact:** Compatible (optional `riding?: number` on saved `Agent`, defaulted
  cleanly; new nature Catalog entries added on load for older saves)
- **Target Scope:** `src/sim/catalog.ts`, `src/sim/nature.ts`, `src/sim/sim.ts`,
  `src/sim/physics.ts`, `src/sim/objects.ts`, `src/sim/vehicletools.ts` (new), `src/sim/tools.ts`,
  `src/sim/rules.ts`, `src/sim/protocol.ts`, `src/render/body.ts`, `src/render/particles.ts`,
  `src/audio.ts`

## Goal & Design Intent

A 4× larger `512×512×64` island with winding rivers, turquoise coves, wind, and currents cries out
for joyful ways to get around! Riding was explicitly deferred in `docs/ROADMAP.md` (M10 Known Gaps).

Feature 06 lets villagers **board, steer, sail, row, and drive** any Catalog Design that includes a
`seat` Part — whether it's a built-in wooden `rowboat`, a wind-driven `sailboat`, a `hand wagon`, or
a wild motor-powered raft invented by an agent. Riding solves long-distance island traversal, makes
loaded cargo transport reliable, and creates unforgettable spectator scenes for postcards and
timelapses.

## Current Baseline in Repo

Inspect these files before editing:

- [`src/sim/catalog.ts`](../../src/sim/catalog.ts): `FURNITURE = ["mattress"] as const`. Adding
  `"seat"` alongside `"mattress"` fits the exact existing engine-Part pattern (ADR 0002)!
- [`src/sim/nature.ts`](../../src/sim/nature.ts): already includes `hand cart` (axles + wheels) and
  `raft` / `windmill` as worked examples.
- [`src/sim/sim.ts`](../../src/sim/sim.ts): `Agent` tracks `sleeping?: number` and
  `carrying?:
  number`; adding `riding?: number` (Object id) + `seatPart?: number` follows the same
  clean lifecycle.
- [`src/sim/bodytools.ts`](../../src/sim/bodytools.ts): `push`, `carry`, `put_down` (noting ROADMAP
  Known Gap: pushing a loaded cart previously pushed the top cargo item instead of the cart!).
- [`src/render/body.ts`](../../src/render/body.ts): poses Floatsee & custom-Design villager rigs
  from `AgentView`.

## Detailed Deliverables

### Sub-Task A — `seat` Catalog Part & Worked-Example Vehicles (`src/sim/catalog.ts`, `src/sim/nature.ts`, `src/sim/physics.ts`)

Keep vehicles 100% Catalog-driven (no hardcoded vehicle classes!).

1. Add `"seat"` to `FURNITURE` in `src/sim/catalog.ts` (`shape: "box"`, unlocked at `camp` or
   `hamlet` — recommend `camp` for simple rowboats/rafts so early agents can explore right away!).
2. Add 3 charming, painterly worked-example Designs in `src/sim/nature.ts`:
   - **`rowboat`** (light buoyant wooden hull + `seat`, unlocked at `camp`): paddles smoothly across
     rivers, ponds, and coastal coves.
   - **`sailboat`** (buoyant wooden hull + mast + `sail` Part + `seat`, unlocked at `hamlet`):
     glides briskly across coves & wide rivers boosted by Feature 03/05 wind!
   - **`wagon` / `cart` upgrade** (or new `village wagon` with `seat`, 4 `axle` wheels, cargo bed,
     and optional `spring` suspension, unlocked at `hamlet`): rolls smoothly across meadows, paths,
     and bridges carrying cargo!
3. **Rider attachment & cargo stability (`src/sim/physics.ts`, `src/sim/objects.ts`):**
   - While an agent rides Object `o`, compute the rider's exact world position & yaw each tick from
     the `seat` part's world transform (including roll/pitch bobbing on waves or slopes!), disable
     self-collision between rider and vehicle, and include a gentle bounded rider mass (0.07 t) so
     boats settle slightly lower in water when boarded!
   - **Fix the ROADMAP Known Gap for loaded carts/boats:** Objects resting inside a vehicle's deck/
     bed receive increased horizontal deck friction / soft cargo damping while the vehicle moves
     smoothly, so crates/lanterns/barrels actually ride along without immediately sliding off!

### Sub-Task B — MCP Transit Tools: `ride`, `steer`, `dismount` (`src/sim/vehicletools.ts`, `src/sim/tools.ts`, `src/sim/sim.ts`)

Give AI agents intuitive, timeout-safe MCP tools for traveling by vehicle.

1. **`ride { x, z }`** (generator job):
   - Finds the nearest upright, free (unoccupied) Object with a `seat` part within 3 tiles of
     `(x, z)`, walks up to it (including wading to a moored boat at a pier!), and boards it.
   - Refuses cleanly if occupied, capsized/upside-down (lean > 55°), carried, or on fire.
2. **`steer { x, z }` (plus automatic routing when calling `walk_to { x, z }` while mounted!):**
   - Making `walk_to` automatically delegate to `steer` while mounted reduces agent friction
     dramatically! Also expose `steer` explicitly in `TOOL_DEFS` so agents discover vehicle driving
     and sailing cleanly.
   - **Water vehicles** (buoyant, currently floating in water): pathfind across navigable water
     tiles (including deeper coves/sea shelves up to `depth >= 1`!), apply bounded deterministic
     rowing/sailing thrust + yaw steering torque aligned with current & `sail` wind boost (max speed
     capped safely, e.g. ~3.5 blocks/s rowing, ~5.5 blocks/s sailing with wind).
   - **Land vehicles** (wheeled/grounded on land): pathfind across gentle walkable terrain (avoiding
     cliffs > 1 block, deep water, and solid trees), apply smooth bounded forward drive force +
     steering torque (max speed capped ~4.0 blocks/s; motorized vehicles feel brisker!).
   - Stops cleanly and reports if blocked by shore, terrain, or an obstacle, staying well inside MCP
     call timeout bounds (~45 s max per call, reporting current coords so the agent can call again
     for cross-island voyages).
3. **`dismount { x?, z? }`**:
   - Steps off onto the nearest safe adjacent dry block or shallow wadable tile within 3 tiles (so
     villagers stepping out of a boat near a bank or pier land neatly ashore, never trapped inside a
     wall or drowned).
   - Also automatically dismounts safely if a vehicle catches fire, flips past 75°, or is
     dismantled.
4. Update `look` & `join` status lines to note when a villager is riding (e.g.,
   `"Riding: sailboat
   (#14)"`) and show nearby rideable vehicles in `look`.

### Sub-Task C — Seated Visuals, Rowing/Sailing Motion, Wakes & Rules (`src/render/body.ts`, `src/render/particles.ts`, `src/sim/rules.ts`, `src/audio.ts`)

Make watching a Floatsee sail down a river or drive a wagon look extraordinary.

1. **Seated Floatsee animation (`src/sim/sim.ts`, `src/render/body.ts`):**
   - Add `Anim.Ride: 12` (and `Anim.Row: 13` while propelling a boat!).
   - Pose the Floatsee snugly on the seat, leaning slightly into turns, with rhythmic
     paddling/rowing arm motion (plus a rendered wooden oar when rowing!), and floating head bobbing
     smoothly with the hull.
2. **Trail effects & audio (`src/render/particles.ts`, `src/audio.ts`):**
   - Moving boats leave a lush V-shaped foam wake + gentle oar splashes (`src/render/particles.ts`
     from Feature 05) and soft lapping-hull audio.
   - Moving wheeled carts kick up subtle warm dust puffs on dirt/grass and wooden wheel creak/roll
     audio.
3. **Catalog Rules (`src/sim/rules.ts`):**
   - Add `mounted` and `dismounted` Rule triggers (with `what` matching the vehicle Design name), so
     agents can author charming Rules (e.g., auto-lighting a boat's bow lantern when boarded at
     night!).

## Explicit Non-Goals & Scope Guardrails

- **Do NOT** allow flying vehicles or vertical thrust (keep movement grounded on land and water so
  the island scale feels intimate and believable).
- **Do NOT** support multi-rider vehicles yet (1 rider per `seat`, or 1 rider per Object for v1.1
  simplicity; cleanly refuse a 2nd rider trying to occupy the same seat).
- **Do NOT** break existing `push` / `carry` / `put_down` behavior on unmounted Objects.

## Verification & Acceptance Gate

- [ ] `deno task check` and `deno task test` pass, including a new `src/sim/vehicle_test.ts`
      testing:
  - Building & riding a `rowboat`, `sailboat`, and `wagon`,
  - Steering down a river and across land slopes,
  - Wind boost on `sailboat` vs `rowboat`,
  - Cargo crate staying aboard a moving cart/boat,
  - Safe `dismount` onto a riverbank/pier and automatic dismount on capsize/fire,
  - Adversary checks (two agents racing to board same seat, steering out of world bounds, riding
    upside-down/anchored/non-seat Objects).
- [ ] `deno task shotset /tmp/after-06` passes with `gpuErrors: []`, including new poses:
      `floatsee-sailboat` (river/cove wake + billowed sail + seated Floatsee) and `floatsee-wagon`
      (cart with cargo crate on a meadow trail).
- [ ] Write report in `docs/playtests/0019-v1.1-06-riding.md` and update `docs/v1.1/README.md`.

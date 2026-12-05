# v1.1 blockers

Decisions this branch cannot make on its own, with the measurements behind them.

## 01 — `physics_500_piled` performance blocker (resolved)

Resolved on 2026-12-05 without changing the hard budget. The final physics pass combines visible-
motion sleeping, rest-contact damping, object-id indexing, mover binning, adaptive solver work and
benchmark JIT warm-up. Final measured means on this VM are `physics_500_spread` 2.29–2.50 ms (budget
2.5) and `physics_500_piled` 1.99–2.68 ms (budget 4.0); `deno task bench` exits 0 and all 292 sim
tests pass. The original investigation is kept below for context.

### Historical investigation: 01 — `physics_500_piled` cannot reach 4.0 ms/tick with the current solver

- **Owner of the decision:** whoever sets the v1.1 performance budget.
- **Gate:** `deno task bench`, `physics_500_piled.mean_ms < 4.0`.
- **Measured:** 9.2 ms mean (p99 11.3) after the spatial hash, AABB pairs and sleeping islands;
  baseline was 9.5 ms (p99 17.6). The other two physics budgets pass (`spread` 1.8–2.1 vs 2.5,
  `sim_empty` 0.03 vs 1.5). `terrainQuads` and the GPU gates are unaffected.

**Why it is stuck.** The bench drops 500 crates in an 8 × 8 × 8 lattice on flat ground. They never
settle: at tick 400 only ~2% of the objects are below `SLEEP_SPEED` (0.07 blocks/s) for the 15 ticks
sleep needs, so no island ever sleeps and every tick solves the full pile. Per tick that is ~2,000
contacts × 8 solver iterations × 3 rows × 2 substeps ≈ 96k row updates (2.0 ms), ~1,000 narrowphase
pairs × ~20 surface points × 2 directions (2.4 ms), grid 0.8 ms, world and mover collisions 0.5 ms,
contact preparation 0.5 ms, and ~1.5 ms of `sim.step()` outside physics. Inlining the solver loop
and tightening the broadphase to AABBs are already in; what remains is the volume of contact work
itself.

**Options, cheapest first.**

1. **Re-baseline the budget on the hardware where 6–9 ms was measured.** This VM's numbers carry
   ±15% run-to-run noise (`spread` has read 1.80, 2.07 and 2.98 for the same code); a 4.0 ms target
   derived from a 6 ms baseline on a faster machine may not transfer.
2. **Cut `ITERATIONS` 8 → 4** (saves ~1.0 ms) or `SUBSTEPS` 2 → 1 (saves ~3.5 ms). This changes
   resting-stack behaviour, so it needs a stacking playtest and a sign-off that it does not soften
   the tactile physics Feature 05 builds on.
3. **Rewrite the box–box narrowphase as SAT + manifold clipping.** Narrowphase is ~2.4 ms; a 4× gain
   there still leaves ~6.5 ms/tick, so this alone does not close the gap.
4. **WASM or a third-party engine.** Forbidden by the v1.1 invariants (zero runtime dependencies,
   pure TypeScript).

Recommendation: (1) if the original 6–9 ms number came from faster hardware, otherwise (2) with a
stacking playtest attached. Until one of these lands, Feature 01 stays not-Done and Feature 02 (the
4× world) does not start, because its budgets assume Feature 01's baselines.

# Feature 04 — Living Ecosystems: Fauna Detail, Visual Upgrade & Curated Critters

- **Estimated Effort:** ~14 hours
- **Depends On:** Features 02 (Biomes & 512²) & 03 (Living Weather & Wind)
- **Save Version Impact:** Compatible (new species / animal fields default cleanly on older saves;
  existing animals keep their ids, positions, and herds)
- **Target Scope:** `src/sim/nature.ts`, `src/sim/animals.ts`, `src/sim/fish.ts`, `src/sim/sim.ts`,
  `src/sim/protocol.ts`, `src/render/fauna.ts`, `src/render/life.ts`, `src/render/designs.ts`,
  `src/render/water.ts`, `src/audio.ts`

## Goal & Design Intent

Make the island feel genuinely **populated, expressive, and handcrafted** — with the primary
emphasis on **upgrading the visual detail, charm, and lifelike behavior of every species and ambient
creature that already exists**, followed by a small, curated set of cozy biome critters that fill
genuine ecological niches.

> [!IMPORTANT]
> **Guiding principle from Ethan:** Do **not** bloat the world by adding 10+ generic animals. Spend
> ~70% of this milestone polishing the existing 5 animal species, 5 fish species, and 6
> shader-driven ambient life forms to miniature-diorama quality, and ~30% adding 3 thoughtfully
> chosen cozy critters with clear ecological value.

## Current Baseline in Repo

Inspect these files before editing:

- [`src/sim/animals.ts`](../../src/sim/animals.ts): 5 species (`sheep`, `cow`, `chicken`, `duck`,
  `bunny`) with basic `Idle`, `Walk`, `Graze`, `Sleep`, `Flee`, `Follow` modes.
- [`src/sim/nature.ts`](../../src/sim/nature.ts): Catalog Designs for all 5 animal bodies (`role`
  groups: `body`, `product`, `head`, `eyes`, `tail`, legs).
- [`src/render/fauna.ts`](../../src/render/fauna.ts): `buildAnimals()` poses animal pieces using
  `GAITS` (leg swing, sleep drop, bunny hops, chicken pecks, duck bob) and `buildFish()` draws
  hinged-tail fish schools.
- [`src/sim/fish.ts`](../../src/sim/fish.ts): 5 fish species (`minnow`, `trout`, `perch`,
  `mackerel`, `cod`) drifting around home spots.
- [`src/render/life.ts`](../../src/render/life.ts): 160 shader-generated ambient life instances
  (`COUNT = 160`, `COUNT_LOW = 48`, `REACH = 60`) anchored across `dims * 0.76` — at `512×512`,
  spreading 160 instances over 4× the area makes ambient insects/birds look 4× sparser!

## Detailed Deliverables

### Sub-Task A — Priority 1: Visual & Animation Upgrade of Existing Fauna (`src/sim/nature.ts`, `src/render/fauna.ts`, `src/sim/animals.ts`, `src/sim/protocol.ts`)

Make every existing animal look richer and move with charm up close (especially in `morning-close`
and postcard shots!).

1. **Refine existing Catalog animal Designs (`src/sim/nature.ts`):**
   - Keep every animal pure Catalog data (ADR 0002) and preserve existing `role` names so agent
     forks stay compatible, while elevating visual silhouettes and color craft:
     - **Sheep:** softer multi-tuft wool silhouette (`product` role), warm dark face & floppy ears,
       subtle fluffy tail.
     - **Cow:** richer muzzle/horns/spotted patches, gentle tail tuft, grounded posture.
     - **Chicken:** sculpted comb, beak, folded wing accents, subtle tail feathers.
     - **Duck:** warm green/brown drake vs speckled plumage tint variation per `a.id`, crisp bill &
       folded wings.
     - **Bunny:** expressive long ears, cotton-puff tail, soft coat color variation (cream, fawn,
       cocoa) deterministic from `a.id`.
2. **Expressive secondary motion (`src/render/fauna.ts`):**
   - Add per-animal **breathing** (subtle ribcage scale), **ear twitches** and **tail swishes**
     (staggered by `a.id`), **head curiosity** (glancing briefly toward a nearby villager or another
     animal), **wing flutters** on chickens/ducks when startled, and **curled sleeping pose** at
     night.
   - Support **baby / young animals** (`scale ~ 0.62`, slightly bouncier gait, sticking near herd
     center): deterministically spawn 1 youngling in select herds (flag bit in `ANIMAL_STRIDE`
     flags, no product drop until adult — pure visual warmth!).
3. **Richer lifelike herd behaviors (`src/sim/animals.ts`):**
   - **Drink at water:** thirsty land herds occasionally stroll to a nearby river/pond bank and dip
     their heads to drink.
   - **Shelter in rain (from Feature 03):** when `rain > 0.3`, land animals prefer grazing/resting
     beneath nearby tree canopies or roofs (while ducks happily paddle faster in the rain!).
   - **Social herd rhythm:** animals occasionally pause to face each other, graze together in warm
     sunlit patches, and rest together at night.

### Sub-Task B — Priority 1: Fish & Aquatic Life Polish (`src/sim/fish.ts`, `src/render/fauna.ts`, `src/render/water.ts`)

Make rivers, ponds, and turquoise coves genuinely mesmerizing to watch.

1. **Higher-detail fish schooling (`src/render/fauna.ts`):**
   - Smooth curved banking turns (body yaw + slight roll along tangent) instead of rigid straight
     segments, varied depth per fish inside the school, and subtle metallic scale glint in sunlight.
   - Occasional deterministic **surface leaps** (a trout or minnow arcs cleanly out of the water for
     ~0.4 s every few seconds in sunlit calm water, triggering a visible splash ring on the
     surface!).
2. **Reactivity (`src/sim/fish.ts`):**
   - Schools gently scatter/dart aside when a swimmer, boat, or dropped rigid body splashes within 4
     tiles, then regroup smoothly.

### Sub-Task C — Priority 1: World-Anchored Ambient Life Scaled for 512² (`src/render/life.ts`)

Preserve the "discover ambient life by moving through the world" invariant (never carry insects
along with the camera!) while fixing sparsity on 512×512 worlds and raising graphical detail.

1. **World-grid anchored tiling:** Divide the 512×512 world into fixed world-space cells (e.g.,
   `64×64` blocks) and deterministically select the 3×3 or 4×4 cells nearest `camera.target` so
   every creature's `(anchorXZ)` stays **100% locked to fixed world coordinates** while keeping
   dense, lush local populations everywhere across the 512×512 island without multiplying GPU
   instance count!
2. **Higher-detail rendering & biome affinity (`src/render/life.ts`):**
   - Butterflies: distinct sculpted two-lobe wing silhouette in the fragment shader, pausing briefly
     to bob over flower patches, tinted in cozy monarch/sulfur/blue morpho hues.
   - Gulls: crisp bent-wing silhouette, gliding/banking over sandy coves and open sea rather than
     inland forests.
   - Fireflies: warm golden-amber lantern pulse clustered near willow riverbanks and ponds at dusk
     and night.
   - Drifting petals & leaves: synced directly to Feature 03's real wind vector
     (`frame.wind.xy *
     frame.wind.z`), spawning softly near birch/forest crowns and tapering
     off cleanly during rain.

### Sub-Task D — Priority 2: Curated Cozy Critters & Gentle Ecology (`src/sim/animals.ts`, `src/sim/nature.ts`, `src/render/fauna.ts`, `src/sim/sim.ts`, `src/audio.ts`)

Add **exactly 3** high-charm, non-violent biome critters (all pure Catalog Designs + simple
deterministic sim loops):

1. **Songbirds (`songbird`):**
   - Small colorful woodland/meadow birds (robin/bluebird/finch tints from `id`) that hop on meadow
     grass, peck seeds, and take short **arcing flights** to perch on tree crowns, fence posts, or
     villager rooftops! Gently take flight when a villager walks right up to them.
   - Soft dawn/morning chirp hooks in `src/audio.ts`.
2. **Frogs (`frog`):**
   - Found on willow riverbanks, marsh edges, and lily pads (`habitat: "shore"`). Sit quietly with
     throat-pulse idle animation, hop in crisp parabolic arcs, and plop into shallow water with a
     splash ripple if startled. Soft evening croak in `src/audio.ts`.
3. **Pollinator Bees (`bee`):**
   - Small fuzzy golden-striped bees (tiny clusters around meadow wildflowers & beehives/blooming
     bushes) hovering from flower to flower during dry daylight hours (resting at night & in rain).
   - **Gentle ecology hook:** farmland crops within 6 tiles of an active foraging bee patch ripen
     **~20% faster**, visible in `look` (e.g., `"Bees pollinating nearby"`) — rewarding agents who
     plant wildflowers beside their farms!

### Guidance for Future Curated Additions (Rubric for the Cloud Agent)

Before adding _any_ extra ambient detail beyond the 3 critters above, verify it passes all 4 checks:

1. **Strictly cozy & peaceful:** No predators, no animal combat, no death/starvation.
2. **Distinct silhouette & biome role:** Noticeably different motion and habitat from existing
   species (e.g., tiny shore crabs scuttling on sandy beaches is good; a 4th nearly identical
   grazing quadruped is not).
3. **Pure Catalog data + < 0.05 ms sim cost:** Follows ADR 0002 and stays negligible in
   `deno task bench`.
4. **Visually verified up close:** Looks like a miniature hand-painted wooden/ceramic figure in
   `morning-close`, never noisy pixel confetti.

## Explicit Non-Goals & Scope Guardrails

- **Do NOT** add predators, hunting, combat, health bars, or animal death.
- **Do NOT** add more than the 3 curated sim critters above (save extra biome variety for visual
  polish of existing species and shader-driven ambient life).
- **Do NOT** break existing `interact` shearing/milking/egg collection or `is_food_for` Catalog
  Relations.

## Verification & Acceptance Gate

- [ ] `deno task check` and `deno task test` pass (including new tests for bee pollination boost,
      rain-sheltering behavior, frog/songbird habitat spawning on 512², and determinism across 300
      ticks).
- [ ] `deno task bench` confirms populated `512×512` sim tick with all upgraded wildlife stays **<
      2.0 ms/tick**.
- [ ] `deno task shotset /tmp/after-04` passes with `gpuErrors: []`, including close-up fauna
      verification shots (`fauna-meadow`, `fauna-shore-frogs`, `fauna-river-fish`, `dusk-fireflies`)
      checked for silhouette clarity, charm, and zero floating/clipping parts.
- [ ] Verify ambient life stays world-anchored (moving the camera 20 blocks does not drag
      butterflies/fireflies along with it).
- [ ] Write report in `docs/playtests/0017-v1.1-04-wildlife.md` and update `docs/v1.1/README.md`.

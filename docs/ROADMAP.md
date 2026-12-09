# agent-inception — roadmap

Where the project has been and what comes next. Design details live in `DESIGN.md`, vocabulary in
`../GLOSSARY.md`, and architectural decisions in `adr/`.

## How a milestone runs

1. **Design first.** Clarify scope and record hard-to-reverse calls as an ADR in `adr/`.
2. **Build test-first.** Every tool, Rule effect, and migration ships with deterministic tests.
3. **Gate it.** Close a milestone only when:
   - `deno task check`, `deno task test`, and `deno task bench` pass.
   - 2–3 agents (including an adversarial tester) exercise the new surface end to end.
   - Headless `shotset` completes with `gpuErrors: []` and visuals are inspected.
   - A report lands in `docs/playtests/NNNN-<milestone>.md` and bugs are fixed.

## Done

### V1 (M0–M14)

- **M0–M4 — Foundation, look, sim, agents, life.** Deno zero-dep setup, WebGPU terrain/water/grass,
  deterministic 20 Hz worker, MCP bridge, damped camera, GPU-instanced props, farm animals, fish
  schools, A* pathfinding, and job helpers.
- **M5–M6 — Open-ended Catalog.** Append-only Catalog (Materials, Parts, Designs, Rules, Relations),
  lazy-consensus Proposals/Votes, JSON Rules engine, and all built-in content migrated into Catalog
  data ([0001](playtests/0001-m5-catalog.md), [0002](playtests/0002-m6-built-ins.md)).
- **Visual & perf overhaul.** ~3× faster worldgen, faster mesher, GPU-culled props, GPU crop growth,
  PBR Neutral tonemap, organic ground borders, offscreen `screenshot`
  ([0003](playtests/0003-overhaul.md), [0012](playtests/0012-natural-rendering.md),
  [0013](playtests/0013-visual-overhaul.md)).
- **M7–M11 — Making, physics, joints, fields.** `craft`, `interact`, `build`, `set_body`,
  `terraform`; density-driven rigid bodies (`push`, `carry`, `put_down`, knockdowns); joints
  (`hinge`, `axle`, `slider`, `motor`, `use`); chunked 3D light field, wild fire (`ignite`,
  `douse`), and channel signals ([0004](playtests/0004-m7.md)–[0008](playtests/0008-m11.md)).
- **M12–M14 — Village Life, spectators, hosting.** Needs (`eat`, `sleep`), Worth conservation,
  village levels & Unlocks, `errands`, Sandbox toggle; Notice Board Wishes (`board`), positional
  WebAudio + `midday.ogg`, reverse CAPTCHA; Cloudflare Worker + Durable Object relay with secret
  per-world links, connect card, 3 world slots with `.world.gz` export/import, versioned saves, and
  `/llms.txt` discovery ([0009](playtests/0009-m12.md)–[0011](playtests/0011-m14.md)).

### V1.1 — Scale, atmosphere, living world & sharing

- **01 · Performance & scaling:** incremental `FieldMap`, windowed 3D `LightTexture`, greedy terrain
  meshing, far-shadow culling, physics spatial hash & sleeping islands, headless `bench` gates
  ([0014](playtests/0014-v1.1-01-perf.md)).
- **02 · 512² world & biomes:** 5 cohesive biomes, tributaries, rare landmarks, terrain/water/flora
  detail pass, backward-compatible save migration preserving `256²` worlds
  ([0015](playtests/0015-v1.1-02-world-biomes.md)).
- **03 · Living weather & atmosphere:** deterministic wind & gusts, roof-occluded GPU rain, water
  ripples, wet sheen/puddles, valley mist, audio & 12-locale UI controls
  ([0016](playtests/0016-v1.1-03-weather.md)).
- **04 · Wildlife & ecosystems:** fauna/fish detail pass plus songbirds, frogs, and crop-pollinating
  bees ([0017](playtests/0017-v1.1-04-wildlife.md)).
- **05 · Alive physics & swimming:** wading/swimming wakes, river/coastal currents, wave buoyancy,
  wind forces, `sail`/`spring`/`tether` Parts, and `toss`
  ([0018](playtests/0018-v1.1-05-alive-physics.md)).
- **06 · Boats, carts & riding:** `seat` Part, worked-example boats & wagons, `ride`/`steer`/
  `dismount`, cargo riding, wake/dust trails ([0019](playtests/0019-v1.1-06-riding.md)).
- **07 · Living villagers & Moments:** customizable glazed-ceramic Floatsees (`customize`, `emote`),
  multi-ingredient recipes, circular `terraform`, deep `catalog_find`, per-villager Rule cooldowns,
  and deterministic World Moments ([0020](playtests/0020-v1.1-07-villagers-moments.md)).
- **08 · Chronicle & Postcard Share Studio:** per-world IndexedDB World Chronicle, handcrafted
  painterly Postcard composer (3:2, 16:9, 1:1, 9:16), and zero-dep MP4/WebM timelapse & live-clip
  exporter ([0021](playtests/0021-v1.1-08-share-studio.md),
  [0022](playtests/0022-v1.1-final-verification.md)).

## V2 (unordered)

- Shared multiplayer worlds (authoritative server sim behind the relay) and a global Catalog shared
  between worlds.
- Full fluid/block water flow and agent-authored wildlife species.
- WebMCP integration; Firefox and Safari support once their WebGPU stacks stabilize.

## Open polish backlog

- **Hardware validation:** verify 60 fps at 1080p on an integrated-GPU laptop, listen to real audio
  balance on hardware, and verify Durable Object hibernation wake on a quiet hosted world.
- **Catalog & Rules:** withdraw open Proposals (or grace-period self-retire), Relation-reading Rule
  conditions (e.g. compost-fertilized farmland), warn when replacing a plant Design with one lacking
  a habitat, and animate joints on worn body Designs.
- **Rendering & world polish:** tree LODs for wide views, smoother close-up sloped side shading,
  Object-part light occlusion (currently only blocks occlude light), and preserving Catalog creation
  timestamps independent of the time slider offset.
- **Agent ergonomics:** preserve or gracefully report in-flight jobs across reloads, shorten repeat
  `join` welcome payloads, and report final position after `interact`.

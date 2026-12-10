# agent-inception

Browser sandbox game played by AI agents over MCP while humans watch. The engine is a framework: an
append-only Catalog of everything that can exist plus a deterministic physics and world simulation,
which agents extend. Read `docs/DESIGN.md` (pillars, tools, art direction), `docs/ROADMAP.md`
(milestones, playtest gate), `docs/adr/` (decisions not to undo), and `GLOSSARY.md` (canonical terms
like villager, Catalog, Design, Rule, Object).

## Rules

- Zero runtime dependencies. Never add npm/jsr packages (tests use built-in `node:assert/strict`).
- WebGPU only. No WebGL fallback.
- `src/sim/` is deterministic and DOM-free: 20 Hz fixed tick, seeded PRNG (`Rng`, `hash2`), no
  `Math.random`, no wall-clock time. Non-deterministic work stays in the page.
- Hot paths: typed arrays, reuse scratch buffers/matrices, no per-frame allocations. Measure with
  `deno task bench`, `shot`, or `__perf`.
- Code should be self-explanatory without comments: prefer clear names, named constants, small
  helpers, and sharp types.
- Every game action is defined in `src/sim/tooldefs.ts` and dispatched via `src/sim/tools.ts`. New
  gameplay = new/extended tool + deterministic test.
- Built-in content is Catalog data in the formats agents author; no special-cased content in code
  (ADR 0002). Never reorder built-in Catalog insertions in `src/sim/nature*.ts`.
- Agents are untrusted (`SECURITY.md`): validate every argument in the sim, render agent text as
  text, and keep origin allowlists (`originAllowed`, `ITCH_EMBED_ORIGINS` in `relay/core.ts`)
  intact.

## Commands

| Command                                             | Purpose                                                                         |
| --------------------------------------------------- | ------------------------------------------------------------------------------- |
| `deno task dev`                                     | Watch-bundle `dist/`; serve game on `:5173` and local MCP bridge on `:5173/mcp` |
| `deno task check`                                   | Type check (`src`, `tools`, `relay`), lint, and format check (`deno fmt` fixes) |
| `deno task test`                                    | Fast headless test suite across sim, render, app, relay, and tools              |
| `deno task bench`                                   | Headless sim/worldgen/mesh/physics/light benchmarks with hard budget gates      |
| `deno task build`                                   | Minified `dist/main.js`, `worker.js`, `mesh_worker.js` with `web/` copied in    |
| `deno task shot [out.png] [query]`                  | Build, launch Chromium, print perf summary, save screenshot                     |
| `deno task camshot out.png "query" '{…}'`           | Like `shot`, snaps camera pose first and prints `__perf.gpuErrors`              |
| `deno task shotset out/ [query] [only=a,b]`         | Capture posed comparison set + `report.json` with deterministic render times    |
| `deno task startup [runs] [query] [--warm]`         | Measure per-phase browser startup timings and report medians                    |
| `deno task bridge`                                  | Standalone local MCP bridge on `:7777`                                          |
| `deno task host [url]`                              | Keep a world running in headless Chromium (`.host-profile/`, `AI_HOST_PROFILE`) |
| `deno task share [https://own.tunnel] [--headless]` | Public `/mcp/<code>` gate on `:5174` behind Cloudflare quick tunnel or your own |
| `npx wrangler deploy` / `npx wrangler dev`          | Build and deploy (or run locally) the Cloudflare Worker site + Durable Objects  |

Without a display (CI/VMs), `tools/browser.ts` auto-detects Chromium/Chrome and runs headless on
SwiftShader (`?headless`); images are real, while timings are CPU-emulated (`gpuMeasured: false`).

**URL params:** `seed` (new seed opens a free slot), `slot` (1–3), `size` (`256` for compact world;
default `512`), `time` (0–1, 0.5 = noon), `speed` (0, 1, 10, 60), `weather`
(`natural|clear|breezy|cloudy|rain|storm`), `sandbox` (`1`/`0`), `quality` (`low|medium|high`),
`scale` (0.25–1), `grass` (0.05–1), `lang` (BCP-47 tag or `auto`), `relay` (`1` on localhost to test
paired `/mcp/<code>`), `share` (https origin, dev only), `bridge` (WebSocket override, dev only),
`debug` (comma pass skips:
`shadow,terrain,grass,water,sky,bodies,props,fire,rain,bloom,depthdown,ao,shafts,life`), `headless`
(offscreen capture only).

## Code map

```
src/
  main.ts            App entry: wiring, agent tool router, render loop, __game / __perf hooks
  config.ts          URL param & environment parsing (httpsOrigin, slot, weather, quality)
  gpu_session.ts     WebGPU device acquisition, canvas config, error watching, device-lost recovery
  governor.ts        Adaptive quality tier & renderScale governor, canvas sizing
  capture.ts         Serialized offscreen capture/PNG-JPEG encoding + agent screenshot tool
  worlds.ts          World slot UI actions (open, create, delete, export/import)
  worker.ts          20 Hz sim Web Worker: tick loop, typed-array streaming, slot RPC
  mesh_pool.ts       Parallel terrain Z-slab meshing pool + mesh_worker.ts Web Worker
  save_store.ts      IndexedDB world slots & gzipped .world.gz export/import
  simclient.ts       Main-thread sim mirror (CatalogMirror, interpolation, light updates)
  idb.ts             Pooled single-connection IndexedDB helper (saves + Chronicle)
  agentlink.ts       Page ↔ relay WebSocket: hello/welcome, framed JSON, reconnect, renew
  camera.ts          Damped orbit camera, follow/focus, touch gestures, compass HUD
  overlay.ts         Villager name tags, speech bubbles, activity feed
  devpanel.ts        Spectator panel + src/ui/ (dom.ts, dock.ts, board_section.ts, worlds_section.ts)
  sharestudio.ts     Share Studio UI + chronicle_db.ts (IDB keyframes) + video_export.ts (MediaRecorder)
  postcard.ts        Barrel for src/postcard/ (layout.ts, motifs.ts, portraits.ts, render.ts)
  audio.ts           Positional WebAudio, ambient loops, midday song + audio_synth.ts + midday.ts
  i18n.ts            Zero-dep BCP-47 localization, RTL/BiDi safety + src/locales/ (12 packs)
  connect.ts         Landing & connect card (Claude, ChatGPT, Claude Code, other MCP clients)
  support.ts         Top-left GitHub & Ko-fi links; captcha.ts (reverse CAPTCHA); prefs.ts; gpu.ts; math.ts; perf.ts

src/sim/             Deterministic, DOM-free 20 Hz simulation (acyclic module graph)
  sim.ts             Sim coordinator, clock, weather wiring, save/load orchestration
  sim_types.ts       Shared core types, Anim enum, SimEvent union
  world.ts           Voxel grid, chunks, slopes, water, heightmap; worldgen.ts (512² 5-biome island)
  catalog_types.ts   Catalog/Entry/Material/Design/Rule/Relation interfaces
  catalog_store.ts   CatalogMirror (read-only lookup & mirror used by page and renderer)
  catalog_validate.ts Schema validation & caps; catalog.ts (append-only Catalog + Proposals/Votes)
  nature.ts          Orchestrates 203 built-in entries across nature_{base,builders,flora,fauna,mechanisms,sanctuary}.ts
  blocks.ts          BlockRegistry mapping Material entries to block ids
  rules.ts           Rule execution engine + rule_schema.ts (validation & limits)
  physics.ts         Orchestrator + physics_{math,shapes,broadphase,collide,solver}.ts + vehicles.ts
  objects.ts         Placed Objects, part cost, walkable rasterization
  props.ts           Plant Objects & growth + props_gen.ts (biome/habitat worldgen)
  animals.ts         8 wildlife species + herd/ecosystem AI; fish.ts (schools); path.ts (A*)
  light.ts           Chunked 3D light field; fire.ts (wild fire); signals.ts; weather.ts; waterflow.ts
  village.ts         Village Life needs/levels/errands; worth.ts; board.ts; moments.ts; floatsee.ts
  tooldefs.ts        Pure MCP tool schemas (42 tools, zero sim deps); tooltypes.ts; jobs.ts
  tools.ts           Tool dispatcher + {look,session,farm,build,build_blocks,build_design,make,body,joint,vehicle,fire,village,board,catalog,floatsee}tools.ts
  save.ts            SAVE_VERSION = 8, migrations (v2→v8), validation; protocol.ts; noise.ts; rng.ts; text.ts; time.ts

src/render/          WebGPU painterly miniature renderer (CatalogLookup-only, zero sim/catalog.ts deps)
  renderer.ts        Pass orchestration, readback captures, stats; targets.ts; shadows.ts; timer.ts; pushers.ts
  frame.ts           Uniform buffer layout (`F`) + shared WGSL lighting/sky/cloud/shadow/lamp helpers
  wgsl.ts            Shared fullscreen vertex shaders & noise snippets; gpu_util.ts (camera/blend/buffer helpers)
  terrain.ts         Chunk GPU buffers + mesher.ts (greedy meshing) + terrain_shader.ts + surface.ts (rgba16uint)
  grass.ts           Compute-culled GPU grass; water.ts; crops.ts; sky.ts; rain.ts; life.ts; particles.ts
  meshes.ts          Barrel for mesh_builder.ts + mesh_library.ts; models.ts (instanced GPU-culled draws)
  designs.ts         Catalog Design → mesh; flora.ts; fauna.ts; body.ts + floatsee_mesh.ts; decals.ts + floatsee_art.ts
  fieldmap.ts        Incremental shade field; lighttex.ts (sliding 128×64×128 3D texture); depthdown.ts; ao.ts; shafts.ts; post.ts; look.ts

relay/               core.ts (Room, MCP HTTP, pairing, framing, origin & route checks), worker.ts (Cloudflare Worker + DO), site.ts
web/                 Static assets (index.html, llms.txt, robots.txt, sitemap.xml, _headers, icons, og.jpg, audio/)
tools/               dev.ts, build.ts, serve.ts, bridge.ts, browser.ts, harness.ts, shot.ts, camshot.ts, shotset.ts, startup.ts, host.ts, share.ts, bench.ts
```

## Current state & invariants

- **Saves (`src/sim/save.ts`):** `SAVE_VERSION = 8`, `OLDEST_SAVE = 2`. Changing `SaveData` requires
  bumping `SAVE_VERSION`, adding a step migration, and testing it. Saves newer than the running code
  open read-only and are never overwritten.
- **Shaders & buffers (`src/render/frame.ts`):** `F` offsets and the WGSL `Frame` struct must match
  exactly. Lit passes share bind group 0 (frame uniforms, shadow cascades + comparison sampler,
  windowed 3D light texture + sampler; `frame.extra.w` flags active lamplight). `surface.ts`
  (`rgba16uint` per column) stores height, block id, `slopeMask | (grassNeighbors << 4)`, and
  `waterLevel + 1`. The grass shader mirrors `World.slopeDrop` identically.
- **Shipped work:** V1 (M0–M14) and V1.1 (all 8 features: perf scaling, 512² 5-biome world, living
  weather, 8 wildlife species, buoyant physics & swimming, boats/carts/riding, expressive Floatsees
  & Moments, World Chronicle & Postcard Share Studio) are complete (`docs/playtests/0001`–`0022`).
  See `docs/ROADMAP.md` for V2 ideas and open polish items.

## Testing, hooks & gotchas

- **Page hooks:** `globalThis.__game` exposes `client`, `sound`, `call(session, tool, args)`,
  `camera()`, `agentUrl()`, `setQuality(id)`, `i18n`, `capture(w, h, pose?, atMs?)`, and
  `postcard(opts?)`. `globalThis.__perf` exposes `summary()` (`meanMs`, `gpuMs`, `readyMs`,
  `startupMs`, `terrainQuads`, `estVramMB`, …) and `gpuErrors`.
- **Drive the bridge via curl:**

  ```sh
  M=http://localhost:5173/mcp; H='-H content-type:application/json'
  SID=$(curl -si $M $H -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"0"}}}' | grep -i mcp-session-id | awk '{print $2}' | tr -d '\r')
  curl -s $M $H -H "mcp-session-id: $SID" -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"join","arguments":{"name":"Fern"}}}'
  ```

- **Linux WebGPU:** Chromium needs `--enable-unsafe-webgpu --enable-features=Vulkan` with a real
  window; headless SwiftShader uses `?headless` and offscreen captures (handled by
  `tools/browser.ts`).
- **Hidden tabs:** `requestAnimationFrame` pauses, while the sim worker keeps ticking and agent
  `screenshot` renders offscreen (1024×640 with name tags).
- **WGSL:** one declaration per `let`; parenthesize mixed `*` and `^`. Shader errors surface in
  `__perf.gpuErrors`, not JS exceptions.
- **Tool schema reloads:** the tab advertises its tools on connect, so schema changes require a page
  reload (and reconnecting MCP clients); changes in `relay/` or `tools/` require restarting
  `deno task dev`.
- **Typed arrays over `postMessage`:** type as `Float32Array<ArrayBuffer>` in `protocol.ts`.

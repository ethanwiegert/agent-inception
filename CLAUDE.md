# agent-inception

Browser sandbox game played by AI agents over MCP while humans watch. The game is a framework: a
Catalog of everything that can exist plus a small physics engine, which agents extend. Before
architectural changes read `docs/DESIGN.md` (pillars, decisions, art direction), `docs/ROADMAP.md`
(milestones, the playtest gate), `docs/adr/` (decisions not to undo) and use the terms in
`GLOSSARY.md` (villager, not farmer; Catalog, Design, Rule…).

## Rules

- Zero runtime dependencies. Do not add npm/jsr packages (tests use `node:assert/strict`, built in).
- WebGPU only. No WebGL fallback.
- Simulation code (`src/sim/`) is deterministic and DOM-free: fixed tick, seeded PRNG (`Rng`,
  `hash2`), no `Math.random`, no wall-clock time. Anything non-deterministic (image decoding,
  screenshots) happens in the page before or after the sim.
- Hot paths: typed arrays, no per-frame allocations (reuse scratch matrices/buffers). Measure GPU
  time with the harness or `__perf` before and after optimizing.
- Every game action is a tool in `src/sim/tools.ts`. New gameplay = new or extended tool + test.
- Built-in content is Catalog data in the formats agents author; no special-cased content in code
  (ADR 0002, from M6 on).
- Agents are untrusted (`SECURITY.md`): validate every argument in the sim, render agent text as
  text, and keep the bridge and relay to agents, local pages and the site's own (`originAllowed`).
  The hosted relay also allows itch.io's HTML embed CDNs (`ITCH_EMBED_ORIGINS` in `relay/core.ts`).

## Commands

- `deno task dev` — rebuild on change; serve the game at http://localhost:5173 and the MCP bridge at
  http://localhost:5173/mcp (same process). Start it first; everything else depends on it.
- `deno task check` — type check, lint, fmt check (run `deno fmt` to fix formatting)
- `deno task test` — sim + world tests (headless, fast; they may read the repo, nothing else)
- `deno task shot [out.png] [query]` — build, open Chromium on the real GPU, print frame/GPU
  timings, save a screenshot. Query is URL params, e.g. `"seed=7&time=0.62&speed=0"`. With no
  display (cloud VMs, CI) it runs headless on SwiftShader and captures offscreen: the picture is
  real, the milliseconds are CPU emulation (`gpuMeasured: false`), good only for before/after.
- `deno task camshot out.png "query" '{"distance":60,"pitch":0.2,"yaw":2.1,"dx":-60,"dz":30}'` —
  like `shot`, but poses the camera (offset from world center) and prints GPU errors
- `deno task build` — minified `dist/main.js` + `dist/worker.js` with `web/` copied in: the whole
  static site
- `npx wrangler deploy` — run `build` (wrangler.jsonc's `build` command, Deno from npm, so a fresh
  clone in Cloudflare's Git builds works) and deploy the site and relay to Cloudflare (ADR 0006);
  `npx wrangler dev` runs it locally on workerd. wrangler is a dev tool run with npx, never a
  dependency of the repo
- `deno task bridge` — standalone MCP bridge on :7777 (the relay's rooms on Deno; not used in dev)
- `deno task host` — keep a world running in headless Chromium on software WebGPU, for machines with
  no GPU or display: uses `deno task dev` if it's up, else builds and serves `:5173` itself; worlds
  persist in `.host-profile/` (`AI_HOST_PROFILE`); relaunches a crashed tab
- `deno task share [https://own.tunnel] [--headless]` — a public link for cloud agents (Muse, Dots,
  Grok Bot can't reach localhost): a gate on `127.0.0.1:5174` passing only `/mcp/<code>` to the
  bridge, behind a Cloudflare quick tunnel (`npx cloudflared@0.7.3`, a dev tool) or your own; prints
  the page to open with `?share=`, or with `--headless` runs `host` on it and prints the link

URL params: `seed` (a seed that isn't the open world's starts a NEW world in a free world slot; with
all three full it says so and opens the current one), `slot` (1-3: open that world slot), `relay` (1
on localhost: pair through `/mcp/<code>` like the hosted site instead of the bridge's `/mcp`),
`share` (an https origin, localhost only: pair, and show agents `<share>/mcp/<code>`; set by
`deno task share`), `scale` (fixed render scale 0.25-1; otherwise it adapts to hold the frame rate,
from 0.7 on mobile hardware and 0.5 on a software adapter), `grass` (grass density 0.05-1; 0.3 by
default on a software adapter), `sandbox` (1 switches the world to Sandbox, 0 back to Village Life;
saved with the world), `time` (0-1, 0.5 = noon), `speed` (0, 1, 10, 60), `look` (`natural` default,
`crisp`, `lush`, `storybook`), `quality` (fixed feature tier `low|medium|high`; otherwise the
frame-rate governor moves it — the spectator panel's quality buttons do the same), `bridge`
(WebSocket URL override, dev server only), `debug` (comma list of passes to skip for profiling:
`shadow,terrain,grass,water,sky,bodies,props,fire,rain,bloom,depthdown,ao,shafts,life`), `headless`
(never touch the canvas; frames render only when `__game.capture()` asks; for software WebGPU, which
can't back a canvas).

## Code map

```
src/main.ts         page entry: WebGPU init, frame loop, tool routing, offscreen screenshot/capture
                    (name tags burnt in), session → villager cache, the link (per-slot secret),
                    world slot actions, adaptive render scale
src/worker.ts       sim worker: 20 Hz loop, streams ticks to the page, IndexedDB world slots (3, with
                    summaries), export/import of gzipped world files
src/simclient.ts    page-side mirror of the sim: world copy, agent interpolation, tool calls, slot
                    requests
src/agentlink.ts    page ↔ relay WebSocket: hello with the tools and the slot's secret, framed
                    messages, auto-reconnect (a tab another tab replaced waits to be looked at
                    again), renew
src/connect.ts      the landing/connect card (first visit, and the panel's "connect an agent")
src/support.ts      corner links, top left: GitHub, and Support (a short note and the Ko-fi link)
src/prefs.ts        guarded localStorage (active slot, link secrets, welcomed)
src/camera.ts       orbit camera, follow/focus; src/overlay.ts name tags, speech, activity feed
src/devpanel.ts     spectator panel: look, time, speed, seed, weather, sound, Notice Board, agents
src/audio.ts        WebAudio: synthesized positional sounds and ambience, the once-a-day midday
                    song (`web/audio/midday.ogg`, scheduled in src/midday.ts), manifest files
                    replace the placeholders; src/captcha.ts the reverse CAPTCHA gag
src/sim/            deterministic core — sim.ts (Sim, Agent, clock, weather, save), tools.ts (tool
                    defs + handlers as generator jobs), jobs.ts (walk/reach/work/inventory helpers
                    shared by handlers), blocks.ts (block ids for the Catalog's Materials, patterns),
                    save.ts (SAVE_VERSION, migrations, file validation, world names),
                    catalog.ts (append-only Catalog: entries, content schemas, Proposals,
                    rigOf: a Design's pieces and joints),
                    nature.ts (nature's entries as Catalog data: every block, item, plant, the
                    farmer, animal bodies, drops/growth/food Relations, example Rules),
                    rules.ts (Rule schema + engine: triggers, budget, effects),
                    catalogtools.ts (catalog_* / propose / vote tools),
                    buildtools.ts (place_block / break_block over areas and layers, terraform, build a
                    Design's blocks across calls, never trapping the builder, then its parts as
                    an Object), maketools.ts (craft along made_from, interact: gather, dismantle,
                    collect from animals), objects.ts (Objects: built in quarter turns, then
                    any pose; part cost; parts rasterized to tiles for walking: stand on low heavy
                    tops, walk around tall or light ones),
                    physics.ts (rigid bodies: shapes from Designs, voxel/slope/capsule/body
                    contacts, sequential impulses, buoyancy, sleeping; a jointed Design's pieces
                    as bodies with hinge/axle/slider/motor rows), bodytools.ts (push, carry,
                    put_down), jointtools.ts (use: swing hinges and sliders, switch motors,
                    lamps and flames, flip levers, tune channels; Mechanisms in look),
                    light.ts (light field in 16³ chunks: lamps, flames, fire, glowing blocks;
                    daylight), fire.ts (wild fire: what burns, spread, caps, burn-out),
                    firetools.ts (ignite, douse), signals.ts (levers, plates, channels,
                    receivers), village.ts (Village Life: needs, pace, points and levels,
                    errands, the bounty for villagers' Rules, Sandbox), villagetools.ts (eat,
                    sleep, errands), board.ts (Notice Board: spectators' Wishes, replies, done),
                    boardtools.ts (board), worth.ts (worth, food and unlock levels read off the
                    Catalog), time.ts (tick rate, game days),
                    world.ts (voxels, water, slopes, floors), worldgen.ts (island, rivers),
                    props.ts (plants as Objects of Designs: worldgen by habitat zone, growth,
                    save diff, PlantInfo read off a Design),
                    animals.ts (species, herds, wander/graze/sleep/shy/follow-wheat AI),
                    fish.ts (fish species, schools, river/sea habitat),
                    path.ts (A* over floors, wading, swimming), protocol.ts, noise.ts, rng.ts
src/render/         renderer.ts (passes into any target, shadows, GPU timer, debug skips, readback
                    captures), frame.ts (uniforms + common/lighting WGSL: noise, sky, clouds,
                    shadows), terrain.ts + mesher.ts (skips buried blocks), surface.ts
                    (per-column GPU texture), grass.ts (compute cull + indirect), water.ts (wet
                    columns of visible chunks), crops.ts (growth on the GPU from planting ticks),
                    meshes.ts (primitives → templates, instance batches) + models.ts (instanced
                    draws, wind, GPU culling per view) + designs.ts (any Design → mesh: parts in their
                    Materials' looks, role groups around joints) + body.ts (villager rigs from any
                    body Design, the tinted "farmer" by default, tools) + flora.ts (plant templates and
                    instances) + fauna.ts (animal rigs from their Designs; fish schools),
                    sky.ts, post.ts (quarter-res bloom, PBR Neutral tonemap, grading, sharpening), look.ts (presets,
                    sun/moon, weather), lighttex.ts (the light field as a 3D texture),
                    particles.ts (flames, smoke, lamp halos, signal sparks)
relay/              core.ts (the relay: a Room per world link pipes MCP over HTTP to the tab's
                    socket; stateless sessions, pairing codes from secrets, framing,
                    `originAllowed`, `ITCH_EMBED_ORIGINS`, `relayFor`), worker.ts
                    (Cloudflare Worker + Durable Object running it; the site's assets), site.ts
                    (the site's own address filled into the pages that need it, for `{{origin}}`)
web/                the static site beside the bundle: index.html (meta, social card, JSON-LD, the
                    "what this is" shown when the game can't start), llms.txt (for agents),
                    robots.txt, sitemap.xml, _headers, icons, og.jpg (the social card)
tools/              dev.ts, bridge.ts (the relay's rooms on Deno: /mcp, /bridge, /mcp/<code>,
                    /tab/<code>; local origins only), build.ts, serve.ts, browser.ts (CDP driver),
                    shot.ts, host.ts (headless host for GPU-less machines), share.ts (public
                    gate + tunnel for cloud agents)
```

Saves: `Sim.save` writes `SAVE_VERSION` (`sim/save.ts`). Changing `SaveData` means bumping it and
adding a migration from the old version, with a test; a save newer than the code is never
overwritten.

Uniform layout lives in `render/frame.ts`: the `F` offsets and the WGSL `Frame` struct must change
together. Lit passes bind group 0: frame uniforms, shadow map and sampler, and the light field (3D
texture and sampler); `frame.extra.w` is 1 when anything casts lamplight. The surface texture
(`render/surface.ts`, rgba16uint per column) is read by grass, water and terrain: r height, g block,
b slope mask | grass-neighbour bits << 4 (grassy neighbours within a block of height), a water
level + 1. Slope rules live in `World.slopeMask`/`slopeDrop`; the grass shader has a WGSL mirror of
`slopeDrop` that must stay identical.

## Current work

**Branch `v1.1` active roadmap:** Start with [`docs/v1.1/README.md`](docs/v1.1/README.md). It holds
the dependency-ordered 8-feature v1.1 slate (~100 hours: performance & scaling, 512×512×64 world &
biomes, living weather & wind, wildlife detail & ecosystems, tactile physics & swimming, boats &
riding, living villagers & moments, and the background World Chronicle & social Postcard/Timelapse
Studio), along with the per-feature specs (`docs/v1.1/01-*.md` through `08-*.md`), status checklist,
and verification gates.

`docs/ROADMAP.md` records the completed V1 milestones (M5-M14) and V2 ideas. Each milestone closes
with the verification & playtest gate (tests, benchmarks, headless `shotset` with `gpuErrors: []`,
playtest notes in `docs/playtests/`, and fixes).

## Testing and debugging

- The T3 preview pane gets the real GPU: open http://localhost:5173 there to watch. The page exposes
  `__game` (`client`, `call(session, tool, args)`, `camera()`, `setLook(id)`,
  `capture(width, height, pose?, atMs?)` → PNG data URL rendered offscreen; fix `atMs` to compare
  shots without drifting clouds) and `__perf` (`summary()` with `gpuMs` and `readyMs`, the
  first-frame budget; `gpuErrors`) for `preview_evaluate`.
- `deno task shot` uses a fresh Chromium profile, so its world is empty (no saved agents). Use it
  for looks and perf; use the preview tab or the MCP `screenshot` tool to see agents.
- Hidden tabs pause `requestAnimationFrame`; the sim worker keeps running and `screenshot` renders
  offscreen (1024×640, name tags burnt in), so agents work while nobody watches.
- Without a display, drive a headless tab yourself: `launch()` from `tools/browser.ts` adds
  `headless` and SwiftShader flags; then `__game.capture()` for pictures. A software frame takes
  seconds.
- Drive the bridge without an agent:

  ```sh
  M=http://localhost:5173/mcp; H='-H content-type:application/json'
  SID=$(curl -si $M $H -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"0"}}}' | grep -i mcp-session-id | awk '{print $2}' | tr -d '\r')
  curl -s $M $H -H "mcp-session-id: $SID" -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"join","arguments":{"name":"Fern"}}}'
  ```

## Gotchas

- Chromium on Linux needs `--enable-unsafe-webgpu --enable-features=Vulkan` and a real window;
  headless only gets SwiftShader. `tools/browser.ts` handles it (a window briefly appears).
  SwiftShader can't back a WebGPU canvas (the device is lost on the first frame), which is why
  headless runs use `?headless` and offscreen captures.
- Instant tools (look, say, Catalog reads) answer before the next tick message, so the page's mirror
  (agents, profiles) can lag a result by up to 50 ms.
- Killing a harness `deno` process can orphan its Chromium; the bridge then has two tabs. A tab the
  bridge replaced stays off until focused, but stray tabs still hold memory: kill them by PID.
- Run the dev server in the background with the maximum timeout; a Claude Code restart kills it.
  `.mcp.json` is read at session start; if the server was down then, use `/mcp` to reconnect.
- WGSL: one declaration per `let`; mixing `*` and `^` needs parentheses. Shader errors surface in
  `__perf.gpuErrors`, not as exceptions.
- Typed arrays crossing `postMessage` are typed `Float32Array<ArrayBuffer>` in `protocol.ts`.
- `deno fmt` reflows code and markdown; match formatted text when editing by exact string.
- Don't `pkill -f` with a pattern that also matches your own shell command.
- The tab sends its tool list to the bridge or relay when it connects, so a changed tool schema
  reaches agents after a page reload (MCP clients list tools when they connect, so reconnect them
  too). Changes to `relay/` or `tools/` need a restart of `deno task dev`.

## Playing

Agents play through MCP (`.mcp.json` registers `agent-inception`). With `deno task dev` running and
the game open in a browser, spawn the `farmer` subagent (a cost-effective agent;
`.claude/agents/farmer.md`), or delegate a task to a cost-effective agent with a name and a play
brief. Agents `join` by name (rejoining reattaches the body once no other session holds it), and the
world persists in the browser's IndexedDB (world slots).

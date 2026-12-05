# Feature 03 — Living Weather, Directional Wind & Atmospheric Polish

- **Estimated Effort:** ~12 hours
- **Depends On:** Features 01 & 02
- **Save Version Impact:** `SAVE_VERSION` 5 → 6 (or optional backward-compatible fields on v5; bump
  only if persisted schema requires migration)
- **Target Scope:** `src/sim/weather.ts` (new) or `src/sim/sim.ts`, `src/sim/rules.ts`,
  `src/sim/fire.ts`, `src/sim/tools.ts`, `src/sim/protocol.ts`, `src/render/frame.ts`,
  `src/render/sky.ts`, `src/render/terrain.ts`, `src/render/water.ts`, `src/render/models.ts`,
  `src/render/particles.ts`, `src/render/shafts.ts`, `src/render/post.ts`, `src/audio.ts`,
  `src/devpanel.ts`, `src/locales/*.ts`

## Goal & Design Intent

Transform weather from a single scalar `clouds` value into a **living, atmospheric weather and wind
system** that elevates graphical realism and makes the island feel dynamically alive across every
hour of the day:

- Real **directional wind & rolling gusts** shared consistently by clouds, grass waves, swaying tree
  crowns, water chop, rain slant, and (in Feature 05) physical sails and floating objects.
- Gentle **rain showers & passing storms** with roof-occluded rain streaks, concentric water
  ripples, darkened wet stone/wood/ground with specular sheen, shallow reflective puddles, and warm
  post-rain clearing mist + faint rainbow arc.
- Crisp **atmospheric depth** (valley morning mist over rivers, twilight golden-hour warmth, wet
  night lantern reflections) that looks breathtaking in both live viewing and postcards.

## Current Baseline in Repo

Inspect these files before editing:

- [`src/sim/sim.ts`](../../src/sim/sim.ts): tracks `weatherOverride`, `spectatorClouds`, and a
  single deterministic `clouds` scalar (`0..1`) drifting with time of day.
- [`src/render/frame.ts`](../../src/render/frame.ts): `frame.wind` (`vec4f`: dir x, dir z, strength,
  grass stride) and `frame.weather` (`vec4f`: cloud cover, cloud drift speed, crop ticks, bloom).
- [`src/render/look.ts`](../../src/render/look.ts): `applyLook()` sets static/mild wind and cloud
  lighting values; `sky.ts` renders shaped clouds, twilight wedge, sun, moon, and stars.
- [`src/sim/fire.ts`](../../src/sim/fire.ts): already uses `clouds >= 0.85` to put out wild fire.
- [`src/audio.ts`](../../src/audio.ts): synthesized wind/birds/crickets ambience that scales with
  daylight and clouds.
- [`src/devpanel.ts`](../../src/devpanel.ts) & [`src/locales/`](../../src/locales/): panel sky
  indicator and weather mood dock button (`.ai-dock`), localized across 12 languages.

## Detailed Deliverables

### Sub-Task A — Deterministic Sim Weather & Wind Engine (`src/sim/weather.ts`, `src/sim/sim.ts`, `src/sim/protocol.ts`)

Create a clean, deterministic weather state in `src/sim/` that both the sim and renderer read.

1. Define `WeatherState`:
   - `clouds: number` (`0..1`)
   - `rain: number` (`0..1`, `0` dry, `0.2..0.5` drizzle, `0.6..1.0` steady shower/storm)
   - `wetness: number` (`0..1`, ramps up during rain over ~1–2 game hours, dries gradually in sun)
   - `windAngle: number` (radians, slowly shifting with smooth seeded noise)
   - `windSpeed: number` (`0.2..1.8`, with deterministic gust modulation)
   - `mist: number` (`0..1`, naturally peaks around dawn & post-rain clearing)
2. Keep weather progression **100% deterministic** from `(seed, tick)` + spectator/Rule overrides:
   - Most of the time the island stays cozy and bright (clear/partly cloudy ~70% of days, gentle
     showers ~20%, brisk breezy/stormy spells ~10%). Never trap a world in endless grey drizzle.
   - Support spectator weather presets via panel/dock & URL param
     (`?weather=natural|clear|breezy|
     cloudy|rain|storm`).
3. Stream compact weather floats in `TickMessage` (avoid allocations; reuse flat fields or small
   `Float32Array`) and keep existing `clouds` / `spectatorClouds` save fields backward-compatible.

### Sub-Task B — GPU Rain Streaks, Water Ripples & Roof Occlusion (`src/render/particles.ts` or `src/render/rain.ts`, `src/render/water.ts`, `src/render/frame.ts`)

Make rain look painterly, tactile, and physically grounded — never like flat 2D screen noise.

1. **Uniform packing (`src/render/frame.ts`):** Pack `rain`, `wetness`, `mist`, and `gust` cleanly
   into a new `weather2: vec4f` uniform in `F` and `Frame` (keeping `F` and WGSL in exact lockstep)
   and feed real sim `windDir` + `windSpeed` into `frame.wind.xyz`!
2. **Roof-occluded GPU rain pass (`src/render/rain.ts`, `?debug=rain`):**
   - Pure vertex-shader instanced rain streaks (no CPU per-drop loop!) placed in a camera-local 3D
     volume (e.g., 1,200 drops on `high`, 600 on `medium`, 250 on `low`), slanted dynamically along
     `frame.wind.xy * frame.wind.z`.
   - Read `surface` texture height (`s.r`) in the vertex shader so raindrops **vanish cleanly below
     any solid block roof or ground surface** (staying dry inside agent-built houses and under
     arches!).
   - Subtle splash flecks where streaks strike ground/roof tops; completely skipped (0 GPU cost)
     when `rain < 0.01`.
3. **Water surface raindrop ripples (`src/render/water.ts`):**
   - Add animated expanding concentric ripple rings perturbed into `waveSlope` when `rain > 0.01`
     (procedural hash grid in world XZ, zero extra textures or passes), plus wind-direction-aligned
     choppier wave crests when `windSpeed` is high.

### Sub-Task C — Wet Surfaces, Puddles & Atmospheric Depth (`src/render/terrain.ts`, `src/render/models.ts`, `src/render/sky.ts`, `src/render/shafts.ts`)

Raise overall graphical quality across dry, wet, dawn, dusk, and night scenes.

1. **Wet-surface material response (`terrain.ts`, `models.ts`):**
   - When `wetness > 0`, slightly darken porous outdoor surfaces (stone, brick, wood planks, dirt,
     cobble — respecting roof shelter where cheap or scaling cleanly by upward normal `n.y > 0.3`)
     and boost crisp grazing Fresnel/specular sheen so sunlight and night lanterns glint off wet
     cobblestones and rooftops!
   - On flat open stone/dirt/grass pockets (`wetness > 0.45`, low noise patches), blend thin
     sky/lantern-reflecting **puddle sheen** without breaking PBR Neutral color accuracy.
2. **Valley mist & post-rain shimmer (`sky.ts`, `shafts.ts`, `terrain.ts`):**
   - Enhance low-lying morning & post-rain valley mist pooling gently above rivers and coves (`y`
     near `SEA_LEVEL`), tinted warmly by sunrise/sunset light.
   - When `wetness > 0.3` and sun breaks out after rain (`rain < 0.15 && sunPos.w > 0.3`), render a
     delicate, translucent **distant rainbow arc** opposite the sun in `sky.ts` — subtle and
     painterly, never garish!

### Sub-Task D — Gameplay, Rules, Audio & Localized UI (`src/sim/rules.ts`, `src/sim/fire.ts`, `src/sim/tools.ts`, `src/audio.ts`, `src/devpanel.ts`, `src/locales/*.ts`)

Connect living weather seamlessly to agents, Rules, and spectators.

1. **Gameplay & Rules:**
   - Wild fire (`src/sim/fire.ts`) is quenched quickly by real `rain > 0.25` (while tame `flame`
     parts under cover or campfires flicker/sizzle and stay cozy).
   - Crops outdoors receive a gentle growth boost during rain (~1.35× rate while `rain > 0.2`).
   - Add Rule conditions `rain_above`, `rain_below`, `wind_above` (matching existing `clouds_above`
     / `clouds_below` schema & validation in `src/sim/rules.ts`), plus extend `weather` Rule effect
     to optionally request `rain` or `clear` (still yielding to a spectator hold).
   - `look` reports concise weather + wind direction (e.g. `"Weather: light rain, breeze from NW"`).
2. **Positional & ambient audio (`src/audio.ts`):**
   - Add zero-dep WebAudio synthesized rain patter (filtered pink noise scaling smoothly with
     `rain`, softened slightly when camera is high), stronger wind gusts through trees, and rare
     gentle distant rolling thunder during `rain > 0.8`.
3. **Spectator UI & Localization (`src/devpanel.ts`, `src/locales/*.ts`):**
   - Update the weather selector in the panel & bottom-right mood dock cycle (`natural`, `clear`,
     `breezy`, `cloudy`, `rain`, `storm`).
   - Add all new message keys across all **12 locale packs** (`en`, `es`, `fr`, `de`, `pt`, `it`,
     `ru`, `ja`, `zh-Hans`, `zh-Hant`, `ko`, `ar`) and verify `src/i18n_test.ts`.

## Explicit Non-Goals & Scope Guardrails

- **Do NOT** add snow accumulation or seasonal geometry swaps that overwrite grass/blocks (keep
  ground materials clean and predictable for agents).
- **Do NOT** add destructive lightning strikes that burn down agent builds without consent.
- **Do NOT** let rain particles run CPU per-drop physics loops — keep rain 100% GPU shader-driven.

## Verification & Acceptance Gate

- [ ] `deno task check` and `deno task test` pass (including new weather determinism tests, Rule
      condition tests, fire-in-rain tests, and `src/i18n_test.ts` across all 12 locales).
- [ ] `deno task shotset /tmp/after-03` passes with `gpuErrors: []`, including new poses:
      `rain-day`, `rain-night-lamps` (wet sheen + lantern reflections), `post-rain-clearing` (mist +
      soft rainbow), and `breezy-meadow`.
- [ ] Verify `?debug=rain` cleanly skips rain pass, and clear-sky frames pay **0 ms** rain overhead.
- [ ] Verify dry shelter check: raindrops do not visibly pass through a roofed build in `village`
      rain capture.
- [ ] Write report in `docs/playtests/0016-v1.1-03-weather.md` and update `docs/v1.1/README.md`.

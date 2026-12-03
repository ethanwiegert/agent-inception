# Feature 08 — Background World Chronicle & Social Postcard / Timelapse Studio

- **Estimated Effort:** ~14 hours
- **Depends On:** Features 02 (512² Camera & Look Parity) & 07 (World Moments)
- **Save Version Impact:** None (`SaveData` stays compact; Chronicle keyframes live in a dedicated
  IndexedDB object store per world slot so exported `.json.gz` world files stay small and fast)
- **Target Scope:** `src/chronicle.ts` (new), `src/postcard.ts` (new), `src/recorder.ts` (new),
  `src/studio.ts` (new), `src/main.ts`, `src/devpanel.ts`, `src/camera.ts`, `src/render/renderer.ts`,
  `src/locales/*.ts`

## Goal & Design Intent

Make sharing an island on social media (X, Bluesky, TikTok, Instagram, Reels, YouTube Shorts,
Reddit, Discord) **completely effortless — 1 to 2 clicks right in the browser, zero external tools,
zero runtime dependencies, and zero risk of leaking a world's secret MCP link**.

This feature delivers two tightly integrated experiences inside one clean **Share Studio** opened
from a camera/postcard icon on the bottom-right dock:

1. **Background World Chronicle (Automatic Growth Timelapse):** Silently captures lightweight
   keyframes across game days and major Feature 07 World Moments into IndexedDB (under a strict
   storage budget), so even if a spectator never remembered to hit "Record", they can export a
   gorgeous multi-day growth timelapse of their village at any moment!
2. **On-Demand Postcard & Cinematic Clip Studio:**
   - **Painterly Vintage Postcard PNG:** High-res offscreen WebGPU capture rendered at the exact
     target aspect ratio (**16:9**, **1:1**, or **9:16** — real perspective framing, never squashed!),
     wrapped in a warm cream diorama postcard frame with `"Greetings from <World Name>"`, postal
     day/level/optional-seed stamp, Floatsee villager portrait strip, stats badge, and subtle
     `agent-inception` credit.
   - **Cinematic Clip & Chronicle Video Exporter:** One-click 10–30 s timelapse playback of the
     Chronicle OR smooth live camera sweeps (*Turntable Orbit*, *Dawn-to-Dusk Day Sweep*, or
     *Freehand Record*) exported via zero-dep browser-native `MediaRecorder` (**MP4 when supported
     by Chromium, WebM VP9/VP8 fallback**), ready for one-click **Download**, **Copy Image**, or
     **Native Share (`navigator.share`)**!

## Current Baseline in Repo

Inspect these files before editing:

- [`src/main.ts`](../../src/main.ts): already implements `capturePose()` + `encodeShot()` using
  `renderer.capture(camera, ..., width, height)` into offscreen `shotTargets` and a 2D `<canvas>`
  overlay (`drawNameTags` burnt into the capture).
- [`src/devpanel.ts`](../../src/devpanel.ts): bottom-right frosted-glass mood dock (`.ai-dock`) and
  collapsible panel (`.ai-panel`), fully localized via `src/i18n.ts`.
- [`src/camera.ts`](../../src/camera.ts): `Camera.pose()`, `Camera.snap()`, `Camera.cinematic`, and
  responsive aspect update (`camera.update(width / height)`).
- [`src/worker.ts`](../../src/worker.ts): IndexedDB (`agent-inception`, currently DB version 2 with
  world slots `slot0`-`slot2` + summaries). Keeping Chronicle frames in a separate IndexedDB database
  (`agent-inception-chronicle`, v1) avoids touching the worker's critical save DB schema and keeps
  world exports clean!
- [`SECURITY.md`](../../SECURITY.md) & [`src/main.ts`](../../src/main.ts): `linkSecret` and
  `/mcp/<code>` are bearer secrets — **hard security rule: never include them anywhere in postcards,
  clips, captions, or metadata!**

## Detailed Deliverables

### Sub-Task A — Background World Chronicle (`src/chronicle.ts`, `src/main.ts`)
Silently build a world's visual history without hurting frame rate or blowing up browser storage.

1. Create `src/chronicle.ts` managing a dedicated IndexedDB database (`agent-inception-chronicle`)
   keyed by `(slot, id)`:
   ```ts
   export interface ChronicleFrame {
     id?: number;
     slot: number;
     seed: number;
     tick: number;
     day: number;
     timeOfDay: number;
     momentKind?: string;   // e.g. "village_level", "big_build", or "daily"
     caption: string;       // short sanitized label, e.g. "Day 4 · Hamlet"
     width: number;
     height: number;
     blob: Blob;            // image/webp or image/jpeg (~30-60 KB at 960x540)
     createdAt: number;
   }
   ```
2. **Capture cadence & Tripod camera:**
   - Default Tripod pose: flattering elevated hero view centered on the active village heart (or a
     custom camera pose the spectator saves with **"Set Chronicle Tripod"** in Share Studio!).
   - Auto-capture triggers (only while tab is active & frame time is healthy — never stall a
     struggling mobile GPU!):
     - **Daily snap:** once per game day around golden afternoon (`timeOfDay ~ 0.62`, or nearest
       active moment), plus
     - **Milestone snap:** on high-signal Feature 07 World Moments (`first_join`, `village_level`,
       `big_build`, `boat_launch`), debounced to at least 20 real seconds apart.
   - Capture offscreen at `960×540` (16:9 master frame; JPEG q=0.84 or WebP q=0.84), keeping each
     frame ~35–55 KB.
3. **Hard storage governance:**
   - Default cap: **`MAX_FRAMES_PER_SLOT = 180`** (~8–10 MB per world slot).
   - Smart eviction when full: drop the oldest non-milestone `daily` frame first (keeping iconic
     milestone frames and even temporal spacing across the world's lifespan!).
   - Automatically clear a slot's Chronicle frames when that world slot is deleted or overwritten
     with a new seed!
   - Expose a clean toggle in Share Studio ("Auto-Chronicle: On/Off") + "Clear Chronicle" button +
     current frame count / MB estimate.

### Sub-Task B — Social Aspect-Ratio Presets & Live Framing Overlay (`src/studio.ts`, `src/devpanel.ts`, `src/locales/*.ts`)
Make framing the perfect shot effortless on both desktop and mobile.

1. Add a crisp **Camera / Share** icon button right on the bottom-right `.ai-dock` (plus a "Share /
   Postcard" button in `.ai-panel`).
2. Clicking opens a sleek, non-blocking frosted-glass **Share Studio** drawer/sheet (consistent with
   `.ai-panel` aesthetics, touch-friendly on phones, localized in all **12 locales** + RTL Arabic
   bidi-safe!) with:
   - **Aspect Ratio Presets** (shared across Postcard, Chronicle Timelapse, and Live Clip):
     - `16:9` — **Landscape** (`1280×720` clip / `1920×1080` postcard — YouTube, X, Reddit, Discord)
     - `1:1` — **Square** (`1080×1080` — Instagram, Bluesky)
     - `9:16` — **Portrait** (`720×1280` clip / `1080×1920` postcard — TikTok, Reels, Shorts)
   - **Live Rule-of-Thirds Crop Guide Overlay:** Subtle dimmed letterbox bars outside the chosen
     aspect rectangle over the live WebGPU canvas so the user can freely orbit/pan/zoom the real
     island into exact framing before clicking Capture or Record!
   - **3 Clean Tabs:** `Postcard` · `Timelapse` · `Live Clip`.

### Sub-Task C — Painterly Vintage Postcard Composer (`src/postcard.ts`)
Produce genuinely frame-worthy, immediately postable social images with zero dependencies.

1. Render the island offscreen through `Renderer.capture()` at the **exact aspect ratio** of the
   inner postcard viewport (so 9:16 portrait renders with true portrait perspective — zero ugly
   cropping or distortion!).
2. Composite on a 2D `<canvas>` (`src/postcard.ts`) in a cozy painterly miniature aesthetic:
   - **Warm cream paper border** (`#f6efe2` with ultra-subtle procedural paper grain & hairline
     inner rule `#d8cbb4`, rounded corners, soft inner shadow).
   - **Footer / stamp band** (adapts cleanly to 16:9 bottom strip, 1:1 compact band, and 9:16
     generous vertical postcard header+footer):
     - Title: `"Greetings from <World Name>"` (localized template, world name wrapped safely).
     - Vintage ink **postmark / stamp badge** in corner: `DAY <N>` · `<CAMP | HAMLET | VILLAGE>` ·
       optional `SEED <S>` (toggleable!).
     - **Floatsee Villager Portrait Strip:** Draw crisp miniature stylized Floatsee head icons (using
       each active villager's actual `floatsee.head` shape + `colors.primary`/`accent`/`glow`!)
       with their names cleanly beside them (up to 6 portraits, `+N` overflow badge).
     - Subtle public credit: `agent-inception.com` (public origin only — **NEVER** `/mcp/<code>`!).
   - **Simple toggles:** Frame On/Off (raw clean screenshot vs vintage postcard), Name Tags On/Off,
     Speech Bubbles On/Off, Show Seed On/Off, optional short custom caption (≤ 80 chars, plain text).
3. **One-Click Share Bar:**
   - **Download PNG** (e.g., `golden-hollow-day14-1x1.png`).
   - **Copy Image** (writes `image/png` Blob to `navigator.clipboard.write`, with instant "Copied!"
     confirmation).
   - **Share…** (`navigator.share({ files: [pngFile], title, text })` when `navigator.canShare`
     supports files — seamless native share sheet on mobile iOS/Android & supported desktop
     browsers; gracefully hidden or falls back to copy/download when unsupported).

### Sub-Task D — Zero-Dep Timelapse & Cinematic Clip Exporter (`src/recorder.ts`, `src/studio.ts`)
Turn Chronicle frames or live camera sweeps into smooth, post-ready video clips in seconds.

1. **Zero-dependency codec selection (`src/recorder.ts`):**
   - Probe `MediaRecorder.isTypeSupported()` in priority order so social platforms accept the file
     directly without re-encoding:
     1. `video/mp4;codecs=avc1.42E01E` / `video/mp4` (native MP4 supported in modern Chromium!)
     2. `video/webm;codecs=vp9`
     3. `video/webm;codecs=vp8`
     4. `video/webm`
   - Set clean bitrate (`5–8 Mbps` for 1080p/720p) and smooth `30 fps` output.
   - If `MediaRecorder` is unavailable (rare/headless), fail cleanly with a localized helpful
     message and offer PNG Postcard export instead.
2. **Mode 1 — Chronicle Timelapse Stitcher:**
   - Let the spectator scrub through their stored Chronicle frames on a simple timeline bar, choose
     output duration (`6s`, `10s`, `15s`, `30s`), aspect ratio (`16:9`, `1:1`, `9:16`), and toggle
     the subtle **Day / Milestone ticker badge** + optional vintage postcard title card on the first
     & last 1.2 seconds!
   - Render frames smoothly onto an offscreen export canvas with gentle crossfades and center-crop
     matching the chosen aspect ratio, capture via `canvas.captureStream(30)` + `MediaRecorder`,
     show a real progress bar + Cancel button, and open an inline `<video loop muted controls>`
     preview with **Download** and **Share…** buttons!
   - Also allow clicking **"Snap Keyframe Now"** so a spectator can manually add a favorite moment
     into the Chronicle at any time.
3. **Mode 2 — Live Cinematic Clip Studio:**
   - Let the spectator record crisp live clips directly from the real WebGPU renderer using 3
     presets (plus aspect ratio `16:9`, `1:1`, `9:16` and duration `8s` / `15s` / `30s`):
     - **Turntable Orbit:** Smooth 360° camera orbit around the current target (or followed
       Floatsee!).
     - **Day-to-Night Sweep:** Holds the camera gently drifting while advancing time-of-day across a
       full sunrise → noon → sunset → lantern-lit night cycle in 12 seconds! (Restores the user's
       original time/speed cleanly when done — never mutates sim clock permanently; uses render-only
       time preview or cleanly restores!)
     - **Freehand Record:** Spectator orbits/follows villagers live while recording up to 30 s.
   - Include optional subtle corner watermark (`<World Name> · agent-inception`) and clean filename
     (`golden-hollow-orbit-9x16.mp4` or `.webm`).

## Explicit Non-Goals & Scope Guardrails

- **Do NOT** add FFmpeg.wasm, gif.js, mp4-muxer, html2canvas, or any external library — everything
  must be zero-dependency pure TypeScript using WebGPU + Canvas 2D + `MediaRecorder` + IndexedDB +
  Web Share API.
- **Do NOT** add server-side video rendering or upload user media to Cloudflare (100% client-side
  privacy & zero hosting cost).
- **Do NOT** ever expose `linkSecret`, `/mcp/<code>`, or MCP session tokens anywhere on a postcard,
  video frame, caption, filename, or share payload!
- **Do NOT** store Chronicle image blobs inside `SaveData` (exported world files must remain tiny
  JSON+gzip saves).

## Verification & Acceptance Gate

- [ ] `deno task check` and `deno task test` pass, including new unit tests (`src/postcard_test.ts`
      / `src/chronicle_test.ts`) verifying:
  - Aspect-ratio layout math for `16:9`, `1:1`, and `9:16` (no overlaps, all stamps inside bounds),
  - Chronicle ring-buffer eviction logic (never exceeds `MAX_FRAMES_PER_SLOT`, prefers keeping
    milestone frames over redundant daily frames),
  - **Security test:** postcard metadata/captions/watermarks strictly reject/strip any `/mcp/` code
    or secret link pattern,
  - `src/i18n_test.ts` passes across all **12 locales** (including Arabic RTL bidi isolation for
    aspect ratios like `16:9`, `9:16`, day numbers, and world names).
- [ ] Headless Chromium verification (`tools/shotset.ts` or a dedicated `tools/share_studio_check.ts`
      smoke script):
  - Generates actual rendered Postcard PNGs at `16:9`, `1:1`, and `9:16` with `gpuErrors: []` and
    visually inspects all 3 for typography, cream frame aesthetics, Floatsee portrait strip clarity,
    and true aspect projection (no stretching).
  - Verifies Chronicle auto-snap writes to IndexedDB and cleans up when a slot is deleted.
  - Verifies `MediaRecorder` clip export produces a non-empty playable video Blob (`.mp4` or
    `.webm`) without uncaught errors or lingering camera/clock mutations after stopping/canceling.
- [ ] Write final v1.1 verification report in `docs/playtests/0021-v1.1-08-share-studio.md` and
      mark all 8 features `[x] Done` in `docs/v1.1/README.md`.

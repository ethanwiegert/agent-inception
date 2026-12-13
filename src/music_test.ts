import { deepStrictEqual as assertEquals, ok } from "node:assert/strict";
import {
  DAWN_END,
  DAWN_START,
  dayMusicBlend,
  dayNightMix,
  DUSK_END,
  DUSK_START,
  LOOP_XFADE_S,
  loopCrossfadeGains,
} from "./music.ts";

Deno.test("music: full day and full night hold steady at 1 and 0", () => {
  for (const t of [DAWN_END, 0.4, 0.5, 0.6, DUSK_START]) {
    assertEquals(dayMusicBlend(t), 1);
    const mix = dayNightMix(t);
    ok(Math.abs(mix.day - 1) < 1e-9);
    ok(Math.abs(mix.night) < 1e-9);
  }
  for (const t of [0, 0.1, DAWN_START, DUSK_END, 0.9, 0.999]) {
    assertEquals(dayMusicBlend(t), 0);
    const mix = dayNightMix(t);
    ok(Math.abs(mix.day) < 1e-9);
    ok(Math.abs(mix.night - 1) < 1e-9);
  }
});

Deno.test("music: dawn rises smoothly, dusk falls smoothly, and equal-power holds across the full day", () => {
  let prev = dayMusicBlend(DAWN_START);
  for (let i = 1; i <= 20; i++) {
    const t = DAWN_START + ((DAWN_END - DAWN_START) * i) / 20;
    const cur = dayMusicBlend(t);
    ok(cur >= prev, `dawn should rise at ${t}`);
    prev = cur;
  }
  ok(Math.abs(dayMusicBlend((DAWN_START + DAWN_END) / 2) - 0.5) < 1e-9);

  prev = dayMusicBlend(DUSK_START);
  for (let i = 1; i <= 20; i++) {
    const t = DUSK_START + ((DUSK_END - DUSK_START) * i) / 20;
    const cur = dayMusicBlend(t);
    ok(cur <= prev, `dusk should fall at ${t}`);
    prev = cur;
  }
  ok(Math.abs(dayMusicBlend((DUSK_START + DUSK_END) / 2) - 0.5) < 1e-9);

  for (let i = 0; i <= 100; i++) {
    const mix = dayNightMix(i / 100);
    const power = mix.day * mix.day + mix.night * mix.night;
    ok(Math.abs(power - 1) < 1e-9, `equal power at ${i / 100}: ${power}`);
  }
});

Deno.test("music: timeOfDay wraps cleanly and handles non-finite inputs", () => {
  assertEquals(dayMusicBlend(1.5), 1);
  assertEquals(dayMusicBlend(-0.5), 1);
  assertEquals(dayMusicBlend(2.0), 0);
  assertEquals(dayMusicBlend(Number.NaN), 1);
});

Deno.test("music: loop crossfade holds equal power across seam and finishes cleanly", () => {
  const dur = 160;
  const before = loopCrossfadeGains(100, dur);
  assertEquals(before.active, false);
  assertEquals(before.out, 1);
  assertEquals(before.inc, 0);

  let prevInc = 0;
  for (let i = 1; i <= 19; i++) {
    const t = dur - LOOP_XFADE_S + (LOOP_XFADE_S * i) / 20;
    const xf = loopCrossfadeGains(t, dur);
    assertEquals(xf.active, true);
    assertEquals(xf.done, false);
    ok(xf.inc >= prevInc, `incoming gain should rise at ${t}`);
    prevInc = xf.inc;
    const power = xf.out * xf.out + xf.inc * xf.inc;
    ok(Math.abs(power - 1) < 1e-9, `equal power at ${t}: ${power}`);
  }

  const end = loopCrossfadeGains(dur - 0.02, dur);
  assertEquals(end.active, true);
  assertEquals(end.done, true);
  assertEquals(end.out, 0);
  assertEquals(end.inc, 1);

  assertEquals(loopCrossfadeGains(2, Number.NaN).active, false);
});

Deno.test("music: manifest ships sunlit.m4a and moonlit.m4a with valid MP4 headers", async () => {
  const dir = new URL("../web/audio/", import.meta.url);
  const manifest = JSON.parse(await Deno.readTextFile(new URL("manifest.json", dir)));
  assertEquals(manifest.dayMusic, "sunlit.m4a");
  assertEquals(manifest.nightMusic, "moonlit.m4a");
  for (const file of [manifest.dayMusic, manifest.nightMusic]) {
    const bytes = await Deno.readFile(new URL(file, dir));
    ok(bytes.length > 100_000, `${file} is non-trivial audio`);
    // ISO-BMFF / M4A container starts with box size (4 bytes) followed by ASCII "ftyp"
    const tag = new TextDecoder().decode(bytes.subarray(4, 8));
    assertEquals(tag, "ftyp", `${file} has valid ftyp container header`);
  }
});

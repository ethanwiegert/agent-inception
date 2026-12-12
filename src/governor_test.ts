import { deepStrictEqual as assertEquals, ok as assert } from "node:assert/strict";
import { FrameGovernor, grassForQuality } from "./governor.ts";

function fakeCanvas(clientWidth = 1280, clientHeight = 720): HTMLCanvasElement {
  return { clientWidth, clientHeight, width: 0, height: 0 } as unknown as HTMLCanvasElement;
}

function feedWindow(
  gov: FrameGovernor,
  startMs: number,
  frameMs: number,
  gpuMs: number,
  softwareGpu = false,
  canUpgrade = true,
) {
  const result = { qualityChanged: false, scaleChanged: false };
  let now = startMs;
  while (now - startMs < 2050) {
    now += frameMs;
    const step = gov.sample(now, frameMs, gpuMs, softwareGpu, canUpgrade);
    if (step.qualityChanged) result.qualityChanged = true;
    if (step.scaleChanged) result.scaleChanged = true;
  }
  return { now, ...result };
}

Deno.test("governor: every device starts on low quality unless fixedQuality is passed", () => {
  const desktop = new FrameGovernor(fakeCanvas(1280, 720), false, null, null, false);
  assertEquals(desktop.quality, "low");
  assertEquals(desktop.qualityFixed, false);
  assertEquals(desktop.renderScale, 1);

  const mobile = new FrameGovernor(fakeCanvas(390, 844), true, null, null, false);
  assertEquals(mobile.quality, "low");
  assertEquals(mobile.renderScale, 0.7);

  const fixed = new FrameGovernor(fakeCanvas(1280, 720), false, null, "high", false);
  assertEquals(fixed.quality, "high");
  assertEquals(fixed.qualityFixed, true);
});

Deno.test("governor: low-end grass density is lighter than medium and high", () => {
  assert(grassForQuality("low", null, false) < grassForQuality("medium", null, false));
  assert(grassForQuality("low", null, true) <= grassForQuality("low", null, false));
  assertEquals(grassForQuality("low", 0.5, false), 0.5);
});

Deno.test("governor: upgrades from low only after sustained headroom and never before sceneReady", () => {
  const gov = new FrameGovernor(fakeCanvas(1280, 720), false, null, null, false);
  let now = 100;
  for (let i = 0; i < 4; i++) {
    const res = feedWindow(gov, now, 16, 4, false, false);
    now = res.now;
    assertEquals(res.qualityChanged, false);
  }
  assertEquals(gov.quality, "low");

  for (let i = 0; i < 2; i++) {
    const res = feedWindow(gov, now, 16, 4, false, true);
    now = res.now;
    assertEquals(res.qualityChanged, false);
  }
  const third = feedWindow(gov, now, 16, 4, false, true);
  assertEquals(third.qualityChanged, true);
  assertEquals(gov.quality, "medium");
});

Deno.test("governor: untimed desktop GPUs upgrade cautiously and back off after slowdowns", () => {
  const gov = new FrameGovernor(fakeCanvas(1280, 720), false, null, null, false);
  let now = 100;
  for (let i = 0; i < 3; i++) {
    const res = feedWindow(gov, now, 16, 0, false, true);
    now = res.now;
    assertEquals(gov.quality, "low");
  }
  const up = feedWindow(gov, now, 16, 0, false, true);
  now = up.now;
  assertEquals(gov.quality, "medium");

  // Slow down back to low; untimed backoff should now require 8 windows instead of 4.
  for (let i = 0; i < 2; i++) {
    const res = feedWindow(gov, now, 28, 0, false, true);
    now = res.now;
  }
  assertEquals(gov.quality, "low");

  for (let i = 0; i < 4; i++) {
    const res = feedWindow(gov, now, 16, 0, false, true);
    now = res.now;
  }
  assertEquals(gov.quality, "low");
});

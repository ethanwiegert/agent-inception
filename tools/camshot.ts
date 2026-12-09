import { headless } from "./browser.ts";
import { readFatalText, withGameBrowser } from "./harness.ts";

const [out = "camshot.png", query = "", cam = "{}"] = Deno.args;

const fatal = await withGameBrowser(query, async (browser) => {
  await browser.waitForFrames(headless ? 4 : 60, headless ? 120_000 : 10_000);
  await browser.evaluate(`(() => {
    const c = __game.camera(), o = ${cam};
    c.snap({ x: c.target[0] + (o.dx ?? 0), z: c.target[2] + (o.dz ?? 0),
      distance: o.distance, pitch: o.pitch, yaw: o.yaw });
    return 1;
  })()`);
  await (headless ? browser.waitForFrames(8, 60_000) : new Promise((r) => setTimeout(r, 2000)));
  const fatalText = await readFatalText(browser);
  const perf = await browser.evaluate(`__perf.summary()`);
  const errors = await browser.evaluate(`__perf.gpuErrors.slice(0, 3)`);
  await Deno.writeFile(out, await browser.screenshot());
  console.log(JSON.stringify(
    {
      fatal: fatalText || null,
      gpuMeasured: !fatalText && !headless,
      perf,
      errors,
      screenshot: out,
    },
    null,
    2,
  ));
  return fatalText;
});

if (fatal) {
  console.error(`WebGPU unavailable; GPU time was not measured. ${fatal}`);
  Deno.exit(1);
}

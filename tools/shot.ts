import { headless } from "./browser.ts";
import { readFatalText, withGameBrowser } from "./harness.ts";

const out = Deno.args[0] ?? "shot.png";
const query = Deno.args[1] ?? "";

const fatal = await withGameBrowser(query, async (browser) => {
  await browser.waitForFrames(headless ? 8 : 120, headless ? 120_000 : 10_000);
  const adapter = await browser.evaluate<string>(
    `navigator.gpu?.requestAdapter().then(a => a ? a.info.vendor + "/" + a.info.architecture : "none")`,
  );
  const fatalText = await readFatalText(browser);
  await Deno.writeFile(out, await browser.screenshot());
  const perf = await browser.evaluate(`globalThis.__perf?.summary()`);
  const software = adapter.includes("swiftshader");
  console.log(JSON.stringify(
    {
      adapter,
      fatal: fatalText || null,
      gpuMeasured: !fatalText && !software,
      ...(software ? { note: "software adapter: timings are CPU emulation, not GPU cost" } : {}),
      perf,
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

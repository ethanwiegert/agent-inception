import { launch } from "./browser.ts";
import { readFatalText } from "./harness.ts";
import { runBuild, serve } from "./serve.ts";

const USAGE = "deno task startup [runs] [query] [--warm]";
const FIRST_FRAME_TIMEOUT_MS = 60_000;
const POLL_MS = 50;

const flags = Deno.args.filter((arg) => arg.startsWith("--"));
const [runsArg, query = ""] = Deno.args.filter((arg) => !arg.startsWith("--"));
const runs = Number(runsArg ?? 5);
if (!Number.isInteger(runs) || runs < 1) {
  console.error(USAGE);
  Deno.exit(2);
}
const warm = flags.includes("--warm");

type StartupMs = Record<string, number>;

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
};

await runBuild();
const server = serve(0);
const profile = warm ? await Deno.makeTempDir({ prefix: "agent-inception-startup-" }) : undefined;
const suffix = query ? `?${query.replace(/^\?/, "")}` : "";
const rows: StartupMs[] = [];
let software = false;
let gpuErrors = 0;
try {
  for (let run = 0; run < runs; run++) {
    const browser = await launch(`http://127.0.0.1:${server.addr.port}/${suffix}`, { profile });
    try {
      const deadline = Date.now() + FIRST_FRAME_TIMEOUT_MS;
      let startup: StartupMs | null = null;
      while (Date.now() < deadline) {
        startup = await browser.evaluate<StartupMs | null>(
          `globalThis.__perf?.summary().startupMs.firstFrameDone ? __perf.summary().startupMs : null`,
        ).catch(() => null);
        if (startup) break;
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
      if (!startup) {
        console.error(`run ${run + 1}: no first frame. ${await readFatalText(browser)}`);
        Deno.exit(1);
      }
      software ||= await browser.evaluate<boolean>(`__perf.summary().softwareGpu`);
      gpuErrors += await browser.evaluate<number>(`__perf.gpuErrors.length`);
      rows.push(startup);
      console.log(`run ${run + 1}: ${JSON.stringify(startup)}`);
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.shutdown();
  if (profile) await Deno.remove(profile, { recursive: true }).catch(() => {});
}

const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))];
const summary = Object.fromEntries(keys.map((key) => {
  const values = rows.map((row) => row[key]).filter((value) => Number.isFinite(value));
  return [key, {
    median: Math.round(median(values)),
    max: Math.round(Math.max(...values)),
  }];
}));
console.log(JSON.stringify({ runs, warm, softwareGpu: software, gpuErrors, summary }, null, 2));
if (software) console.error("warning: measured a software GPU, not hardware WebGPU");

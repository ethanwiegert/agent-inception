import { headless, launch } from "./browser.ts";
import { readFatalText } from "./harness.ts";
import { runBuild, serve } from "./serve.ts";

const USAGE = "deno task startup [runs] [query] [--warm]";
const STARTUP_TIMEOUT_MS = 60_000;
const POLL_MS = 50;

const flags = Deno.args.filter((arg) => arg.startsWith("--"));
const [runsArg, query = ""] = Deno.args.filter((arg) => !arg.startsWith("--"));
const runs = Number(runsArg ?? 5);
if (!Number.isInteger(runs) || runs < 1) {
  console.error(USAGE);
  Deno.exit(2);
}
const warm = flags.includes("--warm");

type StartupMs = Record<string, unknown>;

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
      const deadline = Date.now() + STARTUP_TIMEOUT_MS;
      let startup: StartupMs | null = null;
      if (headless) {
        while (Date.now() < deadline) {
          const ready = await browser.evaluate<boolean>(
            `Boolean(globalThis.__perf && __perf.summary().readyMs > 0)`,
          ).catch(() => false);
          if (ready) break;
          await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        }
        await browser.evaluate(`__game.capture(1280, 720)`).catch(() => {});
        startup = await browser.evaluate<StartupMs | null>(
          `(() => {
            const s = globalThis.__perf?.summary().startupMs;
            return s?.firstFrameDone ? s : null;
          })()`,
        ).catch(() => null);
      } else {
        while (Date.now() < deadline) {
          startup = await browser.evaluate<StartupMs | null>(
            `(() => {
              const s = globalThis.__perf?.summary().startupMs;
              return s && s.firstFrameDone && s.deferred && s.terrainComplete ? s : null;
            })()`,
          ).catch(() => null);
          if (startup) break;
          await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        }
      }
      if (!startup) {
        console.error(`run ${run + 1}: startup did not complete. ${await readFatalText(browser)}`);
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
const summary: Record<string, { median: number; max: number }> = {};
for (const key of keys) {
  const values = rows.map((row) => row[key]).filter(
    (value): value is number => typeof value === "number" && Number.isFinite(value),
  );
  if (!values.length) continue;
  summary[key] = {
    median: Math.round(median(values)),
    max: Math.round(Math.max(...values)),
  };
}
console.log(JSON.stringify({ runs, warm, softwareGpu: software, gpuErrors, summary }, null, 2));
if (software) console.error("warning: measured a software GPU, not hardware WebGPU");

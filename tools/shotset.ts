import { headless } from "./browser.ts";
import { readFatalText, withGameBrowser } from "./harness.ts";

interface Shot {
  name: string;
  time: number;
  clouds: number;
  weather?: "clear" | "breezy" | "cloudy" | "rain" | "storm";
  pose: { dx?: number; dz?: number; distance: number; pitch: number; yaw: number };
  poseBase?: "village";
  at: number;
  setup?: string;
}

const SHOT_WIDTH = 1024;
const SHOT_HEIGHT = 640;

const SHOTS: Shot[] = [
  {
    name: "noon-wide",
    time: 0.5,
    clouds: 0.35,
    pose: { distance: 60, pitch: 0.35, yaw: 2.1 },
    at: 5_000,
  },
  {
    name: "noon-horizon",
    time: 0.5,
    clouds: 0.35,
    pose: { distance: 45, pitch: 0.16, yaw: 0.6 },
    at: 6_000,
  },
  {
    name: "morning-close",
    time: 0.32,
    clouds: 0.35,
    pose: { distance: 18, pitch: 0.3, yaw: 4.0 },
    at: 7_000,
  },
  {
    name: "dusk-into-sun",
    time: 0.74,
    clouds: 0.4,
    pose: { distance: 45, pitch: 0.18, yaw: 2.1 },
    at: 8_000,
  },
  {
    name: "night-moon",
    time: 0.95,
    clouds: 0.1,
    pose: { distance: 55, pitch: 0.3, yaw: 2.6 },
    at: 9_000,
  },
  {
    name: "overcast",
    time: 0.5,
    clouds: 0.9,
    pose: { distance: 60, pitch: 0.35, yaw: 2.1 },
    at: 10_000,
  },
  {
    name: "shore",
    time: 0.45,
    clouds: 0.3,
    pose: { dx: -48, dz: 52, distance: 16, pitch: 0.35, yaw: 5.3 },
    at: 11_000,
  },
  {
    name: "river",
    time: 0.4,
    clouds: 0.3,
    pose: { dx: 6, dz: -34, distance: 15, pitch: 0.32, yaw: 0.4 },
    at: 12_000,
  },
  {
    name: "biome-birch",
    time: 0.48,
    clouds: 0.3,
    pose: { dx: 144, dz: -176, distance: 28, pitch: 0.32, yaw: 2.7 },
    at: 12_500,
  },
  {
    name: "biome-highland",
    time: 0.52,
    clouds: 0.35,
    pose: { dx: -40, dz: -202, distance: 32, pitch: 0.36, yaw: 0.9 },
    at: 12_700,
  },
  {
    name: "biome-cove",
    time: 0.5,
    clouds: 0.25,
    pose: { dx: -176, dz: -176, distance: 30, pitch: 0.28, yaw: 2.4 },
    at: 12_850,
  },
  {
    name: "biome-marsh",
    time: 0.44,
    clouds: 0.35,
    pose: { dx: -144, dz: 160, distance: 28, pitch: 0.32, yaw: 4.2 },
    at: 12_900,
  },
  {
    name: "rain-day",
    time: 0.52,
    clouds: 0.86,
    weather: "rain",
    pose: { distance: 38, pitch: 0.28, yaw: 2.4 },
    at: 15_500,
  },
  {
    name: "rain-night-lamps",
    time: 0.96,
    clouds: 0.86,
    weather: "rain",
    pose: { distance: 15, pitch: 0.24, yaw: 0.8 },
    poseBase: "village",
    at: 15_700,
  },
  {
    name: "post-rain-clearing",
    time: 0.58,
    clouds: 0.86,
    weather: "cloudy",
    pose: { dx: 6, dz: -34, distance: 34, pitch: 0.18, yaw: 0.4 },
    at: 15_900,
  },
  {
    name: "breezy-meadow",
    time: 0.48,
    clouds: 0.28,
    weather: "breezy",
    pose: { distance: 26, pitch: 0.25, yaw: 4.0 },
    at: 16_100,
  },
  {
    name: "village",
    time: 0.38,
    clouds: 0.35,
    pose: { distance: 16, pitch: 0.3, yaw: 0.8 },
    poseBase: "village",
    at: 16_000,
    setup: `(async () => {
      const call = (tool, args) => __game.call("set", tool, args);
      await call("join", { name: "Set" });
      let me;
      for (let i = 0; i < 60 && !me; i++) {
        me = __game.client.agents(performance.now()).find(a => a.name === "Set");
        if (!me) await new Promise(r => setTimeout(r, 200));
      }
      if (!me) return "no agent";
      const out = [];
      const run = async (tool, args) => {
        const r = await call(tool, args);
        const t = r.isError ? " " + tool + "!:" + r.content?.[0]?.text : "";
        out.push(t);
        return r;
      };
      const look = await call("look", { radius: 6 });
      const text = look.content?.[0]?.text ?? "";
      out.push(look.isError ? " look!:" + text : " spots:" + text.slice(-400));
      const want = /tree|oak|birch|pine|rock|clay|sand/;
      const spots = [...text.matchAll(/(?:a|an) ([a-z ]+?) at x=(\\d+) z=(\\d+)/g)]
        .map(m => ({ kind: m[1], x: +m[2], z: +m[3] }))
        .filter(s => want.test(s.kind)).slice(0, 4);
      for (const s of spots) {
        await run("walk_to", { x: s.x + 1, z: s.z });
        await run("interact", { x: s.x, z: s.z });
      }
      const here = __game.client.agents(performance.now()).find(a => a.name === "Set");
      if (!here) return "lost agent";
      globalThis.__villageAt = [Math.floor(here.x) + 3, Math.floor(here.z) + 2];
      const hx = Math.floor(here.x), hz = Math.floor(here.z);
      await run("break_block", { x: hx - 4, z: hz - 4, width: 2, depth: 2, layers: 4 });
      await run("craft", { item: "planks", times: 6 });
      await run("craft", { item: "cobble", times: 6 });
      for (const block of ["dirt", "sand", "stone", "cobble", "log", "planks"]) {
        const r = await run("place_block",
          { x: hx + 2, z: hz + 2, width: 4, depth: 1, layers: 1, block });
        if (r.isError) continue;
        if (out.filter((s) => !s).length > 6) break;
      }
      await run("plant", { x: hx + 2, z: hz + 4, seed: "oak sapling" });
      globalThis.__fireAt = [hx + 2, hz + 4];
      return "built" + out.join("|");
    })()`,
  },
  {
    name: "night-lamps",
    time: 0.97,
    clouds: 0.1,
    pose: { distance: 14, pitch: 0.25, yaw: 0.8 },
    poseBase: "village",
    at: 17_000,
    setup: `(async () => {
      const call = (tool, args) => __game.call("set", tool, args);
      const me = __game.client.agents(performance.now()).find(a => a.name === "Set");
      if (!me) return "no agent";
      const x = Math.floor(me.x), z = Math.floor(me.z);
      const at = globalThis.__fireAt ?? [x + 3, z + 2];
      const r = await call("ignite", { x: at[0], z: at[1] });
      return r.isError ? "no fire: " + r.content?.[0]?.text : "lit";
    })()`,
  },
];

const outDir = Deno.args[0] ?? "shotset";
const query = Deno.args[1] ?? "seed=7&speed=1";
const only = Deno.args[2]?.startsWith("only=") ? Deno.args[2].slice(5).split(",") : null;

await Deno.mkdir(outDir, { recursive: true });
await withGameBrowser(query, async (browser) => {
  await browser.waitForFrames(headless ? 8 : 60, headless ? 120_000 : 10_000);
  const fatal = await readFatalText(browser);
  if (fatal) throw new Error(fatal);
  const results: Record<string, unknown> = {};
  for (const shot of SHOTS) {
    if (only && !only.includes(shot.name)) continue;
    console.log(`shotset: ${shot.name}`);
    if (shot.setup) {
      const r = await browser.evaluate(shot.setup).catch((e) => `setup failed: ${e}`);
      console.log(`  setup: ${r}`);
      await browser.evaluate(`new Promise(r => setTimeout(r, 1500))`);
    }
    const data = await browser.evaluate<string>(`(async () => {
      __game.client.send({ type: "weather", clouds: ${shot.clouds}, preset: ${
      JSON.stringify(shot.weather ?? null)
    } });
      __game.client.send({ type: "setTime", timeOfDay: ${shot.time} });
      await new Promise(r => setTimeout(r, 600));
      const c = __game.camera();
      if (!globalThis.__shotAnchor) globalThis.__shotAnchor = [c.target[0], c.target[2]];
      const base = ${
      shot.poseBase === "village"
        ? "(globalThis.__villageAt ?? globalThis.__shotAnchor)"
        : "globalThis.__shotAnchor"
    };
      const p = ${JSON.stringify(shot.pose)};
      const png = await __game.capture(${SHOT_WIDTH}, ${SHOT_HEIGHT},
        { x: base[0] + (p.dx ?? 0), z: base[1] + (p.dz ?? 0),
          distance: p.distance, pitch: p.pitch, yaw: p.yaw }, ${shot.at});
      return png + "|" + Math.round(base[0]) + "," + Math.round(base[1]);
    })()`);
    const perf = await browser.evaluate(`__perf.summary()`);
    const errors = await browser.evaluate(`__perf.gpuErrors.slice(0, 5)`);
    const at = data.indexOf("|");
    const base = data.slice(at + 1);
    const png = data.slice(data.indexOf(",") + 1, at);
    await Deno.writeFile(
      `${outDir}/${shot.name}.png`,
      Uint8Array.from(atob(png), (c) => c.charCodeAt(0)),
    );
    results[shot.name] = { perf, errors, base };
  }
  await Deno.writeTextFile(
    `${outDir}/report.json`,
    JSON.stringify({ fatal: fatal || null, headless, results }, null, 2),
  );
  console.log(JSON.stringify({ outDir, shots: Object.keys(results), fatal: fatal || null }));
  const bad = Object.entries(results).filter(([, r]) => (r as { errors: string[] }).errors?.length);
  if (bad.length) console.error(`GPU errors in: ${bad.map(([n]) => n).join(", ")}`);
});

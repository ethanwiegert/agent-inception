import { deepStrictEqual as assertEquals, ok as assert } from "node:assert/strict";
import { type CallResult, Sim } from "./sim.ts";
import { callTool } from "./tools.ts";

let nextCall = 9000;

function run(
  sim: Sim,
  session: string,
  tool: string,
  args: Record<string, unknown> = {},
): CallResult {
  const callId = nextCall++;
  callTool(sim, session, tool, args, callId);
  for (let i = 0; i < 1000; i++) {
    const r = sim.results.find((r) => r.callId === callId);
    if (r) return r;
    sim.step();
  }
  throw new Error(`${tool} never finished`);
}

Deno.test("weather: deterministic full state with rain, wind and mist", () => {
  const a = new Sim(7);
  const b = new Sim(7);
  for (let i = 0; i < 100; i++) {
    a.step();
    b.step();
  }
  assertEquals(a.weather(), b.weather());
  const w = a.weather();
  for (const v of [w.clouds, w.rain, w.wetness, w.windSpeed, w.mist]) {
    assert(v >= 0 && v <= 2.5, `${v} in range`);
  }
});

Deno.test("weather: look reports weather words", () => {
  const sim = new Sim(7);
  run(sim, "s", "join", { name: "Fern" });
  const text = run(sim, "s", "look").text;
  assert(text.includes("Weather: "), text);
});

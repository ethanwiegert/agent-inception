import { deepStrictEqual as assertEquals, ok as assert, throws } from "node:assert/strict";
import { migrateSave, SAVE_VERSION, SaveError, worldName } from "./save.ts";
import { Sim, TICKS_PER_DAY } from "./sim.ts";
import { callTool, HOLD_TICKS } from "./tools.ts";
import { Objects } from "./objects.ts";
import type { DesignContent } from "./catalog.ts";

/** A save as version 2 wrote it: no name. */
function v2(sim: Sim) {
  const { name: _n, ...rest } = sim.save(0);
  return { ...rest, version: 2 } as Record<string, unknown>;
}

Deno.test("saves: a version 2 save gains its world's name and loads the same world", () => {
  const sim = new Sim(7, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  callTool(sim, "s1", "join", { name: "Fern" }, 1);
  for (let i = 0; i < 40; i++) sim.step();
  const old = v2(sim);
  const migrated = migrateSave(structuredClone(old));
  assertEquals(migrated.version, SAVE_VERSION);
  assertEquals(migrated.name, worldName(7));
  const loaded = Sim.load(migrated);
  assertEquals(loaded.name, worldName(7));
  assertEquals(loaded.save(0), { ...sim.save(0), moments: [] });
});

Deno.test("saves: a v4 256² world migrates to v5 with its exact terrain and state", () => {
  const opt = { sizeX: 256, sizeZ: 256, genVersion: 1 };
  const sim = new Sim(7, opt);
  callTool(sim, "s1", "join", { name: "Fern" }, 1);
  sim.setBlock(128, sim.world.heightAt(128, 128) + 1, 128, 4);
  sim.crops.set(128 * sim.world.sizeX + 128, { design: 1, planted: 3, grow: 40 });
  const bench = sim.catalog.byName("stone bench")!;
  const bx = 130, bz = 128, by = sim.world.heightAt(bx, bz) + 1;
  const pose = Objects.buildPose(bench.content as DesignContent, bx, by, bz, 0);
  sim.objects.add({
    id: 1,
    design: bench.id,
    x: bx,
    y: by,
    z: bz,
    turn: 0,
    by: "Fern",
    pos: pose.pos,
    rot: pose.rot,
    vel: [0, 0, 0],
    spin: [0, 0, 0],
    asleep: true,
  });
  const old = { ...sim.save(0), version: 4 } as Record<string, unknown>;
  delete old.sizeX, delete old.sizeY, delete old.sizeZ, delete old.genVersion;
  const migrated = migrateSave(structuredClone(old));
  assertEquals([migrated.sizeX, migrated.sizeY, migrated.sizeZ, migrated.genVersion], [
    256,
    64,
    256,
    1,
  ]);
  const loaded = Sim.load(migrated);
  assertEquals(loaded.save(0), { ...sim.save(0), moments: [] });
});

Deno.test("saves: a new 512² genVersion-2 world round-trips exactly", () => {
  const sim = new Sim(8);
  assertEquals([sim.world.sizeX, sim.world.sizeY, sim.world.sizeZ, sim.genVersion], [
    512,
    64,
    512,
    2,
  ]);
  const loaded = Sim.load(migrateSave(structuredClone(sim.save(0))));
  assertEquals(loaded.save(0), sim.save(0));
});

Deno.test("saves: the current version passes through untouched, and names survive a reload", () => {
  const sim = new Sim(3, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  sim.name = "Ethan's Isle";
  const save = sim.save(5);
  assertEquals(migrateSave(structuredClone(save)), save);
  assertEquals(Sim.load(migrateSave(save)).name, "Ethan's Isle");
});

Deno.test("saves: regenerated wild plants follow nature ids remapped in older catalogs", () => {
  const sim = new Sim(11, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  const [key, prop] = [...sim.props.map][0];
  const original = sim.catalog.get(prop.design)!;
  const data = sim.save(0);
  // Simulate a Catalog saved before this plant Design existed: the migration appends it after
  // later villager-authored entries instead of at its pristine nature id.
  data.catalog!.entries = data.catalog!.entries.filter((e) => e.id !== prop.design);
  const loaded = Sim.load(data);
  const x = key % loaded.world.sizeX, z = Math.floor(key / loaded.world.sizeX);
  const migrated = loaded.props.at(x, z)!;
  assert(migrated.design !== prop.design, "missing nature is appended at a new id");
  assertEquals(loaded.catalog.get(migrated.design)?.name, original.name);
});

Deno.test("saves: imported worlds with unbounded dimensions are refused", () => {
  const save = new Sim(1, { sizeX: 256, sizeZ: 256, genVersion: 1 }).save(0);
  save.sizeX = 100000;
  throws(() => migrateSave(save), SaveError);
});

Deno.test("saves: a newer save is refused, never guessed at", () => {
  const save = {
    ...new Sim(1, { sizeX: 256, sizeZ: 256, genVersion: 1 }).save(0),
    version: SAVE_VERSION + 1,
  };
  const e = (() => {
    try {
      migrateSave(save);
    } catch (e) {
      return e;
    }
  })() as SaveError;
  assert(e instanceof SaveError && e.kind === "newer");
  assert(/newer/.test(e.message));
});

Deno.test("saves: broken files fail with a reason before loading", () => {
  const good = new Sim(2, { sizeX: 256, sizeZ: 256, genVersion: 1 }).save(0);
  const cases: [unknown, RegExp][] = [
    [null, /isn't a saved world/],
    [[1, 2], /isn't a saved world/],
    [{ seed: 1 }, /version/],
    [{ ...good, version: 1 }, /before saves/],
    [{ ...good, seed: "7" }, /seed/],
    [{ ...good, tick: -5 }, /tick/],
    [{ ...good, edits: [1, 2, 3] }, /blocks/],
    [{ ...good, crops: [["a"]] }, /crops/],
    [{ ...good, agents: [{ id: 1, name: "X", x: NaN, y: 0, z: 0 }] }, /place/],
    [{ ...good, agents: [{ id: 1, name: "X", x: 1, y: 0, z: 0, inventory: {} }] }, /journal/],
  ];
  for (const [raw, why] of cases) {
    throws(() => migrateSave(raw), (e: Error) => e instanceof SaveError && why.test(e.message));
  }
});

Deno.test("saves: the same seed always gives the same name, and names vary", () => {
  assertEquals(worldName(7), worldName(7));
  const names = new Set(Array.from({ length: 50 }, (_, i) => worldName(i)));
  assert(names.size > 20);
  assert([...names].every((n) => /^[A-Z][a-z]+ [A-Z][a-z]+$/.test(n)));
});

// ---------------------------------------------------------------- held while active

function results(sim: Sim) {
  return sim.results.splice(0);
}

Deno.test("join: another session can't take a villager its agent is playing", () => {
  const sim = new Sim(7, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  callTool(sim, "wren", "join", { name: "Wren" }, 1);
  callTool(sim, "rook", "join", { name: "WREN" }, 2);
  const [, refused] = results(sim);
  assert(refused.isError);
  assert(/another agent is playing them/.test(refused.text), refused.text);
  assertEquals(sim.agents.length, 1);
  assertEquals(sim.sessions.get("rook"), undefined);
  // The holder rejoining is fine.
  callTool(sim, "wren", "join", { name: "Wren" }, 3);
  assert(!results(sim)[0].isError);
});

Deno.test("join: a villager is free again a game day after its agent's last call", () => {
  const sim = new Sim(7, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  callTool(sim, "old", "join", { name: "Fern" }, 1);
  results(sim);
  sim.tick += HOLD_TICKS - 20;
  callTool(sim, "new", "join", { name: "Fern" }, 2);
  assert(
    /free in 3 game minutes \(about 1 real minute at normal speed\)\./.test(results(sim)[0].text),
  );
  sim.tick += 20;
  callTool(sim, "new", "join", { name: "Fern" }, 3);
  const [back] = results(sim);
  assert(!back.isError && /Welcome back, Fern/.test(back.text), back.text);
  // The old session let go: it must join again, and Fern is now held by the new one.
  assertEquals(sim.sessions.get("old"), undefined);
  callTool(sim, "old", "look", {}, 4);
  assert(/join/.test(results(sim)[0].text));
  callTool(sim, "old", "join", { name: "Fern" }, 5);
  assert(results(sim)[0].isError);
  assertEquals(HOLD_TICKS, TICKS_PER_DAY);
});

Deno.test("join: a running job holds a villager however long it has been", () => {
  const sim = new Sim(7, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  callTool(sim, "a", "join", { name: "Moss" }, 1);
  const moss = sim.sessions.get("a")!;
  callTool(sim, "a", "walk_to", { x: Math.floor(moss.x) + 6, z: Math.floor(moss.z) }, 2);
  results(sim);
  assert(moss.queue.length);
  sim.tick += HOLD_TICKS * 2;
  callTool(sim, "b", "join", { name: "Moss" }, 3);
  const [r] = results(sim);
  assert(r.isError && /busy right now/.test(r.text), r.text);
});

Deno.test("join: switching to a new name lets go of the old villager at once", () => {
  const sim = new Sim(7, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  callTool(sim, "a", "join", { name: "Ash" }, 1);
  callTool(sim, "a", "join", { name: "Birch" }, 2);
  callTool(sim, "b", "join", { name: "Ash" }, 3);
  const r = results(sim);
  assert(!r[2].isError, r[2].text);
  assertEquals(sim.sessions.get("b")?.name, "Ash");
  assertEquals(sim.sessions.get("a")?.name, "Birch");
});

Deno.test("join: holds survive a save and reload", () => {
  const sim = new Sim(7, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  callTool(sim, "a", "join", { name: "Ash" }, 1);
  const loaded = Sim.load(migrateSave(structuredClone(sim.save(0))));
  callTool(loaded, "b", "join", { name: "Ash" }, 2);
  assert(loaded.results.splice(0)[0].isError);
});

Deno.test("join: freeing every villager lets a restarted agent back in, and tells the others why", () => {
  const sim = new Sim(7, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  callTool(sim, "before-restart", "join", { name: "Bramble" }, 1);
  callTool(sim, "other", "join", { name: "Juniper" }, 2);
  callTool(sim, "after-restart", "join", { name: "Bramble" }, 3);
  const refused = results(sim)[2];
  assert(refused.isError && /ask the human watching to free/.test(refused.text), refused.text);
  sim.forgetSessions();
  callTool(sim, "after-restart", "join", { name: "Bramble" }, 4);
  assert(!results(sim)[0].isError);
  callTool(sim, "other", "look", {}, 5);
  const told = results(sim)[0];
  assert(told.isError && /Every villager was freed/.test(told.text), told.text);
  callTool(sim, "other", "join", { name: "Juniper" }, 6);
  callTool(sim, "other", "look", {}, 7);
  assert(results(sim).every((r) => !r.isError));
});

Deno.test("join: the rejoin key takes a held villager straight back after a connection reset", () => {
  const sim = new Sim(7, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  callTool(sim, "first-session", "join", { name: "Muse" }, 1);
  const [welcome] = results(sim);
  const key = welcome.text.match(/Rejoin key: ([0-9A-Z]{5}-[0-9A-Z]{5})\./)?.[1];
  assert(key, welcome.text);
  const muse = sim.sessions.get("first-session")!;
  // A hosted agent's new session without the key is refused, as before.
  callTool(sim, "second-session", "join", { name: "Muse" }, 2);
  assert(/rejoin key/.test(results(sim)[0].text));
  // A wrong key is refused and says so.
  callTool(sim, "second-session", "join", { name: "Muse", key: "AAAAA-AAAAA" }, 3);
  const [wrong] = results(sim);
  assert(wrong.isError && /isn't Muse's latest/.test(wrong.text), wrong.text);
  // The right key, typed any which way, steps straight back in, and the old session lets go.
  callTool(sim, "second-session", "join", { name: "muse", key: key.toLowerCase() }, 4);
  const [back] = results(sim);
  assert(!back.isError && /Welcome back, Muse/.test(back.text), back.text);
  assertEquals(sim.sessions.get("second-session"), muse);
  assertEquals(sim.sessions.get("first-session"), undefined);
  assertEquals(sim.agents.length, 1);
  // Each join rotates the key: the old one is spent.
  callTool(sim, "third-session", "join", { name: "Muse", key }, 5);
  assert(results(sim)[0].isError);
  // Keys never go into a save (or an exported world file).
  assert(!JSON.stringify(sim.save(0)).includes(muse.key!));
});

Deno.test("join: a session that still has its context gets the short welcome", () => {
  const sim = new Sim(7, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  callTool(sim, "a", "join", { name: "Fern" }, 1);
  const first = results(sim)[0].text;
  assert(first.includes("Start with look.") && first.length > 2000, `${first.length}`);
  callTool(sim, "a", "join", { name: "Fern" }, 2);
  const back = results(sim)[0].text;
  assert(back.startsWith("Welcome back, Fern."), back);
  assert(back.length < 900, `${back.length}: ${back}`);
  assert(back.includes("Rejoin key:"), back);
  assert(back.includes("Needs:") || back.includes("Sandbox"), back);
  callTool(sim, "a", "journal_write", { text: "plant by the cliff" }, 3);
  results(sim);
  callTool(sim, "a", "join", { name: "Fern" }, 4);
  assert(results(sim)[0].text.includes("journal_read"));
  callTool(sim, "a", "join", { name: "Birch" }, 5);
  const birch = results(sim)[0].text;
  assert(birch.length > 2000 && birch.startsWith("Welcome, Birch."), birch.slice(0, 120));
  // A new session that shows the villager's rejoin key still has its context: short text.
  callTool(sim, "b", "join", { name: "Fern", key: sim.agents[0].key }, 6);
  const withKey = results(sim)[0].text;
  assert(withKey.startsWith("Welcome back, Fern.") && withKey.length < 900, withKey);
  // A new session without the key has never read the introduction: the long text.
  sim.forgetSessions();
  callTool(sim, "c", "join", { name: "Fern" }, 7);
  const fresh = results(sim)[0].text;
  assert(fresh.startsWith("Welcome back, Fern."), fresh.slice(0, 60));
  assert(fresh.length > 2000, `${fresh.length}`);
  assert(fresh.includes("journal_read"), fresh);
});

Deno.test("join: rejoin keys are deterministic and differ by session", () => {
  const keyOf = (session: string) => {
    const sim = new Sim(7, { sizeX: 256, sizeZ: 256, genVersion: 1 });
    callTool(sim, session, "join", { name: "Dots" }, 1);
    return results(sim)[0].text.match(/Rejoin key: (\S+)\./)![1];
  };
  assertEquals(keyOf("abc"), keyOf("abc"));
  assert(keyOf("abc") !== keyOf("abd"));
});

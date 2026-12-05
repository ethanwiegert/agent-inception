import { ok as assert } from "node:assert/strict";
import type { WorldObject } from "./objects.ts";
import { yawQuat } from "./physics.ts";
import { type CallResult, Sim } from "./sim.ts";
import { callTool } from "./tools.ts";
import { Block } from "./world.ts";

let nextCall = 1;
function run(sim: Sim, session: string, tool: string, args: Record<string, unknown> = {}) {
  const callId = nextCall++;
  callTool(sim, session, tool, args, callId);
  for (let i = 0; i < 30_000; i++) {
    const r = sim.results.find((r) => r.callId === callId);
    if (r) return r;
    sim.step();
  }
  throw new Error(`${tool} never finished`);
}
const ok = (r: CallResult) => {
  assert(!r.isError, r.text);
  return r.text;
};
const err = (r: CallResult, includes: string) => {
  assert(r.isError, `expected an error: ${r.text}`);
  assert(r.text.includes(includes), r.text);
};

function spawn(sim: Sim, design: number, pos: [number, number, number]): WorldObject {
  const o: WorldObject = {
    id: sim.objects.nextId(),
    design,
    x: Math.floor(pos[0]),
    y: Math.floor(pos[1]),
    z: Math.floor(pos[2]),
    turn: 0,
    by: "test",
    pos: [...pos],
    rot: [...yawQuat(0)],
    vel: [0, 0, 0],
    spin: [0, 0, 0],
    asleep: false,
  };
  sim.objects.add(o);
  return o;
}

function flatSite(sim: Sim) {
  const a = sim.agents[0];
  const w = sim.world;
  for (let r = 3; r < 70; r++) {
    const x = Math.floor(a.x), z = Math.floor(a.z) + r;
    const h = w.heightAt(x, z);
    if (h <= 0) continue;
    let clear = true;
    for (let dz = 0; dz < 8 && clear; dz++) {
      for (let dx = 0; dx < 8 && clear; dx++) {
        clear = w.heightAt(x + dx, z + dz) === h && w.get(x + dx, h, z + dz) === Block.Grass &&
          w.waterTop[(z + dz) * w.sizeX + x + dx] < 0 && !sim.props.at(x + dx, z + dz);
      }
    }
    if (clear) return { x, z, h, g: h + 1 };
  }
  throw new Error("no flat site");
}

Deno.test("vehicles: board, steer, walk_to delegates, and dismount safely", () => {
  const sim = new Sim(1337, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  ok(run(sim, "a", "join", { name: "Fern" }));
  const agent = sim.agents[0];
  const site = flatSite(sim);
  const wagon = sim.catalog.byName("village wagon")!;
  const o = spawn(sim, wagon.id, [site.x + 2, site.g + 0.05, site.z + 2]);
  // A wagon is heavy; settle it before boarding.
  for (let i = 0; i < 40; i++) sim.step();
  const text = ok(run(sim, "a", "ride", { x: site.x + 2, z: site.z + 2 }));
  assert(text.includes("climb"), text);
  assert(agent.riding === o.id, "riding id");
  const x0 = sim.physics.center(o)[0];
  const targetX = Math.floor(agent.x) + 4, targetZ = Math.floor(agent.z);
  const steered = ok(run(sim, "a", "walk_to", { x: targetX, z: targetZ }));
  assert(steered.includes("wagon"), steered);
  assert(sim.physics.center(o)[0] > x0 + 0.2, `moved from ${x0}`);
  const off = ok(run(sim, "a", "dismount"));
  assert(off.includes("step off"), off);
  assert(!agent.riding, "off");
});

Deno.test("vehicles: ordinary work automatically steps off instead of deadlocking", () => {
  const sim = new Sim(1337, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  ok(run(sim, "a", "join", { name: "Fern" }));
  const agent = sim.agents[0];
  const site = flatSite(sim);
  const wagon = sim.catalog.byName("village wagon")!;
  spawn(sim, wagon.id, [site.x + 2, site.g + 0.05, site.z + 2]);
  for (let i = 0; i < 40; i++) sim.step();
  ok(run(sim, "a", "ride", { x: site.x + 2, z: site.z + 2 }));
  // A tall wall diagonally beside the wagon is first in the spiral search but is not a safe step.
  const wallX = site.x + 2, wallZ = site.z + 2;
  for (let y = site.g; y < site.g + 5; y++) sim.setBlock(wallX, y, wallZ, 3);
  const text = ok(run(sim, "a", "till", { x: site.x + 6, z: site.z + 2 }));
  assert(text.includes("farmland") || text.includes("Tilled"), text);
  assert(!agent.riding, "work stepped off the wagon");
  assert(agent.y < site.g + 2, `stepped onto ground, not the wall top: y=${agent.y}`);
});

Deno.test("vehicles: adversary occupancy and non-seat rejection", () => {
  const sim = new Sim(1337, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  ok(run(sim, "a", "join", { name: "Fern" }));
  ok(run(sim, "b", "join", { name: "Birch" }));
  const site = flatSite(sim);
  const boat = sim.catalog.byName("rowboat")!;
  spawn(sim, boat.id, [site.x + 2, site.g + 0.05, site.z + 2]);
  ok(run(sim, "a", "ride", { x: site.x + 2, z: site.z + 2 }));
  err(run(sim, "b", "ride", { x: site.x + 2, z: site.z + 2 }), "already rides");
  err(run(sim, "b", "ride", { x: site.x + 7, z: site.z + 7 }), "no rideable vehicle");
});

Deno.test("vehicles: light cargo stays with a wagon bed while steering", () => {
  const sim = new Sim(1337, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  ok(run(sim, "a", "join", { name: "Fern" }));
  const site = flatSite(sim);
  const wagon = sim.catalog.byName("village wagon")!;
  const crate = sim.catalog.add(
    {
      kind: "design",
      name: "test cargo crate",
      description: "test",
      content: {
        parts: [{ part: "box", material: "planks", at: [0.5, 0.5, 0.5], size: [0.7, 0.7, 0.7] }],
      },
    },
    "test",
    0,
  ).id;
  const vehicle = spawn(sim, wagon.id, [site.x + 2, site.g + 0.05, site.z + 2]);
  const cargo = spawn(sim, crate, [site.x + 2.65, site.g + 0.72, site.z + 3.25]);
  for (let i = 0; i < 50; i++) sim.step();
  ok(run(sim, "a", "ride", { x: site.x + 2, z: site.z + 2 }));
  const beforeV = sim.physics.center(vehicle), beforeC = sim.physics.center(cargo);
  ok(run(sim, "a", "steer", { x: site.x + 18, z: site.z + 3 }));
  const afterV = sim.physics.center(vehicle), afterC = sim.physics.center(cargo);
  const vehicleMove = Math.hypot(afterV[0] - beforeV[0], afterV[2] - beforeV[2]);
  const cargoMove = Math.hypot(afterC[0] - beforeC[0], afterC[2] - beforeC[2]);
  assert(vehicleMove > 0.4, `wagon moved ${vehicleMove}`);
  assert(cargoMove > vehicleMove * 0.45, `cargo followed ${cargoMove} of ${vehicleMove}`);
});

Deno.test("vehicles: steering routes around a land barrier instead of pushing into it", () => {
  const sim = new Sim(1337, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  ok(run(sim, "a", "join", { name: "Fern" }));
  const site = flatSite(sim);
  const wagon = sim.catalog.byName("village wagon")!;
  const vehicle = spawn(sim, wagon.id, [site.x + 2, site.g + 0.05, site.z + 2]);
  for (let i = 0; i < 40; i++) sim.step();
  // A wall across the direct route, with a gap south of it.
  for (let z = site.z; z <= site.z + 3; z++) {
    for (let y = site.g; y < site.g + 4; y++) sim.setBlock(site.x + 4, y, z, 3);
  }
  ok(run(sim, "a", "ride", { x: site.x + 2, z: site.z + 2 }));
  ok(run(sim, "a", "steer", { x: site.x + 7, z: site.z + 3 }));
  const c = sim.physics.center(vehicle);
  assert(
    Math.hypot(c[0] - (site.x + 7.5), c[2] - (site.z + 3.5)) < 2.2,
    `reached around the wall at ${c[0]},${c[2]}`,
  );
});

Deno.test("vehicles: blocked steering reports the blockage instead of waiting out", () => {
  const sim = new Sim(1337, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  ok(run(sim, "a", "join", { name: "Fern" }));
  const site = flatSite(sim);
  const wagon = sim.catalog.byName("village wagon")!;
  const vehicle = spawn(sim, wagon.id, [site.x + 2, site.g + 0.05, site.z + 2]);
  for (let i = 0; i < 40; i++) sim.step();
  ok(run(sim, "a", "ride", { x: site.x + 2, z: site.z + 2 }));
  const callId = 991;
  callTool(sim, "a", "steer", { x: site.x + 12, z: site.z + 2 }, callId);
  for (let i = 0; i < 8; i++) sim.step();
  const c = sim.physics.center(vehicle);
  const wallX = Math.floor(c[0]) + 2;
  for (let z = site.z; z <= site.z + 4; z++) {
    for (let y = site.g; y < site.g + 4; y++) sim.setBlock(wallX, y, z, 3);
  }
  let result;
  for (let i = 0; i < 700 && !result; i++) {
    sim.step();
    result = sim.results.find((r) => r.callId === callId);
  }
  assert(result, "steer finished");
  assert(result.text.includes("blocked"), result.text);
});

Deno.test("vehicles: a shore-built rowboat can launch into connected water", () => {
  const sim = new Sim(1337, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  ok(run(sim, "a", "join", { name: "Fern" }));
  const site = flatSite(sim);
  // Replace a strip of shore ground with water several blocks deep.
  for (let x = site.x + 6; x <= site.x + 10; x++) {
    for (let z = site.z + 1; z <= site.z + 4; z++) {
      for (let y = site.h - 2; y <= site.h; y++) sim.setBlock(x, y, z, Block.Water);
    }
  }
  const boatDesign = sim.catalog.byName("rowboat")!;
  const boat = spawn(sim, boatDesign.id, [site.x + 5, site.g + 0.05, site.z + 2]);
  for (let i = 0; i < 40; i++) sim.step();
  ok(run(sim, "a", "ride", { x: site.x + 5, z: site.z + 2 }));
  const text = ok(run(sim, "a", "steer", { x: site.x + 9, z: site.z + 2 }));
  const c = sim.physics.center(boat);
  assert(!text.includes("can't reach"), text);
  assert(c[0] > site.x + 6.2, `launched into water at ${c[0]},${c[2]}`);
});

Deno.test("vehicles: steering fits beneath a high roof", () => {
  const sim = new Sim(1337, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  ok(run(sim, "a", "join", { name: "Fern" }));
  const site = flatSite(sim);
  const wagon = sim.catalog.byName("village wagon")!;
  const vehicle = spawn(sim, wagon.id, [site.x + 2, site.g + 0.05, site.z + 2]);
  for (let i = 0; i < 40; i++) sim.step();
  for (let x = site.x + 3; x <= site.x + 6; x++) {
    for (let z = site.z + 1; z <= site.z + 3; z++) sim.setBlock(x, site.g + 3, z, 3);
  }
  ok(run(sim, "a", "ride", { x: site.x + 2, z: site.z + 2 }));
  const text = ok(run(sim, "a", "steer", { x: site.x + 7, z: site.z + 2 }));
  assert(!text.includes("can't reach"), text);
  assert(
    sim.physics.center(vehicle)[0] > site.x + 5,
    `passed beneath roof at ${sim.physics.center(vehicle)}`,
  );
});

Deno.test("vehicles: a wagon on a raised deck routes across the level deck", () => {
  const sim = new Sim(1337, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  ok(run(sim, "a", "join", { name: "Fern" }));
  const site = flatSite(sim);
  for (let x = site.x + 2; x <= site.x + 7; x++) {
    for (let z = site.z + 1; z <= site.z + 3; z++) sim.setBlock(x, site.g + 1, z, 3);
  }
  const wagon = sim.catalog.byName("village wagon")!;
  spawn(sim, wagon.id, [site.x + 2, site.g + 2.05, site.z + 2]);
  for (let i = 0; i < 30; i++) sim.step();
  ok(run(sim, "a", "ride", { x: site.x + 2, z: site.z + 2 }));
  const text = ok(run(sim, "a", "steer", { x: site.x + 7, z: site.z + 2 }));
  assert(!text.includes("can't reach"), text);
});

Deno.test("vehicles: dismantled cargo is forgotten by vehicle cargo coupling", () => {
  const sim = new Sim(1337, { sizeX: 256, sizeZ: 256, genVersion: 1 });
  ok(run(sim, "a", "join", { name: "Fern" }));
  const site = flatSite(sim);
  const wagon = sim.catalog.byName("village wagon")!;
  const crate = sim.catalog.add(
    {
      kind: "design",
      name: "test removable cargo crate",
      description: "test",
      content: {
        parts: [{ part: "box", material: "planks", at: [0.5, 0.5, 0.5], size: [0.7, 0.7, 0.7] }],
      },
    },
    "test",
    0,
  ).id;
  const vehicle = spawn(sim, wagon.id, [site.x + 2, site.g + 0.05, site.z + 2]);
  const cargo = spawn(sim, crate, [site.x + 2.65, site.g + 0.72, site.z + 3.25]);
  for (let i = 0; i < 20; i++) sim.step();
  sim.objects.remove(cargo);
  for (let i = 0; i < 2; i++) sim.step();
  const links = (sim as unknown as {
    cargoLinks: WeakMap<WorldObject, Set<WorldObject>>;
  }).cargoLinks.get(vehicle);
  assert(!links?.size, `dismantled cargo was forgotten: ${links?.size ?? 0}`);
});

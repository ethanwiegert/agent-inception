import type { CatalogLookup, DesignContent, Vec3 } from "./catalog_types.ts";
import type { Objects, WorldObject } from "./objects.ts";
import type { Physics } from "./physics.ts";
import { quatMatrix } from "./physics_math.ts";
import type { Agent, Sim } from "./sim.ts";
import { Anim } from "./sim_types.ts";

const CARGO_GRIP = 0.72;
const DISMOUNT_RADIUS = 3;

export function hasSeatPart(catalog: CatalogLookup, designId: number): boolean {
  const entry = catalog.get(designId);
  if (entry?.kind !== "design") return false;
  return (entry.content as DesignContent).parts.some((part) => part.part === "seat");
}

export function findDismountSpot(
  sim: Sim,
  agent: Agent,
  vehicle: WorldObject,
  requireReachableStep: boolean,
): [number, number, number] | null {
  const center = sim.physics.center(vehicle);
  const world = sim.world;
  const cx = Math.floor(center[0]);
  const cz = Math.floor(center[2]);

  if (!requireReachableStep) {
    for (let radius = 1; radius <= DISMOUNT_RADIUS; radius++) {
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== radius) continue;
          const x = cx + dx;
          const z = cz + dz;
          const h = world.heightAt(x, z);
          if (h < 0 || world.propSolid[z * world.sizeX + x]) continue;
          if (world.waterDepth(x, z, h) <= 1) return [x + 0.5, h + 1, z + 0.5];
        }
      }
    }
    return null;
  }

  const floorHere = world.floorBelow(cx, cz, Math.floor(agent.y + 0.5));
  const fromLevel = world.waterDepth(cx, cz, floorHere) > 1
    ? world.waterTop[cz * world.sizeX + cx]
    : floorHere;

  let spot: [number, number, number] | null = null;
  let bestScore = Infinity;
  for (let dz = -DISMOUNT_RADIUS; dz <= DISMOUNT_RADIUS; dz++) {
    for (let dx = -DISMOUNT_RADIUS; dx <= DISMOUNT_RADIUS; dx++) {
      if (!dx && !dz) continue;
      const x = cx + dx;
      const z = cz + dz;
      const h = world.heightAt(x, z);
      if (h < 0 || world.propSolid[z * world.sizeX + x]) continue;
      const depth = world.waterDepth(x, z, h);
      if (depth > 1) continue;
      const toLevel = h;
      const climb = toLevel - fromLevel;
      const drop = fromLevel - toLevel;
      if (climb > 1 || drop > 2) continue;
      const score = Math.abs(toLevel - fromLevel) + Math.hypot(dx, dz) * 0.01;
      if (score < bestScore) {
        bestScore = score;
        spot = [x + 0.5, h + 1, z + 0.5];
      }
    }
  }
  return spot;
}

export function dismountAgent(
  sim: Sim,
  agent: Agent,
  vehicle: WorldObject,
  spot: [number, number, number],
): string {
  const center = sim.physics.center(vehicle);
  const name = sim.catalog.get(vehicle.design)?.name ?? "vehicle";
  delete agent.riding;
  agent.x = spot[0];
  agent.y = spot[1];
  agent.z = spot[2];
  agent.anim = Anim.Idle;
  sim.fire(
    "dismounted",
    agent,
    Math.floor(center[0]),
    Math.floor(center[1]),
    Math.floor(center[2]),
    name,
  );
  return name;
}

export class VehicleCoupling {
  private readonly cargoPose = new WeakMap<WorldObject, [number, number, number]>();
  readonly cargoLinks = new WeakMap<WorldObject, Set<WorldObject>>();
  private readonly seatCache = new Map<number, boolean>();
  private seatCacheVersion = -1;
  private readonly rotScratch = new Float64Array(9);
  private readonly vehicleCenterScratch: Vec3 = [0, 0, 0];
  private readonly cargoCenterScratch: Vec3 = [0, 0, 0];

  private hasSeat(catalog: CatalogLookup, designId: number): boolean {
    if (this.seatCacheVersion !== catalog.version) {
      this.seatCache.clear();
      this.seatCacheVersion = catalog.version;
    }
    let seated = this.seatCache.get(designId);
    if (seated === undefined) {
      seated = hasSeatPart(catalog, designId);
      this.seatCache.set(designId, seated);
    }
    return seated;
  }

  updateRiders(agents: readonly Agent[], objects: Objects, catalog: CatalogLookup) {
    const R = this.rotScratch;
    for (let i = 0; i < agents.length; i++) {
      const agent = agents[i];
      if (!agent.riding) continue;
      const vehicle = objects.get(agent.riding);
      if (!vehicle) {
        delete agent.riding;
        if (agent.anim === Anim.Ride || agent.anim === Anim.Row) agent.anim = Anim.Idle;
        continue;
      }
      const design = catalog.get(vehicle.design)?.content as DesignContent | undefined;
      const seat = design?.parts?.find((part) => part.part === "seat");
      quatMatrix(vehicle.rot, R);
      const at = seat?.at ?? [0.5, 0.5, 0.5];
      agent.x = vehicle.pos[0] + R[0] * at[0] + R[1] * at[1] + R[2] * at[2];
      agent.y = vehicle.pos[1] + R[3] * at[0] + R[4] * at[1] + R[5] * at[2] + 0.18;
      agent.z = vehicle.pos[2] + R[6] * at[0] + R[7] * at[1] + R[8] * at[2];
      agent.yaw = Math.atan2(R[2], R[8]);
    }
  }

  updateCargo(objects: Objects, physics: Physics, catalog: CatalogLookup) {
    const list = objects.list;
    const R = this.rotScratch;
    const vc = this.vehicleCenterScratch;
    const cc = this.cargoCenterScratch;

    for (let vi = 0; vi < list.length; vi++) {
      const vehicle = list[vi];
      if (vehicle.held || !this.hasSeat(catalog, vehicle.design)) continue;
      const hull = physics.shape(vehicle.design);
      if (!hull || hull.fixed) continue;

      const remembered = this.cargoLinks.get(vehicle);
      if (remembered) {
        for (const cargo of remembered) {
          if (!objects.get(cargo.id)) remembered.delete(cargo);
        }
      }

      physics.centerInto(vehicle, vc);
      let lastPose = this.cargoPose.get(vehicle);
      const moveX = lastPose ? vehicle.pos[0] - lastPose[0] : 0;
      const moveY = lastPose ? vehicle.pos[1] - lastPose[1] : 0;
      const moveZ = lastPose ? vehicle.pos[2] - lastPose[2] : 0;
      if (!lastPose) {
        lastPose = [vehicle.pos[0], vehicle.pos[1], vehicle.pos[2]];
        this.cargoPose.set(vehicle, lastPose);
      } else {
        lastPose[0] = vehicle.pos[0];
        lastPose[1] = vehicle.pos[1];
        lastPose[2] = vehicle.pos[2];
      }

      quatMatrix(vehicle.rot, R);
      const vehicleMoving = Math.abs(vehicle.vel[0]) + Math.abs(vehicle.vel[2]) > 0.05;
      const stepSmall = Math.abs(moveX) + Math.abs(moveY) + Math.abs(moveZ) < 1;

      for (let ci = 0; ci < list.length; ci++) {
        const cargo = list[ci];
        if (cargo === vehicle || cargo.held) continue;
        const load = physics.shape(cargo.design);
        if (!load || load.fixed || load.mass > hull.mass * 0.75) continue;

        physics.centerInto(cargo, cc);
        const rx = cc[0] - vc[0];
        const ry = cc[1] - vc[1];
        const rz = cc[2] - vc[2];
        const lx = R[0] * rx + R[3] * ry + R[6] * rz;
        const ly = R[1] * rx + R[4] * ry + R[7] * rz;
        const lz = R[2] * rx + R[5] * ry + R[8] * rz;
        const insetX = hull.box[0] + Math.min(0.35, load.box[0] * 0.4);
        const insetZ = hull.box[2] + Math.min(0.35, load.box[2] * 0.4);
        let links = this.cargoLinks.get(vehicle);
        const linked = links?.has(cargo) ?? false;
        const deckY = ly >= 0.05 && ly <= Math.min(hull.box[1] + load.box[1] + 0.7, 1.45);
        const inBed = Math.abs(lx) <= insetX && Math.abs(lz) <= insetZ;

        if (!linked && (!inBed || !deckY)) continue;
        if (!linked) {
          if (!links) {
            links = new Set();
            this.cargoLinks.set(vehicle, links);
          }
          links.add(cargo);
        } else if (!deckY || Math.abs(lx) > insetX + 0.75 || Math.abs(lz) > insetZ + 0.75) {
          links!.delete(cargo);
          continue;
        }

        if (stepSmall) {
          cargo.pos[0] += moveX;
          cargo.pos[1] += moveY;
          cargo.pos[2] += moveZ;
        }
        cargo.vel[0] += (vehicle.vel[0] - cargo.vel[0]) * CARGO_GRIP;
        cargo.vel[2] += (vehicle.vel[2] - cargo.vel[2]) * CARGO_GRIP;
        cargo.vel[1] += (vehicle.vel[1] - cargo.vel[1]) * CARGO_GRIP * 0.35;

        const holdX = insetX * 0.68;
        const holdZ = insetZ * 0.68;
        if (Math.abs(lx) > holdX) {
          const pull = (Math.abs(lx) - holdX) * Math.sign(lx) * 0.22;
          cargo.pos[0] -= R[0] * pull;
          cargo.pos[1] -= R[3] * pull;
          cargo.pos[2] -= R[6] * pull;
        }
        if (Math.abs(lz) > holdZ) {
          const pull = (Math.abs(lz) - holdZ) * Math.sign(lz) * 0.22;
          cargo.pos[0] -= R[2] * pull;
          cargo.pos[1] -= R[5] * pull;
          cargo.pos[2] -= R[8] * pull;
        }
        if (vehicleMoving && cargo.asleep) {
          cargo.asleep = false;
          physics.wake(cargo);
        }
      }
    }
  }
}

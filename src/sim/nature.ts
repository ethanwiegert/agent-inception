import type { CatalogWriter } from "./catalog_types.ts";
import { addBaseEntries } from "./nature_base.ts";
import { NatureBuilder } from "./nature_builders.ts";
import { addFaunaAndCoreRuleEntries } from "./nature_fauna.ts";
import { addStructureAndFloraEntries } from "./nature_flora.ts";
import { addMechanismAndVillageEntries } from "./nature_mechanisms.ts";
import { addSanctuaryEntries } from "./nature_sanctuary.ts";

const FOOD_NUTRITION: Record<string, number> = {
  wheat: 0.1,
  turnip: 0.2,
  berries: 0.1,
  egg: 0.15,
  milk: 0.15,
  minnow: 0.1,
  trout: 0.2,
  perch: 0.2,
  mackerel: 0.25,
  cod: 0.3,
  bread: 0.35,
};

const UNLOCK_LEVELS: Record<string, string> = {
  hinge: "hamlet",
  axle: "hamlet",
  slider: "hamlet",
  lamp: "hamlet",
  flame: "hamlet",
  brick: "hamlet",
  tiles: "hamlet",
  motor: "village",
  lever: "village",
  plate: "village",
  "lantern glass": "village",
};

const builder = new NatureBuilder();
addBaseEntries(builder);
addStructureAndFloraEntries(builder);
addFaunaAndCoreRuleEntries(builder);
addMechanismAndVillageEntries(builder);
addSanctuaryEntries(builder);

for (const entry of builder.entries) {
  const content = entry.content as Record<string, unknown>;
  if (entry.kind === "material" && FOOD_NUTRITION[entry.name]) {
    content.food = FOOD_NUTRITION[entry.name];
  }
  if (UNLOCK_LEVELS[entry.name]) content.unlock = UNLOCK_LEVELS[entry.name];
}

export function seedNature(catalog: CatalogWriter) {
  for (const entry of builder.entries) catalog.add(entry, "nature", 0);
}

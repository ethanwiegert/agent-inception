import type { NatureBuilder } from "./nature_builders.ts";

export function addBaseEntries(b: NatureBuilder) {
  b.material("grass", "block", "#5c8c38", "grass", 1.3, 1, false, "Meadow ground.");
  b.material("dirt", "block", "#7b5638", "dirt", 1.3, 1, false, "Soil; piles into mounds.");
  b.material("stone", "block", "#8d887e", "stone", 2.6, 6, false, "Bedrock under the soil.");
  b.material("farmland", "block", "#422717", "farmland", 1.2, 1, false, "Tilled soil for seeds.");
  b.material("water", "liquid", "#2a7490", "plain", 1, 0, false, "Rivers, lakes and the sea.");
  b.material("sand", "block", "#cbb686", "sand", 1.6, 1, false, "Beaches and riverbeds.");
  b.material("gravel", "block", "#807568", "cobble", 1.8, 2, false, "Loose stones under water.");
  b.material(
    "clay",
    "block",
    "#8f806c",
    "dirt",
    1.8,
    2,
    false,
    "Riverbank clay; craft into bricks.",
  );
  b.material("log", "block", "#6b492d", "log", 0.7, 3, true, "Tree trunks; craft into planks.");
  b.material(
    "planks",
    "block",
    "#b68952",
    "planks",
    0.6,
    2,
    true,
    "Sawn wood for floors and walls.",
  );
  b.material(
    "cobble",
    "block",
    "#7e796e",
    "cobble",
    2.4,
    5,
    false,
    "Rough stone for walls and paths.",
  );
  b.material("brick", "block", "#a4523a", "bricks", 1.9, 5, false, "Fired clay bricks.");
  b.material("thatch", "block", "#cfa95c", "thatch", 0.2, 1, true, "Bundled straw for roofs.");
  b.material("tiles", "block", "#9e4d37", "tiles", 2, 4, false, "Fired roof tiles.");
  b.material(
    "fieldstone",
    "block",
    "#858176",
    "stone",
    2.7,
    6,
    false,
    "Weathered warm stone of boulders.",
  );

  b.material(
    "wheat",
    "item",
    "#e8c86e",
    "thatch",
    0.3,
    0.5,
    true,
    "Ripe grain; animals follow it.",
  );
  b.material("wheat seeds", "item", "#c8a46a", "plain", 0.7, 1, true, "Plant them on farmland.");
  b.material("oak sapling", "item", "#5a863a", "leaves", 0.6, 0.5, true, "A young oak to plant.");
  b.material(
    "birch sapling",
    "item",
    "#d88aa4",
    "leaves",
    0.6,
    0.5,
    true,
    "A young blossom birch to plant.",
  );
  b.material("pine sapling", "item", "#305d4b", "leaves", 0.6, 0.5, true, "A young pine to plant.");
  b.material("wool", "item", "#ece6dc", "fleece", 0.2, 0.5, true, "Soft fleece from sheep.");
  b.material("milk", "item", "#f4f1ea", "plain", 1.03, 0, false, "Fresh from a cow.");
  b.material("egg", "item", "#e8d8bd", "plain", 1.05, 1, false, "Laid by a chicken.");
  b.material("minnow", "item", "#616851", "plain", 1.05, 1, false, "A tiny river fish.");
  b.material("trout", "item", "#616547", "plain", 1.05, 1, false, "A speckled river fish.");
  b.material("perch", "item", "#7b883b", "plain", 1.05, 1, false, "A striped river fish.");
  b.material("mackerel", "item", "#34616c", "plain", 1.05, 1, false, "A quick sea fish.");
  b.material("cod", "item", "#7b6f5a", "plain", 1.05, 1, false, "A big sea fish.");

  b.material("bark", "item", "#6a472d", "log", 0.7, 3, true, "Warm brown bark of oaks and pines.");
  b.material("birch bark", "item", "#dfd5c4", "log", 0.7, 3, true, "Warm cream papery bark.");
  b.material("dark bark", "item", "#544842", "plain", 0.7, 3, true, "The dark bands on birches.");
  b.material("leaves", "item", "#5a863a", "leaves", 0.3, 0.2, true, "Lush botanical oak leaves.");
  b.material(
    "birch leaves",
    "item",
    "#d88aa4",
    "leaves",
    0.3,
    0.2,
    true,
    "Soft rose-blossom birch leaves.",
  );
  b.material(
    "pine needles",
    "item",
    "#305d4b",
    "leaves",
    0.3,
    0.3,
    true,
    "Deep spruce-teal needles.",
  );
  b.material("stem", "item", "#6e9942", "plain", 0.5, 0.3, true, "Green stalks of small plants.");
  b.material("red petals", "item", "#e2524c", "plain", 0.3, 0.1, true, "Poppy red.");
  b.material("yellow petals", "item", "#f5d752", "plain", 0.3, 0.1, true, "Buttercup yellow.");
  b.material("white petals", "item", "#f6f2e8", "plain", 0.3, 0.1, true, "Daisy white.");
  b.material("purple petals", "item", "#ae7ad8", "plain", 0.3, 0.1, true, "Violet purple.");
  b.material("pink petals", "item", "#f4b2c4", "plain", 0.3, 0.1, true, "Blossom pink.");
  b.material("reed", "item", "#9aa65c", "plain", 0.4, 0.5, true, "Tall waterside grass.");
  b.material("cattail", "item", "#785336", "fleece", 0.4, 0.3, true, "Brown seed heads on reeds.");
  b.material("lily leaf", "item", "#4e8b46", "plain", 0.5, 0.1, true, "Round leaves that float.");

  b.material("poppy", "item", "#e04741", "plain", 0.3, 0.1, true, "A picked poppy; plant it.");
  b.material(
    "buttercup",
    "item",
    "#f3d941",
    "plain",
    0.3,
    0.1,
    true,
    "A picked buttercup; plant it.",
  );
  b.material("daisy", "item", "#f3f1e9", "plain", 0.3, 0.1, true, "A picked daisy; plant it.");
  b.material("violet", "item", "#a86cd9", "plain", 0.3, 0.1, true, "A picked violet; plant it.");
  b.material("lily flower", "item", "#f3baca", "plain", 0.3, 0.1, true, "A water lily's bloom.");
  b.material("berries", "item", "#7a2d4a", "plain", 1, 0.2, false, "Dark berries off a bush.");

  b.material("linen", "item", "#e8e2d4", "plain", 1.5, 0.5, true, "Woven cloth for shirts.");
  b.material("skin", "item", "#e0b79a", "plain", 1.1, 0.5, false, "A villager's skin.");
  b.material("denim", "item", "#414c65", "plain", 1.5, 0.5, true, "Sturdy blue cloth.");
  b.material("leather", "item", "#5a412b", "plain", 0.9, 2, true, "Tanned hide for boots.");
  b.material("straw", "item", "#d9bd75", "thatch", 0.2, 0.5, true, "Woven straw for hats.");
  b.material("red cloth", "item", "#9e4134", "plain", 1.5, 0.5, true, "A bright red band.");
  b.material("ink", "item", "#262630", "plain", 1, 0.5, false, "Near black, for eyes.");
  b.material("cowhide", "item", "#e0dcd6", "plain", 1.1, 1, false, "A cow's white coat.");
  b.material(
    "dark hide",
    "item",
    "#413c38",
    "plain",
    1.1,
    1,
    false,
    "Dark faces, patches, hooves.",
  );
  b.material("snout", "item", "#ca9e9a", "plain", 1.1, 0.5, false, "A pink muzzle.");
  b.material("horn", "item", "#d2cab7", "plain", 1.3, 4, false, "Pale curved horn.");
  b.material("amber", "item", "#bab17b", "plain", 1, 0.5, false, "Golden sheep eyes.");
  b.material("feathers", "item", "#edeae4", "plain", 0.1, 0.2, true, "White plumage.");
  b.material("comb", "item", "#ca3b34", "plain", 1.1, 0.3, false, "A chicken's red comb.");
  b.material(
    "rope",
    "item",
    "#9b7a4c",
    "plain",
    0.55,
    0.3,
    true,
    "Twisted grass rope for tethers.",
  );
  b.material("cork", "item", "#c99d62", "plain", 0.24, 0.4, true, "Light cork that floats high.");
  b.material("beak", "item", "#e0ac41", "plain", 1.2, 2, false, "Orange beaks and feet.");
  b.material("duck feathers", "item", "#947b61", "plain", 0.1, 0.2, true, "Mottled brown.");
  b.material("green feathers", "item", "#347b51", "plain", 0.1, 0.2, true, "A drake's green head.");

  b.add("part", "box", "A rectangular block of any size.", { shape: "box" });
  b.add("part", "sphere", "A ball, stretched by its size.", { shape: "sphere" });
  b.add("part", "cylinder", "A round post, stretched by its size.", { shape: "cylinder" });
  b.add("part", "cone", "A point on a round base, stretched by its size.", { shape: "cone" });
  b.add("part", "hinge", "A pin two pieces swing about, between limits: doors, gates, lids.", {
    shape: "cylinder",
    joint: "hinge",
  });
  b.add("part", "axle", "A pin a piece spins freely on: wheels, rollers, weathervanes.", {
    shape: "cylinder",
    joint: "axle",
  });
  b.add("part", "slider", "A rail a piece slides along, between limits: drawers, sliding doors.", {
    shape: "box",
    joint: "slider",
  });
  b.add("part", "motor", "An axle that turns itself while it's switched on: sails, mills, carts.", {
    shape: "cylinder",
    joint: "motor",
  });
  b.add("part", "spring", "A coiled elastic joint: slides along its axis and pulls back to rest.", {
    shape: "cylinder",
    joint: "spring",
    unlock: "hamlet",
  });
  b.add("part", "sail", "A broad cloth face that catches the wind: boats, mills and vanes.", {
    shape: "box",
    unlock: "hamlet",
  });
  b.add(
    "part",
    "tether",
    "A rope length for mooring and hanging things, drawn with a gentle sag.",
    {
      shape: "cylinder",
      unlock: "hamlet",
    },
  );
  b.add("part", "seat", "Furniture: a place one villager can sit to ride a vehicle.", {
    shape: "box",
  });
}

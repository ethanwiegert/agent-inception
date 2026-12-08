import { lean, limb, type NatureBuilder, part, quadrupedLegs } from "./nature_builders.ts";

export function addFaunaAndCoreRuleEntries(b: NatureBuilder) {
  b.add("design", "farmer", "The villager look: straw hat, linen shirt, denim and boots.", {
    parts: [
      limb("denim", 0.38, 0.39, 0.5, [0.2, 0.66, 0.22], "left leg"),
      limb("leather", 0.38, 0.06, 0.52, [0.21, 0.13, 0.27], "left leg"),
      limb("leather", 0.38, 0.02, 0.56, [0.22, 0.05, 0.32], "left leg"),
      limb("denim", 0.62, 0.39, 0.5, [0.2, 0.66, 0.22], "right leg"),
      limb("leather", 0.62, 0.06, 0.52, [0.21, 0.13, 0.27], "right leg"),
      limb("leather", 0.62, 0.02, 0.56, [0.22, 0.05, 0.32], "right leg"),
      limb("linen", 0.5, 1.02, 0.5, [0.5, 0.6, 0.3], "body"),
      limb("leather", 0.5, 0.74, 0.5, [0.52, 0.09, 0.32], "body"),
      limb("leather", 0.5, 1.06, 0.66, [0.09, 0.18, 0.03], "body"),
      limb("linen", 0.17, 1.02, 0.5, [0.16, 0.54, 0.16], "left arm"),
      part("sphere", "skin", [0.17, 0.68, 0.5], [0.16, 0.16, 0.16], 0, 0, "left arm"),
      limb("linen", 0.83, 1.02, 0.5, [0.16, 0.54, 0.16], "right arm"),
      part("sphere", "skin", [0.83, 0.68, 0.5], [0.16, 0.16, 0.16], 0, 0, "right arm"),
      part("sphere", "skin", [0.5, 1.54, 0.5], [0.42, 0.42, 0.42], 0, 0, "head"),
      part("sphere", "skin", [0.5, 1.5, 0.71], [0.1, 0.09, 0.08], 0, 0, "head"),
      part("sphere", "skin", [0.29, 1.54, 0.5], [0.07, 0.09, 0.07], 0, 0, "head"),
      part("sphere", "skin", [0.71, 1.54, 0.5], [0.07, 0.09, 0.07], 0, 0, "head"),
      part("box", "leather", [0.5, 1.62, 0.29], [0.34, 0.22, 0.16], 0, 0, "head"),
      part("cylinder", "straw", [0.5, 1.76, 0.5], [0.8, 0.04, 0.8], 0, 0, "head"),
      part("cylinder", "straw", [0.5, 1.88, 0.5], [0.46, 0.22, 0.46], 0, 0, "head"),
      part("cylinder", "red cloth", [0.5, 1.82, 0.5], [0.49, 0.06, 0.49], 0, 0, "head"),
      limb("ink", 0.4, 1.57, 0.712, [0.07, 0.09, 0.02], "eyes"),
      limb("ink", 0.6, 1.57, 0.712, [0.07, 0.09, 0.02], "eyes"),
    ],
    joints: {
      "left leg": [0.38, 0.72, 0.5],
      "right leg": [0.62, 0.72, 0.5],
      body: [0.5, 0.72, 0.5],
      "left arm": [0.17, 1.28, 0.5],
      "right arm": [0.83, 1.28, 0.5],
      head: [0.5, 1.32, 0.5],
      eyes: [0.5, 1.57, 0.71],
    },
  });

  const sheepLegs = quadrupedLegs("dark hide", 0.14, 0.2, 0.24, 0.22, 0.11);
  b.add("design", "sheep", "A plush woolly sheep. Shear it for wool; it follows wheat.", {
    parts: [
      part("sphere", "dark hide", [0.5, 0.44, 0.5], [0.52, 0.44, 0.54], 0, 0, "body"),
      part("sphere", "wool", [0.5, 0.48, 0.5], [0.7, 0.58, 0.72], 0, 0, "product"),
      part("sphere", "wool", [0.5, 0.54, 0.72], [0.56, 0.48, 0.5], 0, 0, "product"),
      part("sphere", "wool", [0.5, 0.52, 0.28], [0.58, 0.5, 0.52], 0, 0, "product"),
      part("sphere", "wool", [0.5, 0.66, 0.5], [0.54, 0.36, 0.56], 0, 0, "product"),
      part("sphere", "wool", [0.24, 0.5, 0.52], [0.36, 0.38, 0.46], 0, 0, "product"),
      part("sphere", "wool", [0.76, 0.5, 0.52], [0.36, 0.38, 0.46], 0, 0, "product"),
      part("sphere", "wool", [0.5, 0.48, 0.1], [0.28, 0.26, 0.26], 0, 0, "tail"),
      part("sphere", "dark hide", [0.5, 0.49, 0.92], [0.3, 0.28, 0.28], 0, 0, "head"),
      part("sphere", "wool", [0.5, 0.63, 0.87], [0.32, 0.18, 0.28], 0, 0, "head"),
      part("sphere", "dark hide", [0.32, 0.53, 0.88], [0.12, 0.08, 0.14], 25, 25, "head"),
      part("sphere", "dark hide", [0.68, 0.53, 0.88], [0.12, 0.08, 0.14], -25, 25, "head"),
      part("sphere", "ink", [0.41, 0.5, 1.05], [0.045, 0.032, 0.03], 0, 0, "head"),
      part("sphere", "ink", [0.59, 0.5, 1.05], [0.045, 0.032, 0.03], 0, 0, "head"),
      part("sphere", "snout", [0.5, 0.44, 1.06], [0.08, 0.05, 0.04], 0, 0, "head"),
      ...sheepLegs.parts,
    ],
    joints: {
      product: [0.5, 0.48, 0.5],
      head: [0.5, 0.5, 0.82],
      tail: [0.5, 0.48, 0.22],
      ...sheepLegs.joints,
    },
  });

  const cowLegs = quadrupedLegs("cowhide", 0.22, 0.34, 0.36, 0.34, 0.17);
  b.add("design", "cow", "A chunky mossy-horned spotted cow. Milk it; it follows wheat.", {
    parts: [
      part("box", "cowhide", [0.5, 0.68, 0.5], [0.72, 0.62, 0.98], 0, 0, "body"),
      part("sphere", "bark", [0.82, 0.72, 0.66], [0.14, 0.36, 0.38], 0, 0, "body"),
      part("sphere", "bark", [0.18, 0.68, 0.32], [0.14, 0.42, 0.44], 0, 0, "body"),
      part("sphere", "bark", [0.5, 0.98, 0.44], [0.52, 0.12, 0.44], 0, 0, "body"),
      part("sphere", "stem", [0.56, 1.01, 0.72], [0.22, 0.08, 0.2], 0, 0, "body"),
      part("sphere", "snout", [0.5, 0.38, 0.28], [0.22, 0.16, 0.22], 0, 0, "body"),
      part(
        "cylinder",
        "bark",
        lean([0.5, 0.76, -0.02], 0.38, 0, -148),
        [0.06, 0.38, 0.06],
        0,
        -148,
        "tail",
      ),
      part("sphere", "leather", [0.5, 0.44, -0.2], [0.1, 0.12, 0.1], 0, 0, "tail"),
      part("box", "bark", [0.5, 0.78, 1.08], [0.54, 0.5, 0.48], 0, 0, "head"),
      part("box", "cowhide", [0.5, 0.88, 1.1], [0.34, 0.3, 0.46], 0, 0, "head"),
      part("box", "snout", [0.5, 0.66, 1.32], [0.46, 0.24, 0.22], 0, 0, "head"),
      part(
        "cone",
        "horn",
        lean([0.74, 1.0, 1.05], 0.24, 80, 42),
        [0.12, 0.24, 0.12],
        80,
        42,
        "head",
      ),
      part(
        "cone",
        "horn",
        lean([0.26, 1.0, 1.05], 0.24, -80, 42),
        [0.12, 0.24, 0.12],
        -80,
        42,
        "head",
      ),
      part("sphere", "stem", [0.82, 1.1, 1.06], [0.11, 0.09, 0.11], 0, 0, "head"),
      part("sphere", "stem", [0.18, 1.1, 1.06], [0.11, 0.09, 0.11], 0, 0, "head"),
      part("sphere", "bark", [0.82, 0.84, 1.04], [0.16, 0.09, 0.14], -25, 18, "head"),
      part("sphere", "bark", [0.18, 0.84, 1.04], [0.16, 0.09, 0.14], 25, 18, "head"),
      part("sphere", "ink", [0.64, 0.82, 1.33], [0.06, 0.075, 0.04], 0, 0, "head"),
      part("sphere", "ink", [0.36, 0.82, 1.33], [0.06, 0.075, 0.04], 0, 0, "head"),
      part("sphere", "ink", [0.42, 0.67, 1.44], [0.035, 0.04, 0.03], 0, 0, "head"),
      part("sphere", "ink", [0.58, 0.67, 1.44], [0.035, 0.04, 0.03], 0, 0, "head"),
      ...cowLegs.parts,
      ...[-0.22, 0.22].flatMap((x) =>
        [0.34, -0.34].map((z) => {
          const role = `${z > 0 ? "front" : "back"} ${x < 0 ? "left" : "right"} leg`;
          return part(
            "cylinder",
            "dark hide",
            [0.5 + x, 0.045, 0.5 + z],
            [0.18, 0.09, 0.18],
            0,
            0,
            role,
          );
        })
      ),
    ],
    joints: { head: [0.5, 0.78, 0.94], tail: [0.5, 0.76, 0.02], ...cowLegs.joints },
  });

  b.add("design", "chicken", "A plump miniature chicken. Collect its eggs; it follows wheat.", {
    parts: [
      part("sphere", "feathers", [0.5, 0.26, 0.5], [0.44, 0.4, 0.48], 0, 0, "body"),
      part("sphere", "feathers", [0.3, 0.26, 0.48], [0.12, 0.22, 0.26], 0, 12, "body"),
      part("sphere", "feathers", [0.7, 0.26, 0.48], [0.12, 0.22, 0.26], 0, -12, "body"),
      part("sphere", "feathers", [0.5, 0.34, 0.26], [0.18, 0.18, 0.16], 0, -25, "body"),
      part("sphere", "feathers", [0.5, 0.41, 0.58], [0.32, 0.3, 0.3], 0, 0, "head"),
      part("sphere", "comb", [0.5, 0.57, 0.61], [0.08, 0.1, 0.09], 0, 0, "head"),
      part("sphere", "comb", [0.5, 0.56, 0.54], [0.075, 0.09, 0.08], 0, 0, "head"),
      part("sphere", "comb", [0.5, 0.53, 0.47], [0.065, 0.075, 0.075], 0, 0, "head"),
      part("cone", "beak", [0.5, 0.39, 0.75], [0.09, 0.1, 0.09], 0, 90, "head"),
      part("sphere", "ink", [0.39, 0.43, 0.71], [0.04, 0.045, 0.035], 0, 0, "head"),
      part("sphere", "ink", [0.61, 0.43, 0.71], [0.04, 0.045, 0.035], 0, 0, "head"),
      part("cylinder", "beak", [0.43, 0.055, 0.5], [0.035, 0.11, 0.035], 0, 0, "left leg"),
      part("cylinder", "beak", [0.57, 0.055, 0.5], [0.035, 0.11, 0.035], 0, 0, "right leg"),
      part("box", "beak", [0.43, 0.015, 0.54], [0.07, 0.025, 0.11], 0, 0, "left leg"),
      part("box", "beak", [0.57, 0.015, 0.54], [0.07, 0.025, 0.11], 0, 0, "right leg"),
    ],
    joints: {
      head: [0.5, 0.36, 0.56],
      "left leg": [0.43, 0.11, 0.5],
      "right leg": [0.57, 0.11, 0.5],
    },
  });

  b.add("design", "duck", "A duck paddling on calm water.", {
    parts: [
      part("sphere", "duck feathers", [0.5, 0.04, 0.5], [0.28, 0.22, 0.46], 0, 0, "body"),
      part("sphere", "duck feathers", [0.38, 0.06, 0.5], [0.07, 0.14, 0.3], 0, 0, "body"),
      part("sphere", "duck feathers", [0.62, 0.06, 0.5], [0.07, 0.14, 0.3], 0, 0, "body"),
      part("box", "duck feathers", [0.5, 0.11, 0.29], [0.1, 0.04, 0.1], 0, -28.6, "body"),
      part("box", "feathers", [0.5, 0.16, 0.26], [0.08, 0.03, 0.08], 0, -35, "body"),
      part("cylinder", "feathers", [0.5, 0.13, 0.66], [0.085, 0.1, 0.085], 0, 0, "head"),
      part("sphere", "green feathers", [0.5, 0.22, 0.68], [0.14, 0.14, 0.16], 0, 0, "head"),
      part("cylinder", "green feathers", [0.5, 0.16, 0.67], [0.1, 0.04, 0.1], 0, 0, "head"),
      part("box", "beak", [0.5, 0.2, 0.77], [0.06, 0.025, 0.08], 0, 0, "head"),
      part("box", "ink", [0.44, 0.24, 0.71], [0.015, 0.02, 0.02], 0, 0, "head"),
      part("box", "ink", [0.56, 0.24, 0.71], [0.015, 0.02, 0.02], 0, 0, "head"),
    ],
    joints: { head: [0.5, 0.16, 0.66] },
  });

  b.rel("planks", "made_from", "log", 4);
  b.rel("cobble", "made_from", "stone");
  b.rel("brick", "made_from", "clay");
  b.rel("tiles", "made_from", "clay");
  b.rel("grass", "drops", "dirt");
  b.rel("farmland", "drops", "dirt");
  b.rel("wheat seeds", "grows_into", "wheat crop", 1, 18);
  b.rel("wheat crop", "drops", "wheat");
  b.rel("wheat crop", "drops", "wheat seeds", 2);
  for (const tree of ["oak", "birch", "pine"]) {
    b.rel(`${tree} sapling`, "grows_into", tree, 1, 48);
    b.rel(tree, "drops", "log", 3);
    b.rel(tree, "drops", `${tree} sapling`);
  }
  b.rel("rock", "drops", "stone", 2);
  for (
    const [plant, item] of [
      ["poppies", "poppy"],
      ["buttercups", "buttercup"],
      ["daisies", "daisy"],
      ["violets", "violet"],
    ]
  ) {
    b.rel(plant, "drops", item, 2);
    b.rel(item, "grows_into", plant, 1, 6);
  }
  b.rel("reeds", "drops", "reed", 2);
  b.rel("reeds", "drops", "cattail");
  b.rel("reed", "grows_into", "reeds", 1, 6);
  b.rel("lily pads", "drops", "lily leaf", 2);
  b.rel("lily leaf", "grows_into", "lily pads", 1, 6);
  b.rel("water lily", "drops", "lily leaf");
  b.rel("water lily", "drops", "lily flower");
  b.rel("lily flower", "grows_into", "water lily", 1, 12);
  b.rel("bush", "drops", "berries", 3);
  b.rel("berries", "grows_into", "bush", 1, 24);

  b.material("frog skin", "item", "#4f9a45", "plain", 0.7, 0.2, true, "Smooth green frog skin.");
  b.material("bee gold", "item", "#d9a629", "plain", 0.65, 0.2, true, "Warm bee yellow.");
  b.material("bee stripes", "item", "#29251e", "plain", 0.7, 0.1, true, "Dark bee stripes.");
  b.material(
    "songbird feathers",
    "item",
    "#4d78a8",
    "plain",
    0.75,
    0.2,
    true,
    "Blue songbird feathers.",
  );

  b.add("design", "songbird", "A bright little songbird that flits between meadow perches.", {
    mark: "b",
    parts: [
      part("sphere", "songbird feathers", [0.5, 0.22, 0.5], [0.22, 0.2, 0.3], 0, 0, "body"),
      part("sphere", "songbird feathers", [0.5, 0.34, 0.72], [0.16, 0.16, 0.16], 0, 0, "head"),
      part("cone", "beak", [0.5, 0.33, 0.88], [0.08, 0.08, 0.16], 90, 0, "head"),
      part("box", "songbird feathers", [0.28, 0.22, 0.47], [0.08, 0.08, 0.28], 0, 18, "body"),
      part("box", "songbird feathers", [0.72, 0.22, 0.47], [0.08, 0.08, 0.28], 0, -18, "body"),
      part("box", "songbird feathers", [0.5, 0.23, 0.2], [0.12, 0.04, 0.24], -12, 0, "tail"),
      part("cylinder", "bark", [0.43, 0.07, 0.5], [0.025, 0.14, 0.025], 0, 0, "left leg"),
      part("cylinder", "bark", [0.57, 0.07, 0.5], [0.025, 0.14, 0.025], 0, 0, "right leg"),
    ],
    joints: { head: [0.5, 0.28, 0.62], tail: [0.5, 0.24, 0.34] },
  });

  b.add("design", "frog", "A glossy green frog crouched at the water's edge.", {
    mark: "f",
    parts: [
      part("sphere", "frog skin", [0.5, 0.13, 0.5], [0.34, 0.2, 0.38], 0, 0, "body"),
      part("sphere", "frog skin", [0.39, 0.27, 0.68], [0.1, 0.1, 0.1], 0, 0, "eyes"),
      part("sphere", "frog skin", [0.61, 0.27, 0.68], [0.1, 0.1, 0.1], 0, 0, "eyes"),
      part("sphere", "amber", [0.39, 0.29, 0.72], [0.045, 0.045, 0.045], 0, 0, "eyes"),
      part("sphere", "amber", [0.61, 0.29, 0.72], [0.045, 0.045, 0.045], 0, 0, "eyes"),
      part("box", "frog skin", [0.26, 0.06, 0.36], [0.22, 0.08, 0.14], 0, 20, "left leg"),
      part("box", "frog skin", [0.74, 0.06, 0.36], [0.22, 0.08, 0.14], 0, -20, "right leg"),
    ],
  });

  b.add("design", "bee", "A round pollinating bee humming over flowers and crops.", {
    mark: "*",
    parts: [
      part("sphere", "bee gold", [0.5, 0.32, 0.5], [0.2, 0.18, 0.28], 0, 0, "body"),
      part("box", "bee stripes", [0.5, 0.32, 0.44], [0.22, 0.19, 0.04], 0, 0, "body"),
      part("box", "bee stripes", [0.5, 0.32, 0.58], [0.21, 0.18, 0.04], 0, 0, "body"),
      part("sphere", "bee stripes", [0.5, 0.34, 0.72], [0.13, 0.13, 0.13], 0, 0, "head"),
      part("box", "duck feathers", [0.31, 0.43, 0.5], [0.2, 0.025, 0.16], 0, 18, "body"),
      part("box", "duck feathers", [0.69, 0.43, 0.5], [0.2, 0.025, 0.16], 0, -18, "body"),
    ],
    joints: { head: [0.5, 0.33, 0.64] },
  });

  b.rel("berries", "is_food_for", "chicken");
  b.rel("sheep", "drops", "wool");
  b.rel("cow", "drops", "milk");
  b.rel("chicken", "drops", "egg");
  for (const animal of ["sheep", "cow", "chicken"]) b.rel("wheat", "is_food_for", animal);

  b.add("rule", "lucky harvest", "Now and then a wheat harvest gives back an extra seed.", {
    when: { event: "harvested", what: "wheat" },
    if: { chance: 0.1 },
    do: [{ give: { item: "wheat seeds", count: 1 } }],
  });
  b.add("rule", "dawn chorus", "Birds greet the morning when the sky is clear.", {
    when: { daily: 6 },
    if: { clouds_below: 0.5 },
    do: [{ say: "Birdsong drifts over the meadow." }],
  });
  b.add(
    "rule",
    "wildflowers spread",
    "Poppies, buttercups, daisies and violets slowly claim neighbouring grass.",
    {
      when: { every: 60 },
      do: [
        { spread: { what: "poppies", count: 1 } },
        { spread: { what: "buttercups", count: 1 } },
        { spread: { what: "daisies", count: 1 } },
        { spread: { what: "violets", count: 1 } },
      ],
    },
  );
}

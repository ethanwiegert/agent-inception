import { type NatureBuilder, part, quadrupedLegs } from "./nature_builders.ts";

export function addSanctuaryEntries(b: NatureBuilder) {
  b.material(
    "fawn fur",
    "item",
    "#d9baa0",
    "fleece",
    0.3,
    0.3,
    true,
    "Soft tan fur of island bunnies.",
  );
  b.material("inner ear", "item", "#e8b2ad", "plain", 0.3, 0.2, false, "Pale rosy ear lining.");
  b.material(
    "turnip",
    "item",
    "#e65c92",
    "plain",
    0.8,
    0.6,
    false,
    "A plump rosy garden turnip; bunnies love them.",
  );
  b.material(
    "turnip seeds",
    "item",
    "#c6a36b",
    "plain",
    0.7,
    1,
    true,
    "Plant them on farmland for colorful root bulbs.",
  );
  b.material(
    "turnip gold",
    "item",
    "#f4aa3d",
    "plain",
    0.8,
    0.6,
    false,
    "A sun-kissed golden turnip bulb.",
  );
  b.material(
    "parchment",
    "item",
    "#f3ebd4",
    "plain",
    0.4,
    0.3,
    true,
    "Cream paper for notice pins.",
  );
  b.material("iron", "item", "#6b7380", "tiles", 7.8, 7, false, "Forged metal for tools and pins.");
  b.material(
    "floatsee glaze",
    "item",
    "#9fd8c2",
    "tiles",
    1.4,
    3,
    false,
    "Smooth painted ceramic glaze of a Floatsee.",
  );

  const bunnyLegs = quadrupedLegs("fawn fur", 0.11, 0.13, 0.11, 0.11, 0.08);
  b.add("design", "bunny", "A boxy-plush hopping bunny. It loves turnips and wheat.", {
    parts: [
      part("box", "fawn fur", [0.5, 0.24, 0.5], [0.34, 0.28, 0.4], 0, 0, "body"),
      part("sphere", "wool", [0.5, 0.26, 0.27], [0.13, 0.13, 0.13], 0, 0, "tail"),
      part("box", "fawn fur", [0.5, 0.33, 0.72], [0.3, 0.26, 0.26], 0, 0, "head"),
      part("cylinder", "fawn fur", [0.42, 0.57, 0.7], [0.09, 0.26, 0.07], 0, -6, "head"),
      part("cylinder", "fawn fur", [0.58, 0.57, 0.7], [0.09, 0.26, 0.07], 0, 6, "head"),
      part("cylinder", "inner ear", [0.42, 0.56, 0.73], [0.05, 0.2, 0.03], 0, -6, "head"),
      part("cylinder", "inner ear", [0.58, 0.56, 0.73], [0.05, 0.2, 0.03], 0, 6, "head"),
      part("sphere", "ink", [0.42, 0.34, 0.85], [0.036, 0.044, 0.03], 0, 0, "head"),
      part("sphere", "ink", [0.58, 0.34, 0.85], [0.036, 0.044, 0.03], 0, 0, "head"),
      part("sphere", "snout", [0.5, 0.3, 0.86], [0.045, 0.032, 0.03], 0, 0, "head"),
      ...bunnyLegs.parts,
    ],
    joints: {
      head: [0.5, 0.32, 0.66],
      tail: [0.5, 0.26, 0.32],
      ...bunnyLegs.joints,
    },
  });

  b.add(
    "design",
    "turnip crop",
    "Plump rosy and golden turnips with bright leafy tops on farmland.",
    {
      mark: "T",
      habitat: { on: ["farmland"] },
      parts: [
        ...[
          { x: 0.28, z: 0.3, mat: "turnip", s: 0.26 },
          { x: 0.72, z: 0.32, mat: "turnip gold", s: 0.27 },
          { x: 0.32, z: 0.72, mat: "turnip gold", s: 0.26 },
          { x: 0.7, z: 0.7, mat: "turnip", s: 0.25 },
        ].flatMap(({ x, z, mat, s }) => [
          part("sphere", mat, [x, s * 0.42, z], [s, s * 0.88, s]),
          part("sphere", "leaves", [x - 0.06, s * 1.05, z], [0.13, 0.2, 0.08], 20, -22),
          part("sphere", "leaves", [x + 0.06, s * 1.05, z], [0.13, 0.2, 0.08], -20, 22),
          part("sphere", "stem", [x, s * 1.12, z + 0.05], [0.11, 0.22, 0.08], 0, 14),
        ]),
      ],
    },
  );

  b.add("design", "notice board", "A rustic wooden signboard with pinned parchment wishes.", {
    anchored: true,
    parts: [
      part("box", "planks", [0.5, 0.72, 0.5], [0.18, 1.44, 0.16]),
      part("box", "planks", [0.5, 1.04, 0.56], [1.14, 0.22, 0.09]),
      part("box", "planks", [0.5, 0.8, 0.56], [1.12, 0.21, 0.09]),
      part("box", "planks", [0.5, 0.56, 0.56], [1.14, 0.21, 0.09]),
      part("box", "parchment", [0.24, 0.76, 0.62], [0.3, 0.36, 0.025], 0, -4),
      part("sphere", "yellow petals", [0.24, 0.91, 0.64], [0.05, 0.05, 0.04]),
      part("box", "parchment", [0.76, 0.86, 0.62], [0.28, 0.32, 0.025], 0, 5),
      part("sphere", "comb", [0.76, 0.99, 0.64], [0.05, 0.05, 0.04]),
      part("sphere", "leaves", [0.38, 0.06, 0.5], [0.14, 0.12, 0.14]),
      part("sphere", "leaves", [0.62, 0.05, 0.52], [0.12, 0.1, 0.12]),
    ],
  });

  b.add("design", "workbench", "A sturdy wooden crafting bench with a rack of miniature tools.", {
    anchored: true,
    parts: [
      part("box", "planks", [0.5, 0.58, 0.5], [1.26, 0.1, 0.66]),
      part("box", "planks", [0.04, 0.28, 0.24], [0.12, 0.56, 0.12]),
      part("box", "planks", [0.96, 0.28, 0.24], [0.12, 0.56, 0.12]),
      part("box", "planks", [0.04, 0.28, 0.76], [0.12, 0.56, 0.12]),
      part("box", "planks", [0.96, 0.28, 0.76], [0.12, 0.56, 0.12]),
      part("box", "planks", [0.5, 0.18, 0.5], [0.92, 0.07, 0.08]),
      part("box", "planks", [0.5, 0.86, 0.2], [1.2, 0.44, 0.07]),
      part("cylinder", "bark", [0.2, 0.86, 0.26], [0.045, 0.26, 0.045]),
      part("box", "iron", [0.2, 0.97, 0.26], [0.16, 0.09, 0.09]),
      part("cylinder", "iron", [0.46, 0.86, 0.26], [0.04, 0.24, 0.04]),
      part("cylinder", "iron", [0.66, 0.88, 0.26], [0.035, 0.2, 0.035]),
      part("box", "iron", [0.24, 0.65, 0.52], [0.32, 0.02, 0.14], 15),
      part("box", "red cloth", [0.1, 0.66, 0.54], [0.12, 0.05, 0.1], 15),
      part("cylinder", "bark", [0.58, 0.65, 0.58], [0.04, 0.24, 0.04], -30, 90),
      part("box", "iron", [0.68, 0.66, 0.52], [0.14, 0.08, 0.08], -30),
      part("cylinder", "floatsee glaze", [0.88, 0.67, 0.54], [0.14, 0.09, 0.14]),
    ],
  });

  b.add(
    "design",
    "floatsee",
    "A customizable Floatsee: floating ceramic head over a bell cloak with graphic tee.",
    {
      parts: [
        part("cylinder", "floatsee glaze", [0.38, 0.12, 0.5], [0.16, 0.24, 0.16], 0, 0, "left leg"),
        part(
          "cylinder",
          "floatsee glaze",
          [0.62, 0.12, 0.5],
          [0.16, 0.24, 0.16],
          0,
          0,
          "right leg",
        ),
        part("cylinder", "floatsee glaze", [0.5, 0.62, 0.5], [0.62, 0.84, 0.62], 0, 0, "body"),
        part("sphere", "floatsee glaze", [0.16, 0.72, 0.5], [0.18, 0.36, 0.18], 0, 0, "left arm"),
        part("sphere", "floatsee glaze", [0.84, 0.72, 0.5], [0.18, 0.36, 0.18], 0, 0, "right arm"),
        part("sphere", "floatsee glaze", [0.5, 1.44, 0.5], [0.56, 0.56, 0.56], 0, 0, "head"),
      ],
      joints: {
        "left leg": [0.38, 0.24, 0.5],
        "right leg": [0.62, 0.24, 0.5],
        body: [0.5, 0.24, 0.5],
        "left arm": [0.22, 0.88, 0.5],
        "right arm": [0.78, 0.88, 0.5],
        head: [0.5, 1.18, 0.5],
      },
    },
  );

  b.rel("turnip seeds", "grows_into", "turnip crop", 1, 14);
  b.rel("turnip crop", "drops", "turnip", 2);
  b.rel("turnip crop", "drops", "turnip seeds", 2);
  b.rel("turnip", "is_food_for", "bunny");
  b.rel("wheat", "is_food_for", "bunny");
}

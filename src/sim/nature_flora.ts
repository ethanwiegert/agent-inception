import type { Vec3 } from "./catalog_types.ts";
import { DEG, joint, lean, type NatureBuilder, part, piece, scatter } from "./nature_builders.ts";

const TREE_GROUND = ["grass", "dirt"];
const MEADOW_HABITAT = { on: ["grass", "dirt"], zones: ["meadow"], share: 0.25 };
const SHALLOWS_HABITAT = {
  on: ["sand", "gravel", "clay", "dirt"],
  zones: ["shallows"],
  share: 0.5,
};

function flowerClump(seed: number, petals: string) {
  const roll = scatter(seed);
  const parts = [];
  for (let i = 0; i < 6; i++) {
    const base: Vec3 = [0.5 + roll(-0.34, 0.34), 0, 0.5 + roll(-0.34, 0.34)];
    const h = roll(0.18, 0.34);
    const turn = roll(0, 360);
    const tilt = roll(0, 12);
    parts.push(part("cylinder", "stem", lean(base, h, turn, tilt), [0.028, h, 0.028], turn, tilt));
    const top = lean(base, h * 2, turn, tilt);
    parts.push(part("sphere", petals, top, [0.1, 0.07, 0.1], (turn + 45) % 360, tilt));
  }
  return parts;
}

function lilyPadCluster(seed: number) {
  const roll = scatter(seed);
  return [0, 1, 2].map(() =>
    part(
      "cylinder",
      "lily leaf",
      [0.5 + roll(-0.3, 0.3), 0.01, 0.5 + roll(-0.3, 0.3)],
      [0.4, 0.02, 0.4],
    )
  );
}

export function addStructureAndFloraEntries(b: NatureBuilder) {
  b.add("design", "stone bench", "A low seat of stone with a plank top.", {
    blocks: { palette: { s: "stone" }, layers: [["s.s"]] },
    parts: [part("box", "planks", [1.5, 1.1, 0.5], [3, 0.2, 1])],
  });

  b.add("design", "garden gate", "A plank gate between two posts. use it to open and shut.", {
    anchored: true,
    parts: [
      part("box", "planks", [0.9, 0.6, 0.1], [0.16, 1.2, 0.16]),
      part("box", "planks", [2.1, 0.6, 0.1], [0.16, 1.2, 0.16]),
      piece(part("box", "planks", [1.5, 0.55, 0.1], [0.9, 0.85, 0.06]), "gate"),
      joint("hinge", "planks", [1.02, 0.55, 0.1], [0.05, 0.85, 0.05], ["main", "gate"], {
        limits: [0, 95],
      }),
    ],
  });

  const wheels = [[0.45, 0.04], [0.45, 0.96], [1.55, 0.04], [1.55, 0.96]].flatMap(([x, z], i) => [
    piece(part("cylinder", "planks", [x, 0.28, z], [0.56, 0.07, 0.56], 0, 90), `wheel ${i + 1}`),
    joint(
      "axle",
      "planks",
      [x, 0.28, 0.5 + (z - 0.5) * 0.85],
      [0.05, 0.12, 0.05],
      ["main", `wheel ${i + 1}`],
      {},
      0,
      90,
    ),
  ]);

  b.add("design", "hand cart", "A plank bed on four wheels: put things on it and push it along.", {
    parts: [
      part("box", "planks", [1, 0.5, 0.5], [1.7, 0.08, 0.84]),
      part("box", "planks", [0.45, 0.36, 0.5], [0.08, 0.2, 0.76]),
      part("box", "planks", [1.55, 0.36, 0.5], [0.08, 0.2, 0.76]),
      ...wheels,
    ],
  });

  b.add("design", "rowboat", "A little buoyant wooden rowboat with a seat for one.", {
    parts: [
      part("box", "planks", [0.5, 0.22, 1], [0.9, 0.18, 2.1]),
      part("box", "log", [0.05, 0.38, 1], [0.14, 0.35, 1.8]),
      part("box", "log", [0.95, 0.38, 1], [0.14, 0.35, 1.8]),
      part("cone", "log", [0.5, 0.38, 2.1], [0.75, 0.42, 0.42], 0, 90),
      part("cone", "log", [0.5, 0.38, -0.1], [0.75, 0.42, 0.42], 180, 90),
      part("seat", "planks", [0.5, 0.48, 0.95], [0.7, 0.12, 0.45]),
    ],
  });

  b.add(
    "design",
    "sailboat",
    "A buoyant little sailboat whose cloth sail catches the island wind.",
    {
      parts: [
        part("box", "planks", [0.5, 0.22, 1.15], [1.0, 0.2, 2.4]),
        part("box", "log", [0.03, 0.4, 1.15], [0.14, 0.4, 2.0]),
        part("box", "log", [0.97, 0.4, 1.15], [0.14, 0.4, 2.0]),
        part("cone", "log", [0.5, 0.42, 2.45], [0.8, 0.45, 0.45], 0, 90),
        part("cylinder", "log", [0.5, 1.35, 1.15], [0.09, 1.9, 0.09]),
        part("sail", "thatch", [0.54, 1.55, 1.15], [0.06, 1.35, 1.05]),
        part("seat", "planks", [0.5, 0.5, 0.65], [0.7, 0.12, 0.45]),
      ],
    },
  );

  b.add("design", "village wagon", "A sturdy four-wheeled wagon with a seat and room for cargo.", {
    parts: [
      part("box", "planks", [1, 0.55, 1], [1.9, 0.12, 1.8]),
      part("box", "planks", [0.45, 0.82, 1], [0.1, 0.5, 1.7]),
      part("box", "planks", [1.55, 0.82, 1], [0.1, 0.5, 1.7]),
      part("seat", "planks", [1, 0.86, 0.35], [0.8, 0.14, 0.45]),
      ...wheels.map((w) => ({ ...w, at: [w.at[0], w.at[1], w.at[2] + 0.5] as Vec3 })),
    ],
  });

  const windmillSails = [0, 90, 180, -90].map((angle) =>
    piece(
      part(
        "box",
        "planks",
        [0.5 + 0.85 * Math.sin(angle * DEG), 3.6 + 0.85 * Math.cos(angle * DEG), -0.22],
        [0.04, 1.3, 0.32],
        90,
        angle,
      ),
      "sails",
    )
  );

  b.add("design", "windmill", "A post mill whose sails turn on a motor. use it to start or stop.", {
    anchored: true,
    parts: [
      part("box", "planks", [0.5, 2, 0.5], [0.8, 4, 0.8]),
      part("cone", "thatch", [0.5, 4.3, 0.5], [1.1, 0.6, 1.1]),
      piece(part("cylinder", "planks", [0.5, 3.6, -0.18], [0.3, 0.12, 0.3], 0, 90), "sails"),
      ...windmillSails,
      joint(
        "motor",
        "planks",
        [0.5, 3.6, -0.02],
        [0.08, 0.2, 0.08],
        ["main", "sails"],
        { speed: 45 },
        0,
        90,
      ),
    ],
  });

  b.add(
    "design",
    "oak",
    "A broad painterly miniature oak with clustered foliage and a sturdy trunk.",
    {
      mark: "T",
      habitat: { on: TREE_GROUND, zones: ["forest"], share: 0.65 },
      parts: [
        part("cone", "bark", [0.5, 0.14, 0.5], [0.76, 0.38, 0.76]),
        part("cylinder", "bark", [0.5, 1.32, 0.5], [0.42, 2.55, 0.42]),
        part("cylinder", "bark", lean([0.5, 1.5, 0.5], 1.0, 52, 44), [0.16, 1.0, 0.16], 52, 44),
        part(
          "cylinder",
          "bark",
          lean([0.5, 1.55, 0.5], 0.95, 188, 45),
          [0.15, 0.95, 0.15],
          188,
          45,
        ),
        part("cylinder", "bark", lean([0.5, 1.72, 0.5], 0.9, 308, 40), [0.14, 0.9, 0.14], 308, 40),
        part("box", "pine needles", [0.15, 2.48, 0.25], [1.15, 0.85, 1.1], 14),
        part("box", "pine needles", [0.95, 2.45, 0.78], [1.1, 0.82, 1.05], -18),
        part("sphere", "pine needles", [-0.28, 2.55, 0.82], [1.15, 0.95, 1.1]),
        part("box", "leaves", [0.5, 3.05, 0.5], [1.55, 1.25, 1.55], 8),
        part("box", "leaves", [1.18, 2.95, 0.32], [1.22, 1.02, 1.18], 26),
        part("box", "leaves", [-0.15, 3.0, 0.65], [1.25, 1.05, 1.2], -22),
        part("box", "leaves", [0.32, 2.86, -0.22], [1.18, 0.96, 1.14], 38),
        part("sphere", "leaves", [0.85, 3.38, 0.98], [1.28, 1.08, 1.24]),
        part("sphere", "leaves", [0.12, 3.45, 0.12], [1.22, 1.04, 1.2]),
        part("box", "leaves", [0.55, 3.85, 0.52], [1.15, 0.9, 1.15], 18),
        part("sphere", "leaves", [0.95, 3.72, 0.22], [0.92, 0.78, 0.92]),
        part("sphere", "leaves", [0.18, 3.88, 0.86], [0.88, 0.76, 0.88]),
        part("sphere", "yellow petals", [0.92, 3.45, 1.32], [0.11, 0.11, 0.11]),
        part("sphere", "yellow petals", [-0.28, 3.18, 0.95], [0.1, 0.1, 0.1]),
      ],
    },
  );

  b.add("design", "birch", "A storybook cream-bark birch crowned with soft rose blossoms.", {
    mark: "T",
    habitat: { on: TREE_GROUND, zones: ["forest", "birch glade"], share: 0.35 },
    parts: [
      part("cone", "birch bark", [0.5, 0.11, 0.5], [0.46, 0.3, 0.46]),
      part("cylinder", "birch bark", [0.5, 1.65, 0.5], [0.26, 3.25, 0.26]),
      ...[0.46, 1.08, 1.68, 2.28, 2.84].map((y) =>
        part("cylinder", "dark bark", [0.5, y, 0.5], [0.29, 0.055, 0.29])
      ),
      part(
        "cylinder",
        "birch bark",
        lean([0.5, 2.35, 0.5], 0.78, 38, 38),
        [0.09, 0.78, 0.09],
        38,
        38,
      ),
      part(
        "cylinder",
        "birch bark",
        lean([0.5, 2.55, 0.5], 0.72, 215, 42),
        [0.09, 0.72, 0.09],
        215,
        42,
      ),
      part("sphere", "birch leaves", [0.16, 2.94, 0.28], [1.05, 0.84, 1.02]),
      part("sphere", "birch leaves", [0.9, 2.88, 0.68], [0.98, 0.8, 0.98]),
      part("box", "birch leaves", [0.5, 3.45, 0.5], [1.42, 1.18, 1.42], 12),
      part("box", "birch leaves", [1.02, 3.25, 0.52], [1.1, 0.95, 1.08], -20),
      part("box", "birch leaves", [-0.04, 3.32, 0.74], [1.08, 0.94, 1.1], 28),
      part("sphere", "birch leaves", [0.42, 3.72, -0.05], [1.14, 1.0, 1.12]),
      part("sphere", "birch leaves", [0.55, 4.18, 0.52], [1.04, 0.88, 1.04]),
      part("sphere", "pink petals", [0.78, 3.92, 0.82], [0.78, 0.68, 0.78]),
      part("sphere", "pink petals", [0.22, 3.98, 0.35], [0.74, 0.64, 0.74]),
    ],
  });

  b.add("design", "willow", "A leaning river willow with cascading pale-green curtains.", {
    mark: "W",
    habitat: { on: TREE_GROUND, zones: ["marsh"], share: 1 },
    parts: [
      part("cone", "bark", [0.5, 0.12, 0.5], [0.58, 0.3, 0.58]),
      part("cylinder", "bark", lean([0.5, 1.25, 0.5], 0.6, 24, 18), [0.32, 2.45, 0.32], 24, 18),
      part("sphere", "leaves", [0.45, 2.9, 0.5], [1.25, 0.8, 1.2]),
      part("box", "leaves", [0.1, 2.15, 0.5], [0.42, 1.55, 0.5], 8),
      part("box", "leaves", [0.9, 2.1, 0.48], [0.42, 1.65, 0.5], -8),
      part("box", "leaves", [0.5, 2.12, 0.08], [0.5, 1.5, 0.42], 16),
      part("box", "leaves", [0.52, 2.05, 0.92], [0.5, 1.6, 0.42], -16),
      part("sphere", "pine needles", [0.5, 3.3, 0.5], [0.95, 0.62, 0.95]),
    ],
  });

  b.add("design", "pine", "A tiered miniature spruce-teal evergreen with mossy sunlit tips.", {
    mark: "A",
    habitat: { on: TREE_GROUND, zones: ["highland"] },
    parts: [
      part("cone", "bark", [0.5, 0.12, 0.5], [0.54, 0.3, 0.54]),
      part("cylinder", "bark", [0.5, 0.85, 0.5], [0.32, 1.65, 0.32]),
      ...[0, 1, 2, 3, 4].map((tier) => {
        const frac = tier / 5;
        const h = 1.48 * (1 - frac * 0.32);
        const d = 2.45 * (1 - frac * 0.72);
        return part(
          "cone",
          "pine needles",
          [0.5, 1.05 + tier * 0.68 + h / 2, 0.5],
          [d, h, d],
          tier * 33,
        );
      }),
      part("box", "pine needles", [0.5, 1.68, 0.5], [1.55, 0.52, 1.55], 18),
      part("box", "leaves", [0.5, 2.55, 0.5], [1.22, 0.48, 1.22], 42),
      part("box", "leaves", [0.5, 3.45, 0.5], [0.88, 0.42, 0.88], 12),
      part("cone", "leaves", [0.5, 4.65, 0.5], [0.42, 0.65, 0.42]),
      part("sphere", "cattail", [0.62, 1.95, 0.92], [0.11, 0.14, 0.11]),
      part("sphere", "cattail", [0.28, 2.75, 0.36], [0.11, 0.14, 0.11]),
    ],
  });

  b.add("design", "bush", "A compact flowering miniature shrub at the edges of woods.", {
    mark: "b",
    habitat: { on: ["grass"], zones: ["forest edge"] },
    parts: [
      part("cylinder", "cattail", lean([0.5, 0, 0.5], 0.24, 30, 22), [0.045, 0.24, 0.045], 30, 22),
      part(
        "cylinder",
        "cattail",
        lean([0.5, 0, 0.5], 0.22, 165, 24),
        [0.045, 0.22, 0.045],
        165,
        24,
      ),
      part("box", "pine needles", [0.5, 0.2, 0.5], [0.64, 0.36, 0.62], 16),
      part("sphere", "leaves", [0.64, 0.28, 0.58], [0.5, 0.42, 0.48]),
      part("sphere", "leaves", [0.34, 0.26, 0.42], [0.48, 0.4, 0.48]),
      part("box", "leaves", [0.5, 0.4, 0.5], [0.44, 0.32, 0.44], 34),
      part("sphere", "berries", [0.62, 0.38, 0.72], [0.075, 0.075, 0.075]),
      part("sphere", "berries", [0.32, 0.34, 0.56], [0.075, 0.075, 0.075]),
      part("sphere", "yellow petals", [0.46, 0.53, 0.44], [0.09, 0.08, 0.09]),
      part("sphere", "pink petals", [0.68, 0.44, 0.48], [0.085, 0.075, 0.085]),
      part("sphere", "pink petals", [0.36, 0.45, 0.64], [0.08, 0.07, 0.08]),
    ],
  });

  b.add("design", "poppies", "Red poppies in the meadow; they spread slowly.", {
    mark: "*",
    habitat: MEADOW_HABITAT,
    parts: flowerClump(1, "red petals"),
  });
  b.add("design", "buttercups", "Yellow buttercups; they spread slowly.", {
    mark: "*",
    habitat: MEADOW_HABITAT,
    parts: flowerClump(2, "yellow petals"),
  });
  b.add("design", "daisies", "White daisies; they spread slowly.", {
    mark: "*",
    habitat: MEADOW_HABITAT,
    parts: flowerClump(3, "white petals"),
  });
  b.add("design", "violets", "Purple violets; they spread slowly.", {
    mark: "*",
    habitat: MEADOW_HABITAT,
    parts: flowerClump(4, "purple petals"),
  });

  b.add("design", "reeds", "Tall reeds with cattails along the water's edge.", {
    mark: "|",
    habitat: { on: ["grass", "sand", "dirt", "gravel", "clay"], zones: ["shore"] },
    parts: (() => {
      const roll = scatter(9);
      const parts = [];
      for (let i = 0; i < 8; i++) {
        const base: Vec3 = [0.5 + roll(-0.3, 0.3), 0, 0.5 + roll(-0.3, 0.3)];
        const h = roll(0.7, 1.3);
        const turn = roll(0, 360);
        const tilt = roll(0, 7);
        parts.push(part("cone", "reed", lean(base, h, turn, tilt), [0.07, h, 0.07], turn, tilt));
        if (i % 3 === 1) {
          const head = lean(base, h * 1.2 + 0.16, turn, tilt);
          parts.push(part("cylinder", "cattail", head, [0.08, 0.16, 0.08], turn, tilt));
        }
      }
      return parts;
    })(),
  });

  b.add("design", "rock", "A hand-carved mossy diorama boulder; it blocks the way.", {
    mark: "o",
    habitat: {
      on: ["grass", "sand", "dirt", "gravel", "stone"],
      zones: ["slope", "scattered", "riverbed"],
    },
    parts: [
      part("box", "fieldstone", [0.5, 0.2, 0.5], [0.84, 0.44, 0.72], 14),
      part("sphere", "fieldstone", [0.24, 0.14, 0.54], [0.52, 0.34, 0.48]),
      part("box", "fieldstone", [0.72, 0.11, 0.66], [0.46, 0.26, 0.42], -22),
      part("sphere", "leaves", [0.44, 0.42, 0.46], [0.52, 0.18, 0.46]),
      part("sphere", "leaves", [0.68, 0.34, 0.6], [0.34, 0.14, 0.32]),
    ],
  });

  b.add("design", "lily pads", "Floating leaves on calm shallow water.", {
    mark: "%",
    habitat: SHALLOWS_HABITAT,
    parts: lilyPadCluster(11),
  });

  b.add("design", "water lily", "Lily pads with a pink flower.", {
    mark: "%",
    habitat: SHALLOWS_HABITAT,
    parts: (() => {
      const cluster = lilyPadCluster(12);
      const [x, , z] = cluster[0].at;
      return [...cluster, part("sphere", "pink petals", [x, 0.05, z], [0.14, 0.09, 0.14])];
    })(),
  });

  b.add("design", "wheat crop", "Wheat growing on farmland; ripe ears show the wheat's color.", {
    mark: "W",
    look: "blades",
    habitat: { on: ["farmland"] },
    parts: (() => {
      const roll = scatter(13);
      const parts = [];
      for (let i = 0; i < 5; i++) {
        const base: Vec3 = [0.14 + i * 0.18, 0, 0.5 + roll(-0.2, 0.2)];
        const turn = roll(0, 360);
        const tilt = roll(0, 6);
        parts.push(
          part("cylinder", "stem", lean(base, 0.8, turn, tilt), [0.03, 0.8, 0.03], turn, tilt),
        );
        parts.push(
          part("sphere", "wheat", lean(base, 1.75, turn, tilt), [0.07, 0.2, 0.07], turn, tilt),
        );
      }
      return parts;
    })(),
  });
}

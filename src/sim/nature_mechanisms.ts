import { DEG, joint, type NatureBuilder, part, piece, wired } from "./nature_builders.ts";

export function addMechanismAndVillageEntries(b: NatureBuilder) {
  b.material(
    "lantern glass",
    "block",
    "#ffd98a",
    "plain",
    2.5,
    1,
    false,
    "Warm glowing glass blown from sand: lamps, and blocks that light a room.",
    0.8,
  );
  b.add(
    "part",
    "lamp",
    "A light: shines in its Material's color while it's on (use or a signal).",
    {
      shape: "sphere",
      device: "lamp",
    },
  );
  b.add("part", "flame", "A tame fire (torches, campfires): glows warm and never spreads.", {
    shape: "cone",
    device: "flame",
  });
  b.add("part", "lever", "use flips it on or off, and it sends that on its channel.", {
    shape: "box",
    device: "lever",
  });
  b.add("part", "plate", "A pressure plate: on while someone or something stands on it.", {
    shape: "box",
    device: "plate",
  });

  b.add(
    "design",
    "lantern post",
    'A crooked wooden post with a hanging glass lantern, on the "lanterns" channel (nature lights them at dusk).',
    {
      anchored: true,
      parts: [
        part("box", "planks", [0.36, 1.1, 0.5], [0.16, 2.2, 0.16]),
        part("box", "planks", [0.58, 2.2, 0.5], [0.62, 0.14, 0.24]),
        wired(part("lamp", "lantern glass", [0.76, 1.94, 0.5], [0.3, 0.36, 0.3]), "lanterns"),
      ],
    },
  );
  b.add("design", "torch", "A stick with a small tame flame: warm light that never spreads.", {
    anchored: true,
    parts: [
      part("cylinder", "planks", [0.5, 0.5, 0.5], [0.09, 1, 0.09]),
      part("flame", "planks", [0.5, 1.12, 0.5], [0.18, 0.3, 0.18]),
    ],
  });
  b.add(
    "design",
    "campfire",
    "Crossed logs in a snug ring of river cobble with a warm tame fire.",
    {
      anchored: true,
      parts: [
        ...[0, 45, 90, 135, 180, 225, 270, 315].map((angle, i) =>
          part(
            "sphere",
            "cobble",
            [0.5 + 0.4 * Math.sin(angle * DEG), 0.09, 0.5 + 0.4 * Math.cos(angle * DEG)],
            [0.24 + (i % 2) * 0.04, 0.18, 0.22],
            angle,
          )
        ),
        part("cylinder", "log", [0.5, 0.12, 0.5], [0.13, 0.62, 0.13], 35, 86),
        part("cylinder", "log", [0.5, 0.16, 0.5], [0.13, 0.62, 0.13], -40, 86),
        part("cylinder", "log", [0.5, 0.14, 0.5], [0.11, 0.56, 0.11], 95, 84),
        part("flame", "log", [0.5, 0.46, 0.5], [0.46, 0.64, 0.46]),
      ],
    },
  );
  b.add(
    "design",
    "signal lever",
    'A lever on a stone base. use flips it; it sends on the "gate" channel.',
    {
      anchored: true,
      parts: [
        part("box", "cobble", [0.5, 0.1, 0.5], [0.36, 0.2, 0.36]),
        wired(part("lever", "planks", [0.5, 0.42, 0.5], [0.07, 0.5, 0.07]), "gate"),
      ],
    },
  );
  b.add(
    "design",
    "pressure plate",
    'A plank plate flush with the ground: on while anyone stands on it ("gate" channel).',
    {
      anchored: true,
      parts: [wired(part("plate", "planks", [0.5, 0.025, 0.5], [0.8, 0.05, 0.8]), "gate")],
    },
  );

  b.rel("lantern glass", "made_from", "sand");

  b.add("rule", "lanterns at dusk", 'Nature lights the "lanterns" channel at nightfall.', {
    when: { daily: 19 },
    do: [{ signal: { channel: "lanterns", on: true } }],
  });
  b.add("rule", "lanterns at dawn", 'Nature puts out the "lanterns" channel in the morning.', {
    when: { daily: 6.5 },
    do: [{ signal: { channel: "lanterns", on: false } }],
  });
  b.add("rule", "lamplit fields", "At night, wheat that a lamp or fire lights keeps growing.", {
    when: { every: 30 },
    if: { time: [19, 6] },
    do: [{ grow: { what: "wheat crop", hours: 0.5, light_above: 0.3 } }],
  });

  b.material(
    "bread",
    "item",
    "#c8914f",
    "plain",
    0.3,
    0.5,
    true,
    "A loaf baked from wheat in an oven.",
  );
  b.add("part", "mattress", "Furniture: villagers sleep twice as well on one (a bed).", {
    shape: "box",
    furniture: "mattress",
  });

  b.add(
    "design",
    "wind vane",
    "A little roof vane whose broad sail catches the breeze on a free axle.",
    {
      parts: [
        part("cylinder", "bark", [0.5, 0.55, 0.5], [0.08, 1.1, 0.08]),
        joint("axle", "bark", [0.5, 1.12, 0.5], [0.06, 0.28, 0.06], ["main", "vane"], {}, 0, 90),
        piece(part("box", "bark", [0.5, 1.12, 0.5], [0.72, 0.05, 0.05]), "vane"),
        piece(part("sail", "thatch", [0.78, 1.16, 0.5], [0.08, 0.32, 0.34]), "vane"),
        piece(part("cone", "planks", [0.2, 1.12, 0.5], [0.12, 0.16, 0.12], 0, -90), "vane"),
      ],
    },
  );
  b.add(
    "design",
    "mooring buoy",
    "A striped cork buoy with a rope tether for tying up at a pier.",
    {
      parts: [
        part("sphere", "cork", [0.5, 0.22, 0.5], [0.42, 0.34, 0.42], 0, 0),
        part("cylinder", "comb", [0.5, 0.27, 0.5], [0.44, 0.08, 0.44]),
        part("tether", "rope", [0.5, 0.42, 0.5], [0.05, 0.55, 0.05], 0, 25),
      ],
    },
  );
  b.add("design", "hanging lantern", "A warm lamp hanging from a short rope tether.", {
    parts: [
      part("tether", "rope", [0.5, 0.72, 0.5], [0.04, 0.55, 0.04]),
      part("lamp", "amber", [0.5, 0.32, 0.5], [0.28, 0.28, 0.28]),
      part("cylinder", "bark", [0.5, 0.51, 0.5], [0.18, 0.05, 0.18]),
    ],
  });

  b.add("design", "bed", "A plank bed with a wool mattress: sleep on it at night.", {
    anchored: true,
    mark: "b",
    parts: [
      part("box", "planks", [0.5, 0.27, 1], [0.96, 0.26, 1.96]),
      part("box", "planks", [0.5, 0.55, 0.06], [0.96, 0.62, 0.1]),
      part("mattress", "wool", [0.5, 0.49, 1.05], [0.88, 0.18, 1.8]),
    ],
  });
  b.add("design", "oven", "A domed cobble oven with a tame fire: bake bread beside it (craft).", {
    anchored: true,
    parts: [
      part("box", "cobble", [0.5, 0.25, 0.5], [0.96, 0.5, 0.96]),
      part("sphere", "cobble", [0.5, 0.62, 0.5], [0.9, 0.7, 0.9]),
      part("cylinder", "cobble", [0.72, 1.05, 0.72], [0.18, 0.4, 0.18]),
      part("flame", "log", [0.5, 0.62, 0.08], [0.26, 0.24, 0.12]),
    ],
  });
  b.rel("bread", "made_from", "wheat");
  b.rel("bread", "needs", "oven");
  b.add("rule", "sweet dreams", "Now and then a night in a bed brings a dream.", {
    when: { event: "slept", what: "bed" },
    if: { chance: 0.3 },
    do: [{ say: "You dreamt of wheat fields rolling to the sea." }],
  });
  b.add("rule", "warm bread", "Fresh bread cheers whoever eats it.", {
    when: { event: "ate", what: "bread" },
    do: [{ say: "Warm bread. The day looks brighter." }],
  });
}

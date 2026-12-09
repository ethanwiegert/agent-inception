import { identity, mat4, rotateX, rotateZ, translate } from "../math.ts";
import type { Role, Vec3 } from "../sim/catalog_types.ts";
import type { FloatseeAppearance, HeadShape } from "../sim/floatsee.ts";
import { materialRgb } from "./designs.ts";
import { mixRgb, type Rgb } from "./gpu_util.ts";
import type { MeshBuilder, MeshLibrary } from "./meshes.ts";

const FRAME_WOOD: Rgb = [0.38, 0.21, 0.09];
const FRAME_GOLD: Rgb = [0.68, 0.48, 0.19];

export interface VillagerRig {
  pieces: Partial<Record<Role, { id: number; at: Vec3 }>>;
  floatsee?: boolean;
}

export function buildFloatseeHead(
  builder: MeshBuilder,
  shape: HeadShape,
  primary: Rgb,
  accent: Rgb,
  glow: Rgb,
) {
  const transform = mat4();
  const at = (x: number, y: number, z: number) => translate(identity(transform), x, y, z);
  const headStyle = {
    color: primary,
    rough: 0.3,
    grain: 0.08,
    grainScale: [7, 7, 7] as const,
    ao: 0.18,
    glow: 0.08,
  };
  const hornStyle = {
    color: mixRgb(primary, accent, 0.35),
    rough: 0.28,
    grain: 0.06,
    grainScale: [8, 8, 8] as const,
    ao: 0.2,
  };
  const innerStyle = {
    color: mixRgb(primary, [0.06, 0.08, 0.1], 0.42),
    rough: 0.45,
    ao: 0.3,
  };
  const softGlow = mixRgb(primary, glow, 0.22);

  switch (shape) {
    case "sphere":
      builder.sphere(at(0, 0.31, 0), [0.31, 0.31, 0.31], {
        ...headStyle,
        color: softGlow,
        glow: 0.14,
      }, { detail: 3 });
      break;

    case "cube":
      builder.box(at(0, 0.28, 0), [0.56, 0.54, 0.54], headStyle, 0.14);
      break;

    case "star":
      builder.star(at(0, 0.32, 0), 0.42, 0.23, 0.18, {
        ...headStyle,
        color: softGlow,
        glow: 0.11,
      }, 5);
      break;

    case "teacup":
      builder.lathe(
        null,
        [
          [0.001, 0.01],
          [0.16, 0.015],
          [0.22, 0.05],
          [0.255, 0.13],
          [0.268, 0.28],
          [0.272, 0.46],
          [0.265, 0.51],
          [0.242, 0.525],
          [0.218, 0.505],
          [0.212, 0.36],
          [0.185, 0.18],
          [0.001, 0.15],
        ],
        headStyle,
        24,
      );
      builder.cylinder(at(0, 0.155, 0), 0.18, 0.18, 0.015, innerStyle, { segments: 18 });
      builder.tube(
        null,
        [
          [0.245, 0.41, 0, 0.042],
          [0.34, 0.42, 0, 0.046],
          [0.395, 0.35, 0, 0.048],
          [0.395, 0.25, 0, 0.048],
          [0.34, 0.18, 0, 0.045],
          [0.235, 0.19, 0, 0.04],
        ],
        headStyle,
        10,
      );
      break;

    case "cloud": {
      const puffs: readonly (readonly [number, number, number, number])[] = [
        [0, 0.29, 0.03, 0.25],
        [-0.22, 0.21, 0.0, 0.175],
        [0.22, 0.21, 0.0, 0.175],
        [-0.14, 0.39, -0.02, 0.17],
        [0.14, 0.39, -0.02, 0.17],
        [0, 0.45, -0.01, 0.185],
        [0, 0.26, -0.1, 0.21],
      ];
      for (const [x, y, z, r] of puffs) {
        builder.sphere(at(x, y, z), [r, r * 0.96, r * 0.98], headStyle, { detail: 2 });
      }
      break;
    }

    case "horned":
      builder.box(at(0, 0.26, 0), [0.52, 0.5, 0.5], headStyle, 0.12);
      for (const side of [-1, 1]) {
        builder.tube(
          null,
          [
            [side * 0.17, 0.46, -0.02, 0.088],
            [side * 0.29, 0.51, -0.01, 0.075],
            [side * 0.36, 0.6, 0.0, 0.06],
            [side * 0.37, 0.71, 0.01, 0.042],
            [side * 0.32, 0.8, 0.02, 0.022],
            [side * 0.27, 0.84, 0.02, 0.008],
          ],
          hornStyle,
          10,
        );
      }
      break;
  }
}

function buildPictureFrame(
  builder: MeshBuilder,
  z: number,
  tiltX: number,
  w: number,
  h: number,
  accent: Rgb,
  facing: 1 | -1,
) {
  const transform = mat4();
  const base = () => rotateX(translate(identity(transform), 0, 0.36, z), tiltX);
  const border = 0.032;
  const depth = 0.036;
  const wood = {
    pattern: "planks" as const,
    color: FRAME_WOOD,
    rough: 0.72,
    grain: 0.14,
    grainScale: [12, 6, 12] as const,
  };
  const trim = { color: mixRgb(FRAME_GOLD, accent, 0.2), rough: 0.45 };
  const back = { color: [0.22, 0.15, 0.1] as Rgb, rough: 0.85 };

  builder.box(base(), [w, h, depth * 0.5], back, 0.006);
  builder.box(
    translate(base(), 0, h / 2 - border / 2, facing * 0.01),
    [w + 0.01, border, depth],
    wood,
    0.008,
  );
  builder.box(
    translate(base(), 0, -h / 2 + border / 2, facing * 0.01),
    [w + 0.01, border, depth],
    wood,
    0.008,
  );
  builder.box(
    translate(base(), -w / 2 + border / 2, 0, facing * 0.01),
    [border, h, depth],
    wood,
    0.008,
  );
  builder.box(
    translate(base(), w / 2 - border / 2, 0, facing * 0.01),
    [border, h, depth],
    wood,
    0.008,
  );
  builder.box(
    translate(base(), 0, h / 2 + 0.005, facing * 0.014),
    [w * 0.28, 0.028, depth * 0.9],
    trim,
    0.008,
  );
}

export function buildFloatseeRig(
  library: MeshLibrary,
  key: string,
  look: FloatseeAppearance,
  hasFront: boolean,
  hasBack: boolean,
): VillagerRig {
  const primary = materialRgb(look.colors.primary);
  const accent = materialRgb(look.colors.accent);
  const glow = materialRgb(look.colors.glow);
  const footColor = mixRgb(primary, accent, 0.55);

  const cloakStyle = {
    pattern: "woven" as const,
    color: primary,
    rough: 0.84,
    grain: 0.08,
    grainScale: [6, 6, 6] as const,
    ao: 0.24,
  };
  const trimStyle = {
    color: accent,
    rough: 0.42,
    grain: 0.06,
    grainScale: [8, 8, 8] as const,
    ao: 0.18,
  };
  const footStyle = { color: footColor, rough: 0.45, ao: 0.2 };
  const transform = mat4();

  const buildLeg = (builder: MeshBuilder) => {
    builder.sphere(translate(identity(transform), 0, -0.14, 0.01), [0.085, 0.09, 0.11], footStyle, {
      detail: 2,
    });
    builder.cylinder(translate(identity(transform), 0, -0.14, 0), 0.075, 0.08, 0.14, footStyle, {
      segments: 12,
    });
  };
  const leftLegId = library.define(`${key}:lleg`, buildLeg);
  const rightLegId = library.define(`${key}:rleg`, buildLeg);

  const bodyId = library.define(`${key}:body`, (builder) => {
    builder.lathe(
      null,
      [
        [0.001, -0.04],
        [0.26, -0.04],
        [0.345, -0.01],
        [0.365, 0.04],
        [0.348, 0.16],
        [0.312, 0.34],
        [0.272, 0.54],
        [0.242, 0.68],
        [0.236, 0.74],
        [0.212, 0.765],
        [0.18, 0.752],
      ],
      cloakStyle,
      24,
    );
    builder.lathe(
      null,
      [
        [0.18, 0.752],
        [0.166, 0.65],
        [0.145, 0.55],
        [0.001, 0.54],
      ],
      { color: mixRgb(primary, [0.025, 0.03, 0.05], 0.76), rough: 0.82, ao: 0.45 },
      24,
    );
    builder.lathe(
      null,
      [
        [0.354, 0.03],
        [0.374, 0.055],
        [0.368, 0.12],
        [0.346, 0.145],
      ],
      trimStyle,
      24,
    );
    builder.lathe(
      null,
      [
        [0.238, 0.715],
        [0.246, 0.742],
        [0.226, 0.768],
        [0.205, 0.765],
      ],
      trimStyle,
      24,
    );
    if (hasFront) buildPictureFrame(builder, 0.314, -0.17, 0.285, 0.305, accent, 1);
    if (hasBack) buildPictureFrame(builder, -0.316, 0.17, 0.34, 0.37, accent, -1);
  });

  const buildArm = (side: number) => (builder: MeshBuilder) => {
    const base = rotateZ(identity(mat4()), side * 0.28);
    const armTransform = mat4();
    const copyBase = () => {
      armTransform.set(base);
      return armTransform;
    };
    builder.cylinder(translate(copyBase(), 0, -0.3, 0), 0.105, 0.072, 0.32, cloakStyle, {
      segments: 14,
    });
    builder.cylinder(translate(copyBase(), 0, -0.31, 0), 0.112, 0.106, 0.06, trimStyle, {
      segments: 14,
    });
    builder.sphere(translate(copyBase(), 0, -0.32, 0), [0.076, 0.076, 0.076], {
      color: mixRgb(primary, [1, 1, 1], 0.18),
      rough: 0.38,
    }, { detail: 2 });
  };
  const leftArmId = library.define(`${key}:larm`, buildArm(-1));
  const rightArmId = library.define(`${key}:rarm`, buildArm(1));

  const headId = library.define(
    `${key}:head`,
    (builder) => buildFloatseeHead(builder, look.head, primary, accent, glow),
  );

  return {
    floatsee: true,
    pieces: {
      "left leg": { id: leftLegId, at: [-0.14, 0.22, 0] },
      "right leg": { id: rightLegId, at: [0.14, 0.22, 0] },
      body: { id: bodyId, at: [0, 0.22, 0] },
      "left arm": { id: leftArmId, at: [-0.25, 0.8, 0] },
      "right arm": { id: rightArmId, at: [0.25, 0.8, 0] },
      head: { id: headId, at: [0, 1.16, 0] },
    },
  };
}

import {
  type CatalogLookup,
  channelName,
  type Content,
  type DesignContent,
  type DesignPart,
  type DeviceKind,
  deviceKind,
  DEVICES,
  ENGINE_RELATIONS,
  type Form,
  FORMS,
  FURNITURE,
  type FurnitureKind,
  type Habitat,
  hasChannel,
  type JointKind,
  JOINTS,
  type Kind,
  type LevelName,
  LEVELS,
  LIMITS,
  MAIN_PIECE,
  type MaterialContent,
  NATURE,
  PART_SHAPES,
  type PartContent,
  type PartShapeName,
  Pattern,
  type PatternName,
  pieceName,
  type RelationContent,
  rigOf,
  type Role,
  ROLES,
  type Vec3,
  type Zone,
  ZONES,
} from "./catalog_types.ts";
import { validateRule } from "./rule_schema.ts";
import { HEX_COLOR_RE, isPlainObject, numberInRange, onlyAllowedKeys } from "./text.ts";
import { recipeRefusal } from "./worth.ts";

const ENGINE_RELATION_KINDS: readonly Kind[] = ["material", "part", "design"];
const FREE_RELATION_RE = /^[a-z][a-z_]{1,23}$/;

function parseLevelName(value: unknown): LevelName {
  if (!LEVELS.includes(value as LevelName)) {
    throw new Error(`unlock is one of ${LEVELS.join(", ")}.`);
  }
  return value as LevelName;
}

function parseVec3(value: unknown, min: number, max: number, where: string): Vec3 {
  if (!Array.isArray(value) || value.length !== 3) throw new Error(`${where} must be [x, y, z].`);
  return value.map((coord, i) => numberInRange(coord, min, max, `${where}[${i}]`)) as Vec3;
}

function parseRole(value: unknown, where: string): Role {
  const normalized = String(value ?? "").trim().toLowerCase().replace(/_/g, " ") as Role;
  if (!ROLES.includes(normalized)) throw new Error(`${where} must be one of ${ROLES.join(", ")}.`);
  return normalized;
}

function validateMaterial(obj: Record<string, unknown>, author: string): MaterialContent {
  onlyAllowedKeys(
    obj,
    ["form", "color", "pattern", "density", "hardness", "burns", "glows", "food", "unlock"],
    "material",
  );
  const color = String(obj.color ?? "").trim().toLowerCase();
  if (!HEX_COLOR_RE.test(color)) throw new Error('color must look like "#a0522d".');
  const pattern = String(obj.pattern ?? "plain") as PatternName;
  if (!(pattern in Pattern)) {
    throw new Error(`pattern must be one of ${Object.keys(Pattern).join(", ")}.`);
  }
  if (obj.burns !== undefined && typeof obj.burns !== "boolean") {
    throw new Error("burns must be true or false.");
  }
  const form = String(obj.form ?? "block") as Form;
  if (!FORMS.includes(form)) throw new Error(`form must be one of ${FORMS.join(", ")}.`);
  if (form === "liquid" && author !== NATURE) {
    throw new Error('Only nature makes liquids for now. Use "block" or "item".');
  }
  return {
    form,
    color,
    pattern,
    density: numberInRange(obj.density ?? 1, 0.01, 25, "density"),
    hardness: numberInRange(obj.hardness ?? 1, 0, 10, "hardness"),
    burns: Boolean(obj.burns ?? false),
    glows: numberInRange(obj.glows ?? 0, 0, 1, "glows"),
    ...(obj.food !== undefined && obj.food !== 0
      ? { food: numberInRange(obj.food, 0, 1, "food") }
      : {}),
    ...(obj.unlock !== undefined && obj.unlock !== "camp"
      ? { unlock: parseLevelName(obj.unlock) }
      : {}),
  };
}

function validatePart(obj: Record<string, unknown>): PartContent {
  onlyAllowedKeys(obj, ["shape", "joint", "device", "furniture", "unlock"], "part");
  if (!PART_SHAPES.includes(obj.shape as PartShapeName)) throw new Error("unknown shape");
  const out: PartContent = { shape: obj.shape as PartShapeName };
  if (obj.joint !== undefined) {
    if (!JOINTS.includes(obj.joint as JointKind)) throw new Error("unknown joint");
    out.joint = obj.joint as JointKind;
  }
  if (obj.device !== undefined) {
    if (!DEVICES.includes(obj.device as DeviceKind)) throw new Error("unknown device");
    out.device = obj.device as DeviceKind;
  }
  if (obj.furniture !== undefined) {
    if (!FURNITURE.includes(obj.furniture as FurnitureKind)) throw new Error("unknown furniture");
    out.furniture = obj.furniture as FurnitureKind;
  }
  if (obj.unlock !== undefined) out.unlock = parseLevelName(obj.unlock);
  return out;
}

function parseJointFields(
  rawPart: Record<string, unknown>,
  kind: JointKind,
  part: DesignPart,
  where: string,
) {
  if (rawPart.piece !== undefined) {
    throw new Error(`${where}: a joint belongs to the first piece it joins; drop "piece".`);
  }
  if (!Array.isArray(rawPart.joins) || rawPart.joins.length !== 2) {
    throw new Error(`${where}.joins names the two pieces the ${kind} joins: ["main", "door"].`);
  }
  const joins = rawPart.joins.map((v, i) => pieceName(v, `${where}.joins[${i}]`)) as [
    string,
    string,
  ];
  if (joins[0] === joins[1]) throw new Error(`${where}.joins needs two different pieces.`);
  part.joins = joins;
  if (rawPart.limits !== undefined) {
    if (kind !== "hinge" && kind !== "slider") {
      throw new Error(
        `${where}: a${kind === "axle" ? "n" : ""} ${kind} turns all the way round; only hinges ` +
          "and sliders take limits.",
      );
    }
    const maxRange = kind === "hinge" ? 180 : LIMITS.designSize;
    if (!Array.isArray(rawPart.limits) || rawPart.limits.length !== 2) {
      throw new Error(`${where}.limits is [min, max] ${kind === "hinge" ? "degrees" : "blocks"}.`);
    }
    const [lo, hi] = rawPart.limits.map((v, i) =>
      numberInRange(v, -maxRange, maxRange, `${where}.limits[${i}]`)
    );
    if (lo > 0 || hi < 0 || hi - lo < 1e-3) {
      throw new Error(
        `${where}.limits [min, max] is measured from how it's built: min ≤ 0 ≤ max, min < max ` +
          (kind === "hinge" ? "(a door opening one way: [0, 100])." : "(a drawer: [0, 0.8])."),
      );
    }
    part.limits = [lo, hi];
  } else if (kind === "slider") {
    throw new Error(`${where}: a slider needs limits, [min, max] blocks along its length.`);
  }
  if (rawPart.speed !== undefined) {
    if (kind !== "motor") throw new Error(`${where}: only motors take a speed.`);
    const speed = numberInRange(
      rawPart.speed,
      -LIMITS.motorSpeed,
      LIMITS.motorSpeed,
      `${where}.speed`,
    );
    if (!speed) throw new Error(`${where}.speed can't be 0 (degrees per second).`);
    part.speed = speed;
  } else if (kind === "motor") {
    part.speed = 30;
  }
}

function validatePieceGraph(design: DesignContent) {
  const rig = rigOf(design);
  if (rig.joints.length > LIMITS.joints) {
    throw new Error(`A design has at most ${LIMITS.joints} joints.`);
  }
  const namedPieces = new Set<string>();
  for (const part of design.parts) {
    if (!part.joins) namedPieces.add(part.piece ?? MAIN_PIECE);
  }
  if (design.blocks) namedPieces.add(MAIN_PIECE);
  for (const joint of rig.joints) {
    for (const pieceIdx of [joint.a, joint.b]) {
      if (!namedPieces.has(rig.pieces[pieceIdx])) {
        const mainHint = rig.pieces[pieceIdx] === MAIN_PIECE
          ? ' (a Design\'s blocks, and parts without a "piece", are "main"; a joint belongs to ' +
            "the first piece it joins, so it can't make one on its own)"
          : "";
        throw new Error(
          `parts[${joint.part}].joins: no part is in piece "${
            rig.pieces[pieceIdx]
          }"${mainHint}. Pieces: ` +
            `${[...namedPieces].join(", ") || "none"}.`,
        );
      }
    }
  }
  const parent = rig.pieces.map((_, i) => i);
  const findRoot = (i: number): number => (parent[i] === i ? i : (parent[i] = findRoot(parent[i])));
  for (const joint of rig.joints) {
    const rootA = findRoot(joint.a);
    const rootB = findRoot(joint.b);
    if (rootA === rootB) {
      throw new Error(
        `parts[${joint.part}]: "${rig.pieces[joint.a]}" and "${
          rig.pieces[joint.b]
        }" are already joined; ` +
          "pieces hang off each other like a tree, without loops.",
      );
    }
    parent[rootB] = rootA;
  }
  const primaryRoot = findRoot(0);
  for (let i = 1; i < rig.pieces.length; i++) {
    if (findRoot(i) !== primaryRoot) {
      throw new Error(
        `Piece "${rig.pieces[i]}" isn't joined to "${rig.pieces[0]}": add a hinge, axle, slider ` +
          "or motor part that joins them.",
      );
    }
  }
  if (rig.joints.length && design.habitat) throw new Error("Plants can't have joints.");
  if (design.habitat && design.parts.some((part) => deviceKind(part.part))) {
    throw new Error("Plants can't have lamps, flames, levers or plates (a glowing Material can).");
  }
}

function validateHabitat(value: unknown, catalog: CatalogLookup): Habitat {
  if (!isPlainObject(value)) {
    throw new Error('habitat is {"on": ["grass"], "zones": ["meadow"], "share": 1}.');
  }
  onlyAllowedKeys(value, ["on", "zones", "share"], "habitat");
  if (!Array.isArray(value.on) || !value.on.length || value.on.length > 8) {
    throw new Error("habitat.on lists 1-8 ground materials it grows on.");
  }
  const on = value.on.map((mat, i) => {
    const entry = catalog.live(mat, "material", `habitat.on[${i}]`);
    if ((entry.content as MaterialContent).form !== "block") {
      throw new Error(`habitat.on[${i}]: "${entry.name}" isn't ground (a block material).`);
    }
    return entry.name;
  });
  const zones = value.zones ?? [];
  if (!Array.isArray(zones) || zones.length > ZONES.length) {
    throw new Error(`habitat.zones lists where nature grows it: ${ZONES.join(", ")}.`);
  }
  for (const zone of zones) {
    if (!ZONES.includes(zone as Zone)) {
      throw new Error(`habitat.zones: "${zone}" isn't a zone. Zones: ${ZONES.join(", ")}.`);
    }
  }
  return {
    on,
    zones: [...new Set(zones as Zone[])],
    share: numberInRange(value.share ?? 1, 0.01, 1, "habitat.share"),
  };
}

function validateDesignBlocks(
  rawBlocks: unknown,
  catalog: CatalogLookup,
): NonNullable<DesignContent["blocks"]> {
  const maxSize = LIMITS.designSize;
  if (!isPlainObject(rawBlocks)) throw new Error("blocks must be { palette, layers }.");
  onlyAllowedKeys(rawBlocks, ["palette", "layers"], "blocks");
  const { palette, layers } = rawBlocks;
  if (!isPlainObject(palette)) {
    throw new Error('blocks.palette maps characters to materials: {"s": "stone"}.');
  }
  const cleanPalette: Record<string, string> = {};
  for (const [glyph, mat] of Object.entries(palette)) {
    if ([...glyph].length !== 1 || glyph === "." || glyph === " ") {
      throw new Error(`Palette keys are single characters other than "." and " ", not "${glyph}".`);
    }
    const material = catalog.live(mat, "material", `palette "${glyph}"`);
    if ((material.content as MaterialContent).form !== "block") {
      throw new Error(
        `palette "${glyph}": "${material.name}" isn't a block material. Use it in parts.`,
      );
    }
    cleanPalette[glyph] = material.name;
  }
  if (!Array.isArray(layers) || !layers.length || layers.length > maxSize) {
    throw new Error(`blocks.layers is 1-${maxSize} layers (bottom first), each a list of rows.`);
  }
  let filledCells = 0;
  const cleanLayers = layers.map((layer, y) => {
    if (!Array.isArray(layer) || layer.length > maxSize) {
      throw new Error(`Layer ${y} must be a list of at most ${maxSize} rows (strings).`);
    }
    return layer.map((row, z) => {
      if (typeof row !== "string" || [...row].length > maxSize) {
        throw new Error(`Layer ${y} row ${z} must be a string of at most ${maxSize} characters.`);
      }
      for (const glyph of row) {
        if (glyph === "." || glyph === " ") continue;
        if (!(glyph in cleanPalette)) {
          throw new Error(`"${glyph}" in layer ${y} row ${z} isn't in the palette.`);
        }
        filledCells++;
      }
      return row;
    });
  });
  if (!filledCells) throw new Error("blocks has no filled cells.");
  return { palette: cleanPalette, layers: cleanLayers };
}

function validateDesign(obj: Record<string, unknown>, catalog: CatalogLookup): DesignContent {
  onlyAllowedKeys(
    obj,
    ["blocks", "parts", "joints", "mark", "habitat", "look", "anchored"],
    "design",
  );
  const maxSize = LIMITS.designSize;
  const blocks = obj.blocks !== undefined && obj.blocks !== null
    ? validateDesignBlocks(obj.blocks, catalog)
    : null;
  const parts: DesignPart[] = [];
  if (obj.parts !== undefined) {
    if (!Array.isArray(obj.parts) || obj.parts.length > LIMITS.designParts) {
      throw new Error(`parts is a list of at most ${LIMITS.designParts} parts.`);
    }
    obj.parts.forEach((rawPart, index) => {
      const where = `parts[${index}]`;
      if (!isPlainObject(rawPart)) throw new Error(`${where} must be an object.`);
      onlyAllowedKeys(
        rawPart,
        [
          "part",
          "material",
          "at",
          "size",
          "turn",
          "tilt",
          "role",
          "piece",
          "joins",
          "limits",
          "speed",
          "channel",
        ],
        where,
      );
      const partEntry = catalog.live(rawPart.part, "part", where);
      const joint = (partEntry.content as PartContent).joint;
      const part: DesignPart = {
        part: partEntry.name,
        material: catalog.live(rawPart.material, "material", where).name,
        at: parseVec3(rawPart.at, -1, maxSize + 1, `${where}.at`),
        size: parseVec3(rawPart.size, 0.01, maxSize, `${where}.size`),
        turn: numberInRange(rawPart.turn ?? 0, -360, 360, `${where}.turn`),
        tilt: numberInRange(rawPart.tilt ?? 0, -180, 180, `${where}.tilt`),
      };
      if (rawPart.role !== undefined) part.role = parseRole(rawPart.role, `${where}.role`);
      if (joint) {
        parseJointFields(rawPart, joint, part, where);
      } else {
        for (const field of ["joins", "limits", "speed"]) {
          if (rawPart[field] !== undefined) {
            throw new Error(`${where}: only joint parts (${JOINTS.join(", ")}) take ${field}.`);
          }
        }
        if (rawPart.piece !== undefined) {
          const piece = pieceName(rawPart.piece, `${where}.piece`);
          if (piece !== MAIN_PIECE) part.piece = piece;
        }
      }
      if (rawPart.channel !== undefined) {
        if (!hasChannel(part)) {
          throw new Error(
            `${where}: only lamps, flames, levers, plates, motors, and hinges or sliders with ` +
              "limits take a channel.",
          );
        }
        part.channel = channelName(rawPart.channel, `${where}.channel`);
      }
      parts.push(part);
    });
  }
  if (!blocks && !parts.length) throw new Error("A design needs blocks, parts or both.");
  const out: DesignContent = { blocks, parts };
  if (obj.joints !== undefined) {
    if (!isPlainObject(obj.joints)) {
      throw new Error('joints maps roles to points: {"head": [0.5, 1, 0.8]}.');
    }
    const joints: Partial<Record<Role, Vec3>> = {};
    for (const [roleKey, point] of Object.entries(obj.joints)) {
      const r = parseRole(roleKey, "joints");
      if (!parts.some((p) => p.role === r)) throw new Error(`joints: no part has role "${r}".`);
      joints[r] = parseVec3(point, -1, maxSize + 1, `joints.${r}`);
    }
    out.joints = joints;
  }
  if (obj.mark !== undefined) {
    const mark = String(obj.mark);
    if ([...mark].length !== 1 || /[\s\d@]/.test(mark) || mark.charCodeAt(0) < 33) {
      throw new Error("mark is one character for the look map (not a digit, @ or a space).");
    }
    out.mark = mark;
  }
  if (obj.habitat !== undefined) out.habitat = validateHabitat(obj.habitat, catalog);
  if (obj.look !== undefined) {
    if (obj.look !== "blades") throw new Error('look is "blades" (a swaying field, like wheat).');
    out.look = "blades";
  }
  if (obj.anchored !== undefined) {
    if (typeof obj.anchored !== "boolean") throw new Error("anchored is true or false.");
    if (obj.anchored) out.anchored = true;
  }
  validatePieceGraph(out);
  return out;
}

function validateRelation(
  obj: Record<string, unknown>,
  catalog: CatalogLookup,
  author: string,
): RelationContent {
  onlyAllowedKeys(obj, ["type", "from", "to", "count", "hours", "ingredients"], "relation");
  const type = String(obj.type ?? "").trim().toLowerCase();
  const isEngineRelation = (ENGINE_RELATIONS as readonly string[]).includes(type);
  if (!isEngineRelation && !FREE_RELATION_RE.test(type)) {
    throw new Error(
      `type is an engine relation (${ENGINE_RELATIONS.join(", ")}) or your own label in ` +
        "lower_snake_case, 2-24 letters.",
    );
  }
  const from = catalog.resolve(obj.from, "entry");
  const to = catalog.resolve(obj.to, "entry");
  for (const endpoint of [from, to]) {
    if (endpoint.kind === "relation") {
      throw new Error("Relations connect entries, not other relations.");
    }
    if (isEngineRelation && !ENGINE_RELATION_KINDS.includes(endpoint.kind)) {
      throw new Error(
        `${type} connects things (materials, parts, designs); "${endpoint.name}" is a ${endpoint.kind}. ` +
          "Use your own label for anything else.",
      );
    }
    if (endpoint.retired) throw new Error(`"${endpoint.name}" is retired.`);
  }
  const out: RelationContent = {
    type,
    from: from.id,
    to: to.id,
    count: Math.round(numberInRange(obj.count ?? 1, 1, LIMITS.relationCount, "count")),
  };
  if (type === "grows_into") {
    if (
      from.kind !== "material" || to.kind !== "design" || !(to.content as DesignContent).habitat
    ) {
      throw new Error(
        "grows_into goes from a Material you plant (like a seed) to a Design with a habitat.",
      );
    }
    out.hours = numberInRange(obj.hours ?? 24, 0.1, LIMITS.growHours, "hours");
  } else if (type === "made_from") {
    if (from.kind !== "material" || to.kind !== "material") {
      throw new Error("made_from goes from the Material you craft to the Material it's made of.");
    }
    if (from.id === to.id) throw new Error("A Material can't be made from itself.");
    if (author !== NATURE && from.author === NATURE) {
      throw new Error(
        `"${from.name}" is nature's, and comes only from nature's recipes. Make your own ` +
          `Material (catalog_fork "${from.name}") and give that a recipe.`,
      );
    }
    if (author !== NATURE && out.count > LIMITS.recipeCount) {
      throw new Error(`A recipe makes at most ${LIMITS.recipeCount} from each ingredient.`);
    }
    if (obj.ingredients !== undefined) {
      if (!Array.isArray(obj.ingredients) || obj.ingredients.length > 4) {
        throw new Error("ingredients is a list of at most 4 {material, count} inputs.");
      }
      out.ingredients = obj.ingredients.map((raw, i) => {
        if (!isPlainObject(raw)) throw new Error(`ingredients[${i}] is {material, count}.`);
        onlyAllowedKeys(raw, ["material", "count"], `ingredients[${i}]`);
        const material = catalog.resolve(raw.material, "material");
        if (material.kind !== "material") {
          throw new Error(`ingredients[${i}].material must be a Material.`);
        }
        if (material.retired) throw new Error(`"${material.name}" is retired.`);
        return {
          material: material.name,
          count: Math.round(
            numberInRange(raw.count ?? 1, 1, LIMITS.relationCount, `ingredients[${i}].count`),
          ),
        };
      });
    }
    const visited = new Set<number>();
    const stack = [to.id];
    while (stack.length) {
      const id = stack.pop()!;
      if (id === from.id) {
        throw new Error(
          `"${to.name}" is already made (maybe through other recipes) from "${from.name}"; a ` +
            "recipe loop would make things out of nothing.",
        );
      }
      if (visited.has(id)) continue;
      visited.add(id);
      for (const { entry } of catalog.links(id, "made_from")) stack.push(entry.id);
    }
    if (author !== NATURE) {
      const refusal = recipeRefusal(catalog, { from: from.id, to: to.id, count: out.count });
      if (refusal) throw new Error(`That recipe would split worth too fine: ${refusal}.`);
    }
  } else if (type === "needs") {
    if (
      from.kind !== "material" || to.kind !== "design" || (to.content as DesignContent).habitat
    ) {
      throw new Error(
        "needs goes from a Material you craft to the Design of the workbench it's made at " +
          '(like "bread" needs "oven"); craft then works within 3 tiles of one.',
      );
    }
    if (author !== NATURE && from.author === NATURE) {
      throw new Error(`"${from.name}" is nature's; its recipes and workbenches are nature's too.`);
    }
  }
  if (type !== "grows_into" && obj.hours !== undefined) {
    throw new Error("hours is only for grows_into.");
  }
  return out;
}

export function validateCatalogContent(
  kind: Kind,
  raw: Record<string, unknown>,
  catalog: CatalogLookup,
  author: string,
): Content {
  switch (kind) {
    case "material":
      return validateMaterial(raw, author);
    case "part":
      return validatePart(raw);
    case "design":
      return validateDesign(raw, catalog);
    case "rule":
      return validateRule(raw, catalog);
    case "relation":
      return validateRelation(raw, catalog, author);
  }
}

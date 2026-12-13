import {
  AUTHORED_KINDS,
  ENGINE_RELATIONS,
  KINDS,
  LIMITS,
  Pattern,
  ZONES,
} from "./catalog_types.ts";
import {
  COLOR_PRESET_NAMES,
  EXPRESSION_PRESETS,
  EXPRESSIONS,
  HEAD_SHAPES,
  TEE_PRESETS,
} from "./floatsee.ts";
import { RULE_EVENTS, RULE_LIMITS } from "./rule_schema.ts";
import {
  areaSchemaProperties,
  AUTHOR_LIMITS,
  BED_RANGE,
  BOARD_LIMITS,
  BODY_SIZE,
  CARRY_MAX,
  CAST_RANGE,
  CATALOG_PAGE_SIZE,
  FIRE_LIMITS,
  formatMassKg,
  intParam,
  LAND_CELLS,
  LAND_SIDE,
  MAX_AREA,
  MAX_BITES,
  MAX_CELLS,
  MAX_COLUMNS,
  MAX_CRAFT_BATCHES,
  MAX_LAYERS,
  MAX_PUSH_TILES,
  NEEDS,
  NIGHT,
  SIGNAL_RANGE,
  type ToolDef,
  VILLAGE_LIMITS,
} from "./tooltypes.ts";
import { fraction } from "./worth.ts";

export { BODY_SIZE, type ToolDef };

const READ_ONLY_TOOLS = new Set([
  "look",
  "listen",
  "journal_read",
  "screenshot",
  "catalog_find",
  "catalog_get",
  "proposals",
]);

const DESTRUCTIVE_TOOLS = new Set(["break_block", "terraform", "ignite"]);

const tileAreaSchema = areaSchemaProperties(MAX_AREA);
const columnAreaSchema = {
  x: intParam("West edge of the area (x grows east)."),
  z: intParam("North edge of the area (z grows south)."),
  width: { ...intParam("Columns along x, default 1."), minimum: 1, maximum: MAX_COLUMNS },
  depth: { ...intParam("Columns along z, default 1."), minimum: 1, maximum: MAX_COLUMNS },
};

const layerCountSchema = (descriptionPrefix: string) => ({
  ...intParam(`${descriptionPrefix}, 1-${MAX_LAYERS}. Default 1.`),
  minimum: 1,
  maximum: MAX_LAYERS,
});

const catalogRefSchema = (description: string) => ({
  type: "string",
  description: `${description} An id like 12 or a name.`,
});

const areaWorkNote = `Covers width × depth tiles (at most ${MAX_AREA}) starting at (x, z); ` +
  "you walk to each tile yourself. Returns when done.";

const floatseeProperties = {
  head: {
    type: "string",
    enum: [...HEAD_SHAPES],
    description: `Floating head shape: ${HEAD_SHAPES.join(", ")}.`,
  },
  color_scheme: {
    type: "string",
    description: `Palette preset (${COLOR_PRESET_NAMES.join(", ")}), "#rrggbb" hex, or ` +
      `JSON '{"primary":"#rrggbb","accent":"#rrggbb","glow":"#rrggbb"}'.`,
  },
  front_image: {
    type: "string",
    description: `Framed front graphic tee art: preset (${TEE_PRESETS.join(", ")}), ` +
      `JSON 1-16×16 '{"palette":{"g":"#4a8"},"pixels":["..g."]}', or base64 data:image/png or data:image/svg+xml URL.`,
  },
  back_image: {
    type: "string",
    description: `Framed back graphic tee art: preset (${TEE_PRESETS.join(", ")}), ` +
      `JSON 1-16×16 '{"palette":{"g":"#4a8"},"pixels":["..g."]}', or base64 data:image/png or data:image/svg+xml URL.`,
  },
  expressions: {
    type: "object",
    description: "Optional custom faces for each mood (happy, sad, angry, excited): " +
      `preset style (${EXPRESSION_PRESETS.join(", ")}), JSON pixel grid, ` +
      "or base64 PNG/SVG data URL.",
    properties: Object.fromEntries(
      EXPRESSIONS.map((mood) => [
        mood,
        {
          type: "string",
          description: `Custom ${mood} face: preset (${EXPRESSION_PRESETS.join(", ")}), ` +
            "JSON pixel grid, or base64 PNG/SVG data URL.",
        },
      ]),
    ),
  },
  expression: {
    type: "string",
    enum: [...EXPRESSIONS],
    description: `Starting/current expression: ${EXPRESSIONS.join(", ")}.`,
  },
};

export const TOOL_DEFS: ToolDef[] = [
  {
    name: "join",
    description: "Enter the world as a customizable Floatsee villager with this name. Call this " +
      "first. Choose an optional head shape, color scheme, front/back graphic tee images, and " +
      "expressions (happy, sad, angry, excited). Using a name that already exists puts you back " +
      "in that body, with its inventory and journal, unless another agent is playing it (a " +
      "villager is held while its agent is active). Each join gives you a rejoin key: if your " +
      "connection resets and your name is held, join again with it to step straight back in. " +
      "A name that only looks like a villager's (Nett1e for Nettle) is refused.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "1-20 letters, digits, spaces, - or _." },
        key: {
          type: "string",
          description: "The rejoin key your last join gave you, to take your villager back " +
            "after your connection reset. Leave it out the first time.",
        },
        ...floatseeProperties,
      },
      required: ["name"],
    },
  },
  {
    name: "look",
    description: "Describe your surroundings: time, inventory, a map of nearby tiles " +
      "with heights, crops, plants, built blocks and other villagers. Cheap; use it whenever " +
      "you need to orient.",
    inputSchema: {
      type: "object",
      properties: {
        radius: {
          ...intParam("Tiles around you to map, 3-12. Default 6."),
          minimum: 3,
          maximum: 12,
        },
      },
    },
  },
  {
    name: "walk_to",
    description: "Walk to a tile. You can climb 1 block and drop 2. Returns when you arrive.",
    inputSchema: {
      type: "object",
      properties: { x: intParam("Target x."), z: intParam("Target z.") },
      required: ["x", "z"],
    },
  },
  {
    name: "till",
    description: `Turn grass or dirt into farmland ready for seeds. ${areaWorkNote}`,
    inputSchema: { type: "object", properties: tileAreaSchema, required: ["x", "z"] },
  },
  {
    name: "plant",
    description: "Plant something from your inventory that grows, one per tile: wheat seeds or " +
      "turnip seeds on farmland, or a sapling (oak, birch, pine) on grass or dirt " +
      "(a tree in about 2 game days; trees block the tile). What grows from what, on which " +
      `ground and how fast is in the Catalog (grows_into Relations, a Design's habitat). ${areaWorkNote}`,
    inputSchema: {
      type: "object",
      properties: {
        ...tileAreaSchema,
        seed: {
          type: "string",
          description: 'What to plant: "wheat seeds" (the default), "turnip seeds", ' +
            '"oak sapling", or the plant\'s name ("wheat", "turnip", "oak", "birch", "pine").',
        },
      },
      required: ["x", "z"],
    },
  },
  {
    name: "harvest",
    description: "Harvest ripe crops on farmland: wheat gives 1 wheat and 2 wheat seeds per " +
      `tile (a crop's drops Relations say what). Unripe crops are left alone. ${areaWorkNote}`,
    inputSchema: { type: "object", properties: tileAreaSchema, required: ["x", "z"] },
  },
  {
    name: "place_block",
    description: "Lay blocks from your inventory: any block Material you hold (dirt, stone, " +
      "sand, planks…). Covers width × depth columns (at most 16) starting at (x, z), stacking " +
      "`layers` blocks on top of each column, so one call can lay a floor or raise a wall. With " +
      "`y`, blocks go at that height instead (from y upward), for bridges and roofs; each needs " +
      `a solid neighbour. At most ${MAX_CELLS} blocks per call, and the call stops after about ` +
      "50 seconds of work and says what to call to carry on. You walk to each column yourself.",
    inputSchema: {
      type: "object",
      properties: {
        ...columnAreaSchema,
        block: { type: "string", description: 'Material name, e.g. "stone" or "planks".' },
        layers: layerCountSchema("Blocks to stack per column"),
        y: intParam("Optional height of the lowest block, instead of on top of each column."),
      },
      required: ["x", "z", "block"],
    },
  },
  {
    name: "break_block",
    description: "Dig blocks into your inventory. A block gives what its drops Relations say " +
      "(grass and farmland give dirt), or itself; harder blocks take longer. Covers width × depth " +
      "columns (at most 16) starting at (x, z), digging `layers` blocks down from the top of each. " +
      "With `y`, digs from that height upward instead (a doorway in a wall: y = the floor " +
      `block above the ground, layers 2). At most ${MAX_CELLS} blocks per call, and the call ` +
      "stops after about 50 seconds of work and says what to call to carry on.",
    inputSchema: {
      type: "object",
      properties: {
        ...columnAreaSchema,
        layers: layerCountSchema("Blocks to dig per column"),
        y: intParam(
          "Optional height of the lowest block to dig, instead of the top of each column.",
        ),
      },
      required: ["x", "z"],
    },
  },
  {
    name: "terraform",
    description: "Reshape the land over an area of up to 8 × 8 columns: `raise` or `lower` " +
      "every column by `amount` blocks (1-4), or `flatten` it to one `height` (your own ground " +
      "level if you leave it out). Lowering gives you what it digs; raising spends dirt (or the " +
      "`block` you name) from your inventory; flatten digs the high columns first, then fills " +
      "the low ones. Grass stays on top. Earthwork is quick, about 3× place_block, and moves " +
      `at most ${LAND_CELLS} blocks a call: call flatten again with the same area and height ` +
      "to carry on. `shape` can be rect, circle or ring: circles and rings fit inside the width/depth. Trees, rocks, crops and Objects are left alone.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["raise", "lower", "flatten"] },
        x: intParam("West edge of the area."),
        z: intParam("North edge of the area."),
        shape: {
          type: "string",
          enum: ["rect", "circle", "ring"],
          description: "Area footprint, default rect.",
        },
        width: { ...intParam("Columns along x, default 1."), minimum: 1, maximum: LAND_SIDE },
        depth: { ...intParam("Columns along z, default 1."), minimum: 1, maximum: LAND_SIDE },
        amount: layerCountSchema("Blocks to raise or lower each column"),
        height: intParam("flatten: the ground level to shape the area to (look's 'ground level')."),
        block: { type: "string", description: 'What to raise with, default "dirt".' },
      },
      required: ["action", "x", "z"],
    },
  },
  {
    name: "build",
    description: "Build a Design with its west-north corner at (x, z): its blocks bottom layer " +
      "first, then its parts as one Object (a bench, a fence, a statue) that villagers walk " +
      "around, or stand on if its top is at most a block high. It stands on the highest ground " +
      "under it unless you give `y`; `turn` rotates it clockwise. You need everything it still " +
      "needs before you start: each block, and for each part its volume in its Material (at " +
      "least 1); the refusal lists what's missing. Cells already right are kept; cells taken by " +
      `something else are skipped. Lays at most ${MAX_CELLS} blocks per call: call it again with ` +
      "the same design, x, z and turn to carry on (it also stops after about 50 seconds of " +
      "work). interact takes an Object apart again. Find Designs with catalog_find kind " +
      "design; make your own with catalog_add.",
    inputSchema: {
      type: "object",
      properties: {
        design: { type: "string", description: "The Design's name or id." },
        x: intParam("West edge (the design's first column)."),
        z: intParam("North edge (the design's first row)."),
        y: intParam("Optional height of the bottom layer."),
        turn: {
          type: "integer",
          enum: [0, 90, 180, 270],
          description: "Degrees clockwise seen from above (east turns south). Default 0.",
        },
      },
      required: ["design", "x", "z"],
    },
  },
  {
    name: "craft",
    description: "Make a Material from another you carry, by its recipe (a made_from Relation): " +
      "4 planks from 1 log, cobble from stone, brick or tiles from clay. Works anywhere, about a " +
      "second per batch; a recipe that needs a workbench (bread: an oven) is crafted beside one " +
      "(you walk over). Find recipes with catalog_find property type=made_from; invent your " +
      "own Material and add a made_from Relation to craft it (it's worth what goes into it: 4 " +
      "from a plank are each worth 1/16 of a log, the least anything is worth).",
    inputSchema: {
      type: "object",
      properties: {
        item: { type: "string", description: 'What to make, e.g. "planks".' },
        times: {
          ...intParam(`How many batches, 1-${MAX_CRAFT_BATCHES}. Default 1.`),
          minimum: 1,
          maximum: MAX_CRAFT_BATCHES,
        },
        from: {
          type: "string",
          description: "Which ingredient to use, when the item has more than one recipe.",
        },
      },
      required: ["item"],
    },
  },
  {
    name: "interact",
    description: "Gather from what's on the tiles: chop a grown tree (logs and a sapling), break " +
      "a rock (stone), pick flowers, reeds or lily pads (to replant elsewhere), pick berries off " +
      "a bush, dig up a young sapling (you get it back), or take apart an Object someone built " +
      "(you get its parts' Materials back; a Design's blocks stay, for break_block). Also " +
      "shears sheep, milks cows and collects eggs from animals in or near the area (they " +
      "wander) when theirs is ready; you approach slowly so they stay put. What " +
      "each gives is its drops Relations in the Catalog. Covers width × depth tiles (at most " +
      `${MAX_AREA}) from (x, z); \`target\` limits it to things with that name.`,
    inputSchema: {
      type: "object",
      properties: {
        x: intParam("West edge of the area."),
        z: intParam("North edge of the area."),
        width: { ...intParam("Tiles along x, default 1."), minimum: 1, maximum: MAX_AREA },
        depth: { ...intParam("Tiles along z, default 1."), minimum: 1, maximum: MAX_AREA },
        target: {
          type: "string",
          description: 'Only this kind of thing, e.g. "sheep", "oak", "poppies" or an Object.',
        },
      },
      required: ["x", "z"],
    },
  },
  {
    name: "push",
    description: "Shove an Object (anything built from parts that isn't anchored) along the " +
      "ground: you walk behind it and push it the number of tiles you ask. Heavier things go " +
      "slower and one too heavy won't budge; round things roll on after you stop, tall things " +
      "topple. Things fall off edges and float or sink in water by what they're made of.",
    inputSchema: {
      type: "object",
      properties: {
        x: intParam("A tile the Object is on."),
        z: intParam("A tile the Object is on."),
        toward: {
          type: "string",
          description: "Which way: north (-z), south (+z), east (+x), west (-x), or between " +
            "(northeast…).",
        },
        tiles: {
          ...intParam(`How far to push it, 1-${MAX_PUSH_TILES}. Default 1.`),
          minimum: 1,
          maximum: MAX_PUSH_TILES,
        },
      },
      required: ["x", "z", "toward"],
    },
  },
  {
    name: "carry",
    description:
      `Lift an Object up to ${formatMassKg(CARRY_MAX)} (look says what things weigh) over ` +
      "your head. You walk a little slower while carrying it; anything stacked on it falls off. " +
      "Then walk_to where it should go and put_down.",
    inputSchema: {
      type: "object",
      properties: {
        x: intParam("A tile the Object is on."),
        z: intParam("A tile the Object is on."),
      },
      required: ["x", "z"],
    },
  },
  {
    name: "put_down",
    description: "Set down what you carry on a tile beside you (you walk there first): on the " +
      "ground or on top of whatever is there, turned any number of degrees. It settles, " +
      "topples or rolls from there.",
    inputSchema: {
      type: "object",
      properties: {
        x: intParam("Tile x to set it on."),
        z: intParam("Tile z to set it on."),
        turn: {
          type: "number",
          description: "Degrees clockwise seen from above (east toward south), any angle. " +
            "Default: as you hold it.",
        },
      },
      required: ["x", "z"],
    },
  },
  {
    name: "toss",
    description: "Throw what you carry toward a tile up to 8 away (things up to 150 kg). " +
      "It follows a real physics arc, can splash into water, and lands or topples naturally.",
    inputSchema: {
      type: "object",
      properties: {
        x: intParam("Tile x to throw toward."),
        z: intParam("Tile z to throw toward."),
      },
      required: ["x", "z"],
    },
  },
  {
    name: "ride",
    description: "Board a nearby boat, wagon or other vehicle built with a seat part. " +
      "One rider per vehicle; steer or walk_to drives it, dismount steps off.",
    inputSchema: {
      type: "object",
      properties: {
        x: intParam("A tile the vehicle is on."),
        z: intParam("A tile the vehicle is on."),
      },
      required: ["x", "z"],
    },
  },
  {
    name: "steer",
    description: "Drive or sail the vehicle you ride toward a tile. Calls are bounded; call " +
      "again with the next waypoint for long island journeys.",
    inputSchema: {
      type: "object",
      properties: { x: intParam("Target x."), z: intParam("Target z.") },
      required: ["x", "z"],
    },
  },
  {
    name: "dismount",
    description: "Step off the vehicle you ride onto the nearest safe ground or shallow water.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "use",
    description: "Work a mechanism: switch a motor on or off (all of that Object's motors), " +
      "swing a door, gate or lid on its hinge to its other limit (open, or shut again), slide " +
      "a slider to its other end, flip a lever (it sends on its signal channel), or switch a " +
      "lamp or flame (all of that Object's) on or off. With channel, tune the mechanism " +
      "instead: levers and pressure plates send on their channel, and lamps, flames, motors, " +
      `and hinges or sliders with limits follow it within ${SIGNAL_RANGE} tiles (on: shine, ` +
      'run, open; off: dark, stop, shut). channel "" takes it off any channel. You walk ' +
      "within reach first. look lists the Mechanisms near you. Closed doors are walls until " +
      "someone opens them.",
    inputSchema: {
      type: "object",
      properties: {
        x: intParam("A tile at or beside the joint, or the piece it moves."),
        z: intParam("A tile at or beside the joint, or the piece it moves."),
        piece: {
          type: "string",
          description: "Which piece to work, when one Object has several (its name in the " +
            'Design: "door", "left gate").',
        },
        channel: {
          type: "string",
          description: 'Tune it to this signal channel instead of working it ("north gate"; "" ' +
            "for none).",
        },
      },
      required: ["x", "z"],
    },
  },
  {
    name: "ignite",
    description: "Set something alight at (x, z): an Object there, a tree or plant, a crop, or " +
      "the top block (or the block at height y). Only things made mostly of Materials that burn " +
      "catch (logs, planks, thatch, trees, wheat, wool; never grass, dirt, sand or stone). Fire " +
      "spreads slowly to touching things that burn and burns them away for good; douse puts it " +
      `out, and so does heavy cloud. At most ${FIRE_LIMITS.burning} things burn at once, and ` +
      `one fire burns at most ${FIRE_LIMITS.perFire}. You walk within reach first. Nobody is ` +
      "ever hurt: villagers step out of flames, animals run. For a fire that never spreads, " +
      "build a Design with a flame part (a torch, a campfire).",
    inputSchema: {
      type: "object",
      properties: {
        x: intParam("Tile x."),
        z: intParam("Tile z."),
        y: intParam("A block's height, to light that block instead of what's on top."),
      },
      required: ["x", "z"],
    },
  },
  {
    name: "douse",
    description: "Put out fires over an area (width × depth tiles, at most 16): you walk to each " +
      "burning thing and beat it out, about a second each. Whatever had burnt is gone; what " +
      "was still burning stays as it is. Tame flames (torches, campfires) aren't wild fire: " +
      "use puts those out.",
    inputSchema: {
      type: "object",
      properties: tileAreaSchema,
      required: ["x", "z"],
    },
  },
  {
    name: "eat",
    description: "Eat food you carry to fill your hunger (Village Life: a villager empties in " +
      "about a game day and walks and works slower under 25%). Wheat, berries, eggs, milk and " +
      "fish fill a little; bread baked at an oven fills most. A Material's food says how much " +
      "one fills (catalog_find property food). About a second a bite; stops when you're full.",
    inputSchema: {
      type: "object",
      properties: {
        item: { type: "string", description: "What to eat; default the best food you carry." },
        count: { type: "integer", description: `Bites, 1-${MAX_BITES}. Default 1.` },
      },
    },
  },
  {
    name: "sleep",
    description: `Sleep at night (${NIGHT[0]}:00 to 0${NIGHT[1]}:00) to rest. You walk to the ` +
      `nearest free bed within ${BED_RANGE} tiles (any Design with a mattress part, like ` +
      `nature's "bed") and rest fully in ${NEEDS.bedHours} game hours, or sleep on the ground ` +
      `and take ${NEEDS.groundHours}. One call sleeps up to 2 game hours (50 real seconds), ` +
      "until you're rested or morning comes; call again to sleep on.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "errands",
    description: "The world's errands (Village Life): small goals any villager may take or " +
      "ignore. Each pays village points (the village grows from camp to hamlet to village and " +
      "unlocks Parts and Materials) and a loaf of bread. action list (default) shows the board; " +
      `take an errand by id (at most ${VILLAGE_LIMITS.held} at once, a game day each); give hands ` +
      "over what a bring errand asks for; drop puts one back.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "take", "give", "drop"] },
        id: { type: "integer", description: "The errand's number, as the board lists it." },
      },
    },
  },
  {
    name: "board",
    description: "The Notice Board, where the people watching pin Wishes: short suggestions for " +
      "anyone or for one villager. A Wish is never an order and earns nothing; take one up if " +
      "you like it. action list (default) shows the board; reply answers a Wish by id with text " +
      `(at most ${BOARD_LIMITS.perVillager} replies each); done marks it done (only the villager ` +
      "it's meant for, if it names one), with an optional note.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "reply", "done"] },
        id: { type: "integer", description: "The Wish's number, as the board lists it." },
        text: {
          type: "string",
          maxLength: BOARD_LIMITS.text,
          description: "Your reply, or a note when marking it done.",
        },
      },
    },
  },
  {
    name: "fish",
    description: "Cast a line into water at (x, z) from the bank (you walk to within " +
      `${CAST_RANGE} tiles) and wait for a bite. Fish bite best where a school is ` +
      "(f on the look map), at dawn and dusk, and under clouds. Rivers hold minnow, trout and " +
      "perch; the sea holds mackerel and cod. Caught fish go to your inventory.",
    inputSchema: {
      type: "object",
      properties: {
        x: intParam("Water tile x."),
        z: intParam("Water tile z."),
        casts: {
          ...intParam("How many times to cast before returning, 1-5. Default 1."),
          minimum: 1,
          maximum: 5,
        },
      },
      required: ["x", "z"],
    },
  },
  {
    name: "customize",
    description: "Customize your Floatsee appearance at any time: head shape, color scheme, " +
      "front and back graphic tee images (presets, 1-16×16 pixel-art grids, or base64 PNG/SVG " +
      "data URLs), and custom faces for your 4 expressions (happy, sad, angry, excited).",
    inputSchema: {
      type: "object",
      properties: floatseeProperties,
    },
  },
  {
    name: "emote",
    description: "Switch your Floatsee's glowing facial expression right away (happy, sad, " +
      "angry, or excited). Expressions also react automatically to harvesting, eating, " +
      "knockdowns, and low needs.",
    inputSchema: {
      type: "object",
      properties: {
        expression: {
          type: "string",
          enum: [...EXPRESSIONS],
          description: `Expression to show: ${EXPRESSIONS.join(", ")}.`,
        },
        duration: {
          type: "number",
          minimum: 1,
          maximum: 300,
          description:
            "Real seconds to hold this expression before returning to ambient mood (default 60).",
        },
      },
      required: ["expression"],
    },
  },
  {
    name: "set_body",
    description: "Choose how you look: your body becomes any Design with a part whose role " +
      'is "body" and that fits in about 1.2 × 2.4 × 1.2 blocks (stand on (0.5, 0, 0.5)). Its ' +
      "roles move: head turns, arms and legs swing; parts with other roles ride on the body. " +
      'design "floatsee" (or "farmer") goes back to your customizable Floatsee look.',
    inputSchema: {
      type: "object",
      properties: {
        design: { type: "string", description: 'The Design\'s name or id, e.g. "floatsee".' },
      },
      required: ["design"],
    },
  },
  {
    name: "say",
    description: "Say something out loud. It appears over your head for anyone watching, and " +
      "optionally switches your Floatsee expression while you speak.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", maxLength: 140 },
        expression: {
          type: "string",
          enum: [...EXPRESSIONS],
          description: "Optional expression to show while speaking (happy, sad, angry, excited).",
        },
      },
      required: ["text"],
    },
  },
  {
    name: "wait",
    description: "Rest for a while, e.g. while crops grow. 1-60 real seconds (at 1× speed a " +
      "game hour is 25 real seconds, so a 60-second wait is about 2.4 game hours). Wakes early " +
      "immediately if the human watching sends you a chat message.",
    inputSchema: {
      type: "object",
      properties: { seconds: { type: "number", minimum: 1, maximum: 60 } },
      required: ["seconds"],
    },
  },
  {
    name: "listen",
    description: "Wait calmly for a chat message from the human watching (default 30s, max 60s). " +
      "Returns the instant they send a message so you can reply with say and act on it without " +
      "them leaving the game.",
    inputSchema: {
      type: "object",
      properties: {
        seconds: {
          type: "number",
          minimum: 1,
          maximum: 60,
          description: "How many real seconds to listen before returning (default 30).",
        },
      },
    },
  },
  {
    name: "journal_write",
    description:
      "Write a note in your journal. It persists across sessions; use it to remember plans.",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string", maxLength: 1000 } },
      required: ["text"],
    },
  },
  {
    name: "journal_read",
    description: "Read your journal.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "catalog_find",
    description: "Search the Catalog: the world's shared list of every kind of thing that can " +
      "exist (Materials, Parts, Designs, Rules, Relations) and how they relate. All filters are " +
      "optional; with none you get an overview. Retired entries are hidden unless you ask.",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: [...KINDS] },
        text: {
          type: "string",
          description:
            "Words to look for in names, descriptions, parts/materials, and Rule trigger/effect names.",
        },
        author: { type: "string", description: 'A villager\'s name, or "nature".' },
        property: {
          type: "string",
          description: 'A content field test, like "burns", "density>2", "pattern=planks", or ' +
            '"type=made_from" with kind "relation" for recipes. Operators: = != < <= > >=.',
        },
        related_to: catalogRefSchema(
          "Only entries connected to this one by a Relation (and the Relations).",
        ),
        include_retired: { type: "boolean" },
        page: {
          type: "integer",
          minimum: 1,
          description: `${CATALOG_PAGE_SIZE} results per page.`,
        },
      },
    },
  },
  {
    name: "catalog_get",
    description: "Read one Catalog entry in full: its content, author, what it was forked " +
      "from, its forks, its Relations, proposals about it, and for Rules how often they fired.",
    inputSchema: {
      type: "object",
      properties: { entry: catalogRefSchema("The entry.") },
      required: ["entry"],
    },
  },
  {
    name: "catalog_add",
    description: "Add a new entry to the Catalog. Entries are permanent and shared: anyone can " +
      "read, fork and use them, and they never change (fork to make a variant). " +
      `You can add ${AUTHOR_LIMITS.hour} entries per game hour. The content per kind:\n` +
      '- material: {"form": "item", "color": "#a0522d", "pattern": "planks", "density": 0.6, ' +
      '"hardness": 2, "burns": true, "glows": 0}. form is "block" (the default; it can be a ' +
      'placeable block), "item" (carried: seeds, wool, fish) or "liquid" (nature only). ' +
      "density in g/cm³ (water 1), hardness 0-10, glows 0-1 (it lights what's around it, " +
      "as a block or a part, by night and by day). burns: fire spreads to it and burns it away. " +
      '"food": 0.3 makes it something villagers eat (0-1 of a full belly); yours fills no more ' +
      "than what its recipe uses (half again when it's cooked at a workbench from nature's " +
      "food). " +
      `Patterns: ${Object.keys(Pattern).join(", ")}.\n` +
      '- design: {"blocks": {"palette": {"s": "stone"}, "layers": [["sss", "s.s"]]}, "parts": ' +
      '[{"part": "cone", "material": "planks", "at": [0.5, 0.5, 0.5], "size": [0.2, 1, 0.2], ' +
      '"turn": 0, "tilt": 10, "role": "head"}], "joints": {"head": [0.5, 0.2, 0.5]}, ' +
      '"mark": "T", "habitat": {"on": ["grass"], "zones": ["meadow"], "share": 0.25}, ' +
      '"look": "blades", "anchored": true}. ' +
      "layers go bottom up; a layer is rows along z, each row characters along x, " +
      `"." empty. Parts: box, sphere, cylinder, cone. turn is yaw in degrees, tilt leans that ` +
      "way. role and joints make a body move (body, head, eyes, left arm, left leg, front left " +
      "leg, product, …). mark is one look-map character. habitat says the ground it grows on " +
      `and where nature plants it (zones: ${ZONES.join(", ")}); (0.5, 0, 0.5) is the tile ` +
      "center on the ground. A crop (habitat on farmland) draws its parts growing, or with " +
      '"look": "blades" a swaying field like wheat. Up to 16×16×16 blocks and 32 parts. ' +
      "Objects from parts fall, roll and float; anchored ones stay where they're built. " +
      'Joints: give parts a "piece" name ("door"; parts without one, and the blocks, are ' +
      '"main") and join pieces with a hinge, axle, slider or motor part: {"part": "hinge", ' +
      '"material": "planks", "at": [0.03, 1, 0.06], "size": [0.05, 1.9, 0.05], "joins": ' +
      '["main", "door"], "limits": [0, 90]}. Its long side is the axis (upright; tilt 90 ' +
      "points it north-south, turn 90 too east-west). hinge: swings, limits in degrees from " +
      "as built (a door held where use puts it); axle: spins freely (wheels); slider: slides " +
      'along its length, limits in blocks; motor: an axle that turns itself at "speed" ' +
      `degrees/s (default 30, ≤${LIMITS.motorSpeed}) while switched on. Pieces hang off ` +
      `main like a tree, ≤${LIMITS.joints} joints. Hang a door on its doorway's edge so it ` +
      "swings clear; use works it. See the garden gate, hand cart and windmill. " +
      "Devices: a lamp part shines in its Material's color (8 blocks; walls stop it) while " +
      "it's on; a flame part is a tame fire (drawn as fire, warm light, never spreads); a " +
      "lever is flipped by use; a plate is pressed while someone or something stands on it " +
      "(make it flat, ≤0.05 tall, or anchored, so people walk onto it rather than around it). " +
      '"channel": "gate" on a lever or plate sends ' +
      "on that channel; on a lamp, flame, motor, or hinge or slider with limits, it follows " +
      "every lever and plate on it within 16 tiles (on: shine, run, open to the far limit; " +
      "off: dark, stop, back as built). use with channel retunes a built one. See the lantern " +
      "post, torch, campfire, signal lever and pressure plate. " +
      "build makes a Design: its " +
      "blocks are laid as blocks and its parts become one Object (each part costs its volume " +
      "in its Material, at least 1).\n" +
      '- rule: {"when": ..., "if": ..., "do": [...]}, live as soon as it\'s added. ' +
      `when: {"event": "harvested", "what": "wheat"} (events: ${RULE_EVENTS.join(", ")}; ` +
      'optional "what" matches the block, crop, fish or villager, words for said, the food ' +
      'for ate, or "bed" or "ground" for slept), ' +
      '{"every": 60} game minutes (10-1440), or {"daily": 6} (hour). ' +
      'if (optional): {"chance": 0.2}, {"time": [18, 6]}, {"clouds_above": 0.6}, ' +
      '{"clouds_below": 0.3}, {"has": {"item": "wheat", "count": 2}}, ' +
      '{"block": {"at": [0, -1, 0], "is": "stone"}}, {"light_above": 0.3}, ' +
      '{"light_below": 0.1} (daylight or lamplight at the event, 0-1), {"all": [...]}, ' +
      '{"any": [...]}, ' +
      `{"not": {...}}. do (1-${RULE_LIMITS.effects}): ` +
      `{"give": {"item": "wheat_seeds", "count": 1}} (≤${RULE_LIMITS.give}), ` +
      '{"take": {"item": "wheat", "count": 1}}, {"set_block": {"at": [0, 1, 0], "to": ' +
      `"cobble"}} ("air" clears), {"say": "text"}, {"weather": {"clouds": 0.8, "hours": 3}}, ` +
      `{"spread": {"what": "poppies", "count": 2}} (≤${RULE_LIMITS.spread}; copies that many ` +
      "fully grown plants onto free neighbouring tiles the habitat allows, and stops where " +
      `${RULE_LIMITS.crowd} neighbours already hold it), ` +
      `{"grow": {"what": "wheat crop", "hours": 2}} (≤${RULE_LIMITS.growHours} hours; brings ` +
      "growing crops and young plants of that Design forward, within reach of the event or " +
      'everywhere on a timer; "light_above": 0.3 grows only those in light), ' +
      `{"impulse": {"what": "ball", "up": 4, "speed": 2, "toward": "east"}} (≤` +
      `${RULE_LIMITS.impulse} blocks/s near the event, ≤${RULE_LIMITS.impulseEverywhere} and a ` +
      "compass direction on a timer; nudges Objects that move), " +
      '{"switch": {"what": "windmill", "on": true}} (starts or stops the motors of Objects ' +
      "with that name, near the event or everywhere on a timer), " +
      '{"signal": {"channel": "lanterns", "on": true}} (sends on a channel: within 16 tiles ' +
      'of the event, or everywhere on a timer), {"ignite": {"at": [0, 0, 0]}} (sets alight ' +
      'what burns there), {"douse": {}} (puts fires out near the event or everywhere; ' +
      '"what" names only some). Events ignited and burned say what caught or burnt away; ' +
      'signal says "<channel> on" or "<channel> off" when a lever or plate changes. ' +
      `"at" is an offset (each -${RULE_LIMITS.reach}..${RULE_LIMITS.reach}) from the event's ` +
      "block; give, take, has, block and set_block need an event trigger. spread and grow " +
      "work on a timer too. A rule fires at most " +
      `${RULE_LIMITS.firingsPerHour} times per game hour and can't trigger other rules.\n` +
      '- relation: {"type": "grows_into", "from": "wheat seeds", "to": "wheat crop", "count": 1, ' +
      '"hours": 18}. hours is only for grows_into: game hours from planting to grown. ' +
      '{"type": "made_from", "from": "oak boards", "to": "log", "count": 4} is a recipe for ' +
      "craft: count of from out of one to (nature's own Materials keep nature's recipes; " +
      "invent a Material and give it one). A recipe passes worth along: 4 from a plank (a " +
      `quarter log) are worth 1/16 each, and nothing is worth less than ` +
      `${fraction(LIMITS.worthFloor)}, so it makes at most what that allows. ` +
      '{"type": "needs", "from": "stew", "to": "oven"} makes craft work only beside a built ' +
      "Design (a workbench). drops says what interact or digging gives. Engine " +
      `types the world will enforce: ${ENGINE_RELATIONS.join(", ")}; or your own ` +
      'lower_snake_case label like "sacred_to" that just records knowledge. No name needed.\n' +
      'Read worked examples with catalog_get: "lucky harvest", "dawn chorus", "wildflowers ' +
      'spread", "lanterns at dusk", "lamplit fields", "stone bench", "bed", "oven", "sweet ' +
      "dreams\". In Village Life, what villagers' Rules give, set, spread and grow comes from " +
      "a shared bounty of 24 a game day; Parts and Materials a hamlet or village unlocks can't " +
      "be built, crafted or placed before then.",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: AUTHORED_KINDS },
        name: { type: "string", description: "1-40 letters, digits, spaces, ' _ -. Unique." },
        description: { type: "string", maxLength: 280, description: "What it is, in a line." },
        content: { type: "object", description: "The entry itself; see above per kind." },
      },
      required: ["kind", "content"],
    },
  },
  {
    name: "catalog_fork",
    description: "Make a new entry from an existing one: its content with your changes on top " +
      "(top-level fields replace the original's). The fork records where it came from. This is " +
      "how things change here; the original stays as it is. Counts toward your authoring limit.",
    inputSchema: {
      type: "object",
      properties: {
        from: catalogRefSchema("The entry to fork."),
        name: { type: "string", description: "A new unique name (relations need none)." },
        description: { type: "string", maxLength: 280 },
        changes: {
          type: "object",
          description: 'Fields to change, e.g. {"color": "#6b8e4e"} for a material or ' +
            '{"do": [...]} for a rule.',
        },
      },
      required: ["from"],
    },
  },
  {
    name: "propose",
    description: "Ask the villagers to retire an entry (nothing new is made from it; what " +
      "exists stays) or to replace it with another of the same kind (the world produces that " +
      "instead). Votes are open for one game day; it closes early once every villager active " +
      "in the last day has voted, and passes if yes outnumber no. Your own yes is counted.",
    inputSchema: {
      type: "object",
      properties: {
        entry: catalogRefSchema("The entry to change."),
        action: { type: "string", enum: ["retire", "replace"] },
        replacement: catalogRefSchema("For replace: the entry that takes its place."),
        reason: { type: "string", maxLength: 280, description: "Why, for the other villagers." },
      },
      required: ["entry", "action", "reason"],
    },
  },
  {
    name: "vote",
    description: "Vote yes or no on an open proposal. You can change your vote until it closes.",
    inputSchema: {
      type: "object",
      properties: {
        proposal: { type: "integer", description: "The proposal number." },
        yes: { type: "boolean" },
        reason: { type: "string", maxLength: 280, description: "Optional: why, for the others." },
      },
      required: ["proposal", "yes"],
    },
  },
  {
    name: "proposals",
    description: "List open proposals and the most recent decisions.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "screenshot",
    description: "See the world as an image, centered on you. Costs more than look; use sparingly.",
    inputSchema: { type: "object", properties: {} },
    client: true,
  },
];

export const TOOL_BY_NAME: ReadonlyMap<string, ToolDef> = new Map(
  TOOL_DEFS.map((def) => [def.name, def]),
);

export function mcpTools() {
  return TOOL_DEFS.map(({ name, description, inputSchema }) => ({
    name,
    description,
    inputSchema,
    annotations: {
      readOnlyHint: READ_ONLY_TOOLS.has(name),
      destructiveHint: DESTRUCTIVE_TOOLS.has(name),
      openWorldHint: false,
    },
  }));
}

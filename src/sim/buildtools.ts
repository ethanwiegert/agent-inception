import { BLOCK_BUILD_HANDLERS, MAX_CELLS } from "./build_blocks.ts";
import { DESIGN_BUILD_HANDLERS } from "./build_design.ts";
import type { Handler } from "./jobs.ts";

export { MAX_CELLS };

export const BUILD_HANDLERS: Record<string, Handler> = {
  ...BLOCK_BUILD_HANDLERS,
  ...DESIGN_BUILD_HANDLERS,
};

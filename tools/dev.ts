import { createBridge } from "./bridge.ts";
import { BUNDLE_ENTRYPOINTS, GAME_PORT, serve } from "./serve.ts";

new Deno.Command(Deno.execPath(), {
  args: [
    "bundle",
    "--watch",
    "--platform=browser",
    "--sourcemap=linked",
    "--outdir",
    "dist",
    ...BUNDLE_ENTRYPOINTS,
  ],
}).spawn();

const bridge = createBridge();
serve(GAME_PORT, bridge.route);
console.log(
  `agent-inception: game http://localhost:${GAME_PORT}  ·  MCP http://localhost:${GAME_PORT}/mcp`,
);

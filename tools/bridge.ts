import {
  checkSocketUpgrade,
  LOCAL,
  PAIRED_CLOSED_TEXT,
  parseRoomRoute,
  Room,
  type Socket,
} from "../relay/core.ts";
import { mcpTools } from "../src/sim/tooldefs.ts";

const LOCAL_TOOLS = mcpTools();

export function createBridge() {
  const rooms = new Map<string, Room>();
  const getRoom = (code: string) => {
    let existing = rooms.get(code);
    if (!existing) {
      existing = new Room({
        code,
        tools: code === LOCAL ? LOCAL_TOOLS : undefined,
        closedText: code === LOCAL ? undefined : PAIRED_CLOSED_TEXT,
      });
      rooms.set(code, existing);
    }
    return existing;
  };

  function route(req: Request): Response | Promise<Response> | undefined {
    const { pathname } = new URL(req.url);
    if (pathname === "/mcp") return getRoom(LOCAL).handleMcp(req);
    if (pathname === "/bridge") return upgradeTabSocket(req, getRoom(LOCAL));
    const parsed = parseRoomRoute(pathname);
    if (!parsed) return undefined;
    if (!parsed.valid) return new Response("no such world", { status: 404 });
    return parsed.kind === "mcp"
      ? getRoom(parsed.code).handleMcp(req)
      : upgradeTabSocket(req, getRoom(parsed.code));
  }

  function upgradeTabSocket(req: Request, room: Room): Response {
    const rejected = checkSocketUpgrade(req);
    if (rejected) return rejected;
    const { socket, response } = Deno.upgradeWebSocket(req);
    const wrapped: Socket = socket;
    socket.onmessage = async (e) => {
      if (typeof e.data !== "string") return;
      if (await room.message(wrapped, e.data)) {
        console.log(`bridge: game tab connected (${room.options.code})`);
      }
    };
    socket.onclose = () => {
      const wasOpen = room.open;
      room.closed(wrapped);
      if (wasOpen && !room.open) {
        console.log(`bridge: game tab disconnected (${room.options.code})`);
      }
    };
    return response;
  }

  return { route, room: getRoom };
}

if (import.meta.main) {
  const port = Number(Deno.env.get("PORT") ?? 7777);
  const bridge = createBridge();
  Deno.serve(
    { port, hostname: "127.0.0.1" },
    (req) => bridge.route(req) ?? new Response("agent-inception bridge", { status: 404 }),
  );
  console.log(
    `MCP bridge on http://127.0.0.1:${port}/mcp, game socket at ws://127.0.0.1:${port}/bridge`,
  );
}

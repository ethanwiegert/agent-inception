import {
  allowedOrigins,
  checkSocketUpgrade,
  PAIRED_CLOSED_TEXT,
  parseRoomRoute,
  POLICY,
  Room,
  type Socket,
  type Tool,
} from "./core.ts";
import {
  HOME_HEADERS,
  MARKDOWN_PAGE,
  MARKDOWN_TYPE,
  noWorldText,
  SITE_HEADERS,
  SITE_PAGES,
  siteOrigin,
  wantsMarkdown,
  withOrigin,
} from "./site.ts";

interface DurableObjectState {
  acceptWebSocket(ws: WebSocket): void;
  getWebSockets(): WebSocket[];
  storage: {
    get<T>(key: string): Promise<T | undefined>;
    put(key: string, value: unknown): Promise<void>;
  };
}
interface DurableObjectNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(req: Request): Promise<Response> };
}
interface Env {
  ROOMS: DurableObjectNamespace;
  ASSETS: { fetch(req: Request): Promise<Response> };
  SITE_URL?: string;
}
type Attached = WebSocket & {
  serializeAttachment(v: unknown): void;
  deserializeAttachment(): unknown;
};
declare const WebSocketPair: { new (): { 0: WebSocket; 1: WebSocket } };

const MAX_WAITING_SOCKETS = 4;

export default {
  fetch(req: Request, env: Env): Promise<Response> | Response {
    const url = new URL(req.url);
    if (SITE_PAGES.includes(url.pathname)) return sitePage(req, env);
    if (/^\/mcp\/?$/.test(url.pathname)) return noWorld(req, env);
    const route = parseRoomRoute(url.pathname);
    if (!route) return env.ASSETS.fetch(req);
    if (!route.valid) {
      return route.kind === "mcp"
        ? noWorld(req, env)
        : new Response("no such world", { status: 404 });
    }
    return env.ROOMS.get(env.ROOMS.idFromName(route.code)).fetch(req);
  },
};

function noWorld(req: Request, env: Env): Response {
  return new Response(noWorldText(siteOrigin(req.url, env.SITE_URL)), {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

async function sitePage(req: Request, env: Env): Promise<Response> {
  const head = req.method === "HEAD";
  const home = new URL(req.url).pathname === "/";
  const markdown = home && (head || req.method === "GET") &&
    wantsMarkdown(req.headers.get("accept"));
  const asset = markdown
    ? new Request(new URL(MARKDOWN_PAGE, req.url), { headers: req.headers })
    : head
    ? new Request(req, { method: "GET" })
    : req;
  const res = await env.ASSETS.fetch(asset);
  if (res.status !== 200) return res;
  const text = withOrigin(await res.text(), siteOrigin(req.url, env.SITE_URL));
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  headers.delete("etag");
  for (const [name, value] of Object.entries(SITE_HEADERS)) headers.set(name, value);
  if (home) {
    for (const [name, value] of Object.entries(HOME_HEADERS)) headers.append(name, value);
  }
  if (markdown) headers.set("content-type", MARKDOWN_TYPE);
  return new Response(head ? null : text, { status: 200, headers });
}

interface SocketTag {
  code: string;
  tab: boolean;
}

export class RoomObject {
  private room: Room | null = null;

  constructor(private state: DurableObjectState) {}

  private getRoom(code: string, origin: string | null): Room {
    if (this.room) return this.room;
    const storage = this.state.storage;
    const room = new Room({
      code,
      origins: origin ? allowedOrigins(origin) : [],
      closedText: PAIRED_CLOSED_TEXT,
      saveTools: (tools) => storage.put("tools", tools),
      loadTools: () => storage.get<Tool[]>("tools"),
    });
    const tab = this.state.getWebSockets().find((ws) => readTag(ws)?.tab);
    if (tab) room.restore(tab as Socket);
    return this.room = room;
  }

  fetch(req: Request): Promise<Response> | Response {
    const url = new URL(req.url);
    const [, kind, code] = url.pathname.split("/");
    const room = this.getRoom(code, url.origin);
    const origins = allowedOrigins(url.origin);
    room.options.origins = origins;
    if (kind === "mcp") return room.handleMcp(req);
    const rejected = checkSocketUpgrade(req, origins);
    if (rejected) return rejected;
    const waiting = this.state.getWebSockets().filter((ws) => !readTag(ws)?.tab);
    for (const ws of waiting.slice(0, Math.max(0, waiting.length - MAX_WAITING_SOCKETS + 1))) {
      try {
        ws.close(POLICY, "too many sockets waiting");
      } catch {
        void 0;
      }
    }
    const pair = new WebSocketPair();
    this.state.acceptWebSocket(pair[1]);
    (pair[1] as Attached).serializeAttachment({ code, tab: false } satisfies SocketTag);
    return new Response(null, {
      status: 101,
      headers: { "cross-origin-resource-policy": "cross-origin" },
      webSocket: pair[0],
    } as ResponseInit);
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    const tag = readTag(ws);
    if (typeof data !== "string" || !tag) return;
    const room = this.getRoom(tag.code, null);
    if (await room.message(ws as Socket, data)) {
      for (const other of this.state.getWebSockets()) {
        const otherTag = readTag(other);
        if (otherTag) {
          (other as Attached).serializeAttachment({ ...otherTag, tab: other === ws });
        }
      }
    }
  }

  webSocketClose(ws: WebSocket) {
    this.room?.closed(ws as Socket);
  }

  webSocketError(ws: WebSocket) {
    this.room?.closed(ws as Socket);
  }
}

function readTag(ws: WebSocket): SocketTag | null {
  const tag = (ws as Attached).deserializeAttachment() as SocketTag | null;
  return tag && typeof tag.code === "string" ? tag : null;
}

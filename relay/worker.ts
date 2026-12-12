import {
  allowedOrigins,
  checkSocketUpgrade,
  makeSessionForCode,
  newSecret,
  originAllowed,
  PAIRED_CLOSED_TEXT,
  pairingCode,
  parseRoomRoute,
  POLICY,
  Room,
  sessionRoomCode,
  type Socket,
  type Tool,
  watchUrl,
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
import { mcpTools } from "../src/sim/tooldefs.ts";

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
const MAX_FORWARDS = 32;
const GRACE_WAIT_MS = 6000;
const HDR_SITE_ORIGIN = "x-ai-site-origin";
const HDR_UNIVERSAL = "x-ai-universal";
const HDR_INVITE_SECRET = "x-ai-invite-secret";

let cachedDefaultTools: Tool[] | null = null;
const defaultTools = () => (cachedDefaultTools ??= mcpTools());

function withInternalHeaders(
  req: Request,
  pathname: string,
  extra: Record<string, string>,
): Request {
  const url = new URL(req.url);
  url.pathname = pathname;
  const headers = new Headers(req.headers);
  headers.delete(HDR_SITE_ORIGIN);
  headers.delete(HDR_UNIVERSAL);
  headers.delete(HDR_INVITE_SECRET);
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  return new Request(url, {
    method: req.method,
    headers,
    body: req.method === "GET" || req.method === "HEAD" ? undefined : req.body,
  });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (SITE_PAGES.includes(url.pathname)) return sitePage(req, env);
    const origin = siteOrigin(req.url, env.SITE_URL);
    if (/^\/mcp\/?$/.test(url.pathname)) {
      if (!originAllowed(req.headers.get("origin"), allowedOrigins(origin))) {
        return new Response("forbidden origin", { status: 403 });
      }
      if (req.method === "DELETE") return new Response(null, { status: 204 });
      if (req.method !== "POST") {
        return new Response(null, { status: 405, headers: { allow: "POST, DELETE" } });
      }
      const existingCode = sessionRoomCode(req.headers.get("mcp-session-id"));
      let code = existingCode;
      const extra: Record<string, string> = {
        [HDR_SITE_ORIGIN]: origin,
        [HDR_UNIVERSAL]: "1",
      };
      if (!code) {
        const secret = newSecret();
        code = await pairingCode(secret);
        extra[HDR_INVITE_SECRET] = secret;
      }
      const forwarded = withInternalHeaders(req, `/mcp/${code}`, extra);
      return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(forwarded);
    }
    const route = parseRoomRoute(url.pathname);
    if (!route) return env.ASSETS.fetch(req);
    if (!route.valid) {
      return route.kind === "mcp"
        ? noWorld(req, env)
        : new Response("no such world", { status: 404 });
    }
    if (route.kind === "mcp") {
      const forwarded = withInternalHeaders(req, url.pathname, { [HDR_SITE_ORIGIN]: origin });
      return env.ROOMS.get(env.ROOMS.idFromName(route.code)).fetch(forwarded);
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

interface ForwardEntry {
  code: string;
  secret: string;
}

export class RoomObject {
  private room: Room | null = null;
  private inviteSecret: string | null | undefined = undefined;
  private forwards: Map<string, ForwardEntry> | null = null;
  private publicOrigin = "";

  constructor(private state: DurableObjectState, private env?: Env) {}

  private async loadInviteSecret(): Promise<string | null> {
    if (this.inviteSecret !== undefined) return this.inviteSecret;
    this.inviteSecret = (await this.state.storage.get<string>("inviteSecret")) ?? null;
    return this.inviteSecret;
  }

  private async saveInviteSecret(secret: string | null) {
    this.inviteSecret = secret;
    await this.state.storage.put("inviteSecret", secret);
  }

  private async loadForwards(): Promise<Map<string, ForwardEntry>> {
    if (this.forwards) return this.forwards;
    const saved = await this.state.storage.get<Record<string, ForwardEntry>>("forwards");
    this.forwards = new Map(Object.entries(saved ?? {}));
    return this.forwards;
  }

  private async saveForwards() {
    if (!this.forwards) return;
    await this.state.storage.put("forwards", Object.fromEntries(this.forwards));
  }

  private getRoom(code: string, origin: string | null, universal = false): Room {
    if (origin) this.publicOrigin = origin;
    if (this.room) {
      if (universal) this.room.options.newSessionId = () => makeSessionForCode(code);
      return this.room;
    }
    const storage = this.state.storage;
    const room = new Room({
      code,
      defaultTools: defaultTools(),
      origins: origin ? allowedOrigins(origin) : [],
      closedText: PAIRED_CLOSED_TEXT,
      graceWaitMs: GRACE_WAIT_MS,
      saveTools: (tools) => storage.put("tools", tools),
      loadTools: () => storage.get<Tool[]>("tools"),
      newSessionId: universal ? () => makeSessionForCode(code) : undefined,
      mintInvite: async (session) => {
        const base = this.publicOrigin;
        if (!base) return null;
        const ownSecret = await this.loadInviteSecret();
        if (ownSecret) return { watchUrl: watchUrl(base, ownSecret), code };
        if (!this.env?.ROOMS) return null;
        const forwards = await this.loadForwards();
        let entry = forwards.get(session);
        if (!entry) {
          const secret = newSecret();
          const nextCode = await pairingCode(secret);
          entry = { code: nextCode, secret };
          if (forwards.size >= MAX_FORWARDS) {
            const oldest = forwards.keys().next().value;
            if (oldest !== undefined) forwards.delete(oldest);
          }
          forwards.set(session, entry);
          await this.saveForwards();
        }
        return { watchUrl: watchUrl(base, entry.secret), code: entry.code };
      },
    });
    const tab = this.state.getWebSockets().find((ws) => readTag(ws)?.tab);
    if (tab) room.restore(tab as Socket);
    return this.room = room;
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const [, kind, code] = url.pathname.split("/");
    const publicOrigin = req.headers.get(HDR_SITE_ORIGIN) || url.origin;
    const universal = req.headers.get(HDR_UNIVERSAL) === "1";
    const incomingSecret = req.headers.get(HDR_INVITE_SECRET);
    const room = this.getRoom(code, publicOrigin, universal);
    const origins = allowedOrigins(publicOrigin);
    room.options.origins = origins;
    if (kind === "mcp") {
      if (incomingSecret && !room.open) {
        const existing = await this.loadInviteSecret();
        if (!existing) await this.saveInviteSecret(incomingSecret);
      }
      const session = req.headers.get("mcp-session-id");
      if (session && !room.open && this.env?.ROOMS) {
        const forwards = await this.loadForwards();
        const target = forwards.get(session);
        if (target && target.code !== code) {
          const proxyReq = withInternalHeaders(req, `/mcp/${target.code}`, {
            [HDR_SITE_ORIGIN]: publicOrigin,
            [HDR_INVITE_SECRET]: target.secret,
          });
          return await this.env.ROOMS.get(this.env.ROOMS.idFromName(target.code)).fetch(proxyReq);
        }
      }
      return await room.handleMcp(req);
    }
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
      if (await this.loadInviteSecret()) await this.saveInviteSecret(null);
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

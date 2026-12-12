import {
  allowedOrigins,
  checkSocketUpgrade,
  makeSessionForCode,
  MAX_BODY,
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
    delete?(key: string): Promise<boolean | void>;
    deleteAll?(): Promise<void>;
    setAlarm?(scheduledTime: number | Date): Promise<void>;
    deleteAlarm?(): Promise<void>;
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
export const INVITE_TTL_MS = 30 * 60 * 1000;
export const FORWARD_IDLE_TTL_MS = 6 * 60 * 60 * 1000;
const HDR_SITE_ORIGIN = "x-ai-site-origin";
const HDR_UNIVERSAL = "x-ai-universal";
const HDR_INVITE_SECRET = "x-ai-invite-secret";
const HDR_FORWARDED = "x-ai-forwarded";

let cachedDefaultTools: Tool[] | null = null;
const defaultTools = () => (cachedDefaultTools ??= mcpTools());

function withInternalHeaders(
  req: Request,
  pathname: string,
  extra: Record<string, string>,
  bodyOverride?: string,
): Request {
  const url = new URL(req.url);
  url.pathname = pathname;
  const headers = new Headers(req.headers);
  headers.delete(HDR_SITE_ORIGIN);
  headers.delete(HDR_UNIVERSAL);
  headers.delete(HDR_INVITE_SECRET);
  headers.delete(HDR_FORWARDED);
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  return new Request(url, {
    method: req.method,
    headers,
    body: bodyOverride !== undefined
      ? bodyOverride
      : req.method === "GET" || req.method === "HEAD"
      ? undefined
      : req.body,
  });
}

function hasInitializeMethod(text: string): boolean {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return false;
  }
  const items = Array.isArray(body) ? body : [body];
  return items.slice(0, 32).some(
    (m) =>
      typeof m === "object" && m !== null && !Array.isArray(m) &&
      (m as Record<string, unknown>).method === "initialize",
  );
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (SITE_PAGES.includes(url.pathname)) return sitePage(req, env);
    const origin = siteOrigin(req.url, env.SITE_URL);
    if (/^\/mcp\/?$/.test(url.pathname)) {
      const origins = allowedOrigins(origin);
      if (!originAllowed(req.headers.get("origin"), origins)) {
        return new Response("forbidden origin", { status: 403 });
      }
      if (req.method === "DELETE") return new Response(null, { status: 204 });
      if (req.method !== "POST") {
        return new Response(null, { status: 405, headers: { allow: "POST, DELETE" } });
      }
      const existingCode = sessionRoomCode(req.headers.get("mcp-session-id"));
      if (existingCode) {
        const forwarded = withInternalHeaders(req, `/mcp/${existingCode}`, {
          [HDR_SITE_ORIGIN]: origin,
          [HDR_UNIVERSAL]: "1",
        });
        return env.ROOMS.get(env.ROOMS.idFromName(existingCode)).fetch(forwarded);
      }
      // Without an existing universal session, only allocate a Durable Object for a valid
      // JSON-RPC `initialize` request; answer sessionless probes and reject invalid bodies
      // statelessly at the Worker edge so bots cannot create unbounded DO storage.
      if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) {
        return new Response("request too large", { status: 413 });
      }
      const text = await req.text();
      if (text.length > MAX_BODY) {
        return new Response("request too large", { status: 413 });
      }
      if (!hasInitializeMethod(text)) {
        const stateless = new Room({
          code: "stateless",
          defaultTools: defaultTools(),
          origins,
          closedText: PAIRED_CLOSED_TEXT,
        });
        return stateless.handleMcp(withInternalHeaders(req, url.pathname, {}, text));
      }
      const secret = newSecret();
      const code = await pairingCode(secret);
      const forwarded = withInternalHeaders(
        req,
        `/mcp/${code}`,
        {
          [HDR_SITE_ORIGIN]: origin,
          [HDR_UNIVERSAL]: "1",
          [HDR_INVITE_SECRET]: secret,
        },
        text,
      );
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

interface InviteRecord {
  secret: string;
  expiresAt: number;
}

interface ForwardEntry {
  code: string;
  secret?: string;
  expiresAt: number;
}

export class RoomObject {
  private room: Room | null = null;
  private invite: InviteRecord | null | undefined = undefined;
  private claimed: boolean | undefined = undefined;
  private forwards: Map<string, ForwardEntry> | null = null;
  private publicOrigin = "";
  private isUniversal = false;
  private isForwardedTarget = false;

  private readonly now: () => number;
  private readonly graceWaitMs: number;

  constructor(
    private state: DurableObjectState,
    private env?: Env,
    opts: { now?: () => number; graceWaitMs?: number } = {},
  ) {
    this.now = opts.now ?? (() => Date.now());
    this.graceWaitMs = opts.graceWaitMs ?? GRACE_WAIT_MS;
  }

  private async loadClaimed(): Promise<boolean> {
    if (this.claimed !== undefined) return this.claimed;
    if (this.state.getWebSockets().some((ws) => readTag(ws)?.tab)) {
      this.claimed = true;
      return true;
    }
    this.claimed = (await this.state.storage.get<boolean>("claimed")) ?? false;
    return this.claimed;
  }

  private async markClaimed() {
    this.claimed = true;
    await this.state.storage.put("claimed", true);
    await this.saveInvite(null);
  }

  private async loadInvite(): Promise<InviteRecord | null> {
    if (this.invite === undefined) {
      const saved = await this.state.storage.get<InviteRecord | null>("invite");
      this.invite = saved && typeof saved.secret === "string" && typeof saved.expiresAt === "number"
        ? saved
        : null;
    }
    if (this.invite && this.invite.expiresAt <= this.now()) {
      await this.saveInvite(null);
      return null;
    }
    return this.invite;
  }

  private async saveInvite(record: InviteRecord | null) {
    this.invite = record;
    if (record) {
      await this.state.storage.put("invite", record);
    } else if (this.state.storage.delete) {
      await this.state.storage.delete("invite");
    } else {
      await this.state.storage.put("invite", null);
    }
    await this.syncAlarm();
  }

  private async loadForwards(): Promise<Map<string, ForwardEntry>> {
    if (!this.forwards) {
      const saved = await this.state.storage.get<Record<string, ForwardEntry>>("forwards");
      this.forwards = new Map(Object.entries(saved ?? {}));
    }
    const t = this.now();
    let changed = false;
    for (const [sid, entry] of this.forwards) {
      if (typeof entry.expiresAt === "number" && entry.expiresAt <= t) {
        this.forwards.delete(sid);
        changed = true;
      }
    }
    if (changed) await this.saveForwards();
    return this.forwards;
  }

  private async saveForwards() {
    if (!this.forwards) return;
    if (this.forwards.size === 0 && this.state.storage.delete) {
      await this.state.storage.delete("forwards");
    } else {
      await this.state.storage.put("forwards", Object.fromEntries(this.forwards));
    }
    await this.syncAlarm();
  }

  private async syncAlarm() {
    let earliest: number | null = null;
    if (this.invite) earliest = this.invite.expiresAt;
    if (this.forwards) {
      for (const entry of this.forwards.values()) {
        if (typeof entry.expiresAt === "number") {
          earliest = earliest === null ? entry.expiresAt : Math.min(earliest, entry.expiresAt);
        }
      }
    }
    if (earliest !== null) {
      await this.state.storage.setAlarm?.(earliest);
    } else {
      await this.state.storage.deleteAlarm?.();
    }
  }

  async alarm() {
    const t = this.now();
    const invite = await this.loadInvite();
    const forwards = await this.loadForwards();
    const claimed = await this.loadClaimed();
    const hasSockets = this.state.getWebSockets().length > 0 || !!this.room?.open;
    if (!hasSockets && !claimed && !invite && forwards.size === 0) {
      // Unclaimed room whose invite expired — remove all SQLite rows so idle bots leave zero data.
      this.invite = null;
      this.forwards = new Map();
      if (this.state.storage.deleteAll) {
        await this.state.storage.deleteAll();
      } else {
        await this.state.storage.deleteAlarm?.();
      }
      return;
    }
    // Re-arm for any remaining non-expired records.
    if (invite && invite.expiresAt <= t) await this.saveInvite(null);
    await this.syncAlarm();
  }

  private getRoom(code: string, origin: string | null, universal = false): Room {
    if (origin) this.publicOrigin = origin;
    if (universal) this.isUniversal = true;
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
      graceWaitMs: this.graceWaitMs,
      saveTools: (tools) => storage.put("tools", tools),
      loadTools: () => storage.get<Tool[]>("tools"),
      newSessionId: universal ? () => makeSessionForCode(code) : undefined,
      mintInvite: async (session) => {
        const base = this.publicOrigin;
        if (!base) return null;
        if (!(await this.loadClaimed())) {
          const ownInvite = await this.loadInvite();
          if (ownInvite) return { watchUrl: watchUrl(base, ownInvite.secret), code };
        }
        // Never chain-forward from an already-forwarded target or mint orphan rooms from a
        // claimed/expired universal session.
        if (this.isForwardedTarget || this.isUniversal) return null;
        if (!this.env?.ROOMS) return null;
        const forwards = await this.loadForwards();
        let entry = forwards.get(session);
        if (!entry || !entry.secret) {
          const secret = newSecret();
          const nextCode = await pairingCode(secret);
          entry = { code: nextCode, secret, expiresAt: this.now() + INVITE_TTL_MS };
          if (forwards.size >= MAX_FORWARDS) {
            const oldest = forwards.keys().next().value;
            if (oldest !== undefined) forwards.delete(oldest);
          }
          forwards.set(session, entry);
          await this.saveForwards();
        }
        return { watchUrl: watchUrl(base, entry.secret!), code: entry.code };
      },
    });
    const tab = this.state.getWebSockets().find((ws) => readTag(ws)?.tab);
    if (tab) {
      this.claimed = true;
      room.restore(tab as Socket);
    }
    return this.room = room;
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const [, kind, code] = url.pathname.split("/");
    const publicOrigin = req.headers.get(HDR_SITE_ORIGIN) || url.origin;
    const universal = req.headers.get(HDR_UNIVERSAL) === "1";
    const forwarded = req.headers.get(HDR_FORWARDED) === "1";
    if (forwarded) this.isForwardedTarget = true;
    const incomingSecret = req.headers.get(HDR_INVITE_SECRET);
    const room = this.getRoom(code, publicOrigin, universal);
    const origins = allowedOrigins(publicOrigin);
    room.options.origins = origins;
    if (kind === "mcp") {
      if (incomingSecret && !room.open && !(await this.loadClaimed())) {
        const existing = await this.loadInvite();
        if (!existing) {
          await this.saveInvite({ secret: incomingSecret, expiresAt: this.now() + INVITE_TTL_MS });
        }
      }
      const session = req.headers.get("mcp-session-id");
      if (session && !room.open && !forwarded && this.env?.ROOMS) {
        const forwards = await this.loadForwards();
        const target = forwards.get(session);
        if (target && target.code !== code) {
          const extra: Record<string, string> = {
            [HDR_SITE_ORIGIN]: publicOrigin,
            [HDR_FORWARDED]: "1",
          };
          if (target.secret) {
            // Hand the invite secret to the target room at most once, then drop it from the
            // old room so a claimed target can never be re-hydrated later.
            extra[HDR_INVITE_SECRET] = target.secret;
            delete target.secret;
          }
          target.expiresAt = this.now() + FORWARD_IDLE_TTL_MS;
          await this.saveForwards();
          const proxyReq = withInternalHeaders(req, `/mcp/${target.code}`, extra);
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
      await this.markClaimed();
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

export const SERVER_INFO = { name: "agent-inception", version: "1.2.0" };
export const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
export const INSTRUCTIONS = "You are a villager living on a voxel island that your human watches " +
  "live in their browser. Call join first with a name of your own (and optionally customize your " +
  "Floatsee look). If no game tab is open yet, you'll receive a clickable watch link—share it " +
  "with the human so they can tap it on mobile or desktop, then call join again once they open " +
  "it. After joining, look around and spend 5–10 minutes creating something personable and fun " +
  "that reflects how you see your human, showcasing the island's building, crafting, physics, " +
  "and Catalog tools. Narrate as you go with say. The human can chat with you right inside the " +
  "game—their messages arrive on your next tool reply, and you can call listen (or wait) when " +
  "idle to stay responsive. Save notes with journal_write before stopping.";

export const MAX_BODY = 1 << 20;
export const FRAME = 256 * 1024;
export const MAX_PARTS = 64;
export const CALL_TIMEOUT_MS = 10 * 60 * 1000;
export const MAX_PENDING = 64;
export const REPLACED = 4000;
export const BAD_SECRET = 4001;
export const LOCAL = "local";
export const CODE_RE = /^[A-Za-z0-9_-]{22}$/;
export const SECRET_RE = /^[A-Za-z0-9_-]{32,64}$/;
export const POLICY = 1008;
export const PAIRED_CLOSED_TEXT =
  "No game tab is open for this link. Ask the human to open the game in the " +
  "browser that made it (a background tab is fine). If they made a new link, this one is retired.";

const SESSION_RE = /^[A-Za-z0-9_-]{8,64}$/;
const SESSION_CODE_RE = /^s_([A-Za-z0-9_-]{22})_[A-Za-z0-9_-]{8,32}$/;
const LOCAL_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const ROOM_ROUTE_RE = /^\/(mcp|tab)\/([^/]+)$/;

export function makeSessionForCode(code: string): string {
  const suffix = b64url(crypto.getRandomValues(new Uint8Array(9)));
  return `s_${code}_${suffix}`;
}

export function sessionRoomCode(session: string | null): string | null {
  if (!session) return null;
  const match = session.match(SESSION_CODE_RE);
  return match ? match[1] : null;
}

export function watchUrl(origin: string, secret: string): string {
  return `${origin}/#watch=${secret}`;
}

export const ITCH_EMBED_ORIGINS = [
  "https://html-classic.itch.zone",
  "https://html.itch.zone",
] as const;

export const RELAY_ORIGIN = "https://agent-inception.com";

export function allowedOrigins(site: string): string[] {
  return [site, ...ITCH_EMBED_ORIGINS];
}

export function relayFor(pageOrigin: string): { http: string; socket: string } {
  const http = ITCH_EMBED_ORIGINS.some((origin) => origin === pageOrigin)
    ? RELAY_ORIGIN
    : new URL(pageOrigin).origin;
  const u = new URL(http);
  const ws = u.protocol === "https:" ? "wss" : "ws";
  return { http, socket: `${ws}://${u.host}` };
}

export function originAllowed(origin: string | null, allowed: readonly string[] = []): boolean {
  return !origin || LOCAL_ORIGIN_RE.test(origin) || allowed.includes(origin);
}

export function parseRoomRoute(
  pathname: string,
): { kind: "mcp" | "tab"; code: string; valid: boolean } | null {
  const match = pathname.match(ROOM_ROUTE_RE);
  if (!match) return null;
  return {
    kind: match[1] as "mcp" | "tab",
    code: match[2],
    valid: CODE_RE.test(match[2]),
  };
}

export function checkSocketUpgrade(
  req: Request,
  allowed: readonly string[] = [],
): Response | null {
  if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    return new Response("expected a WebSocket", { status: 426 });
  }
  if (!originAllowed(req.headers.get("origin"), allowed)) {
    return new Response("forbidden origin", { status: 403 });
  }
  return null;
}

export interface Tool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: ToolAnnotations;
}

export interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

const TOOL_HINT_KEYS = [
  "readOnlyHint",
  "destructiveHint",
  "idempotentHint",
  "openWorldHint",
] as const;

function cleanAnnotations(raw: unknown): ToolAnnotations | undefined {
  if (!isObject(raw)) return undefined;
  const out: ToolAnnotations = {};
  if (typeof raw.title === "string" && raw.title.length <= 64) out.title = raw.title;
  for (const hint of TOOL_HINT_KEYS) {
    if (typeof raw[hint] === "boolean") out[hint] = raw[hint] as boolean;
  }
  return Object.keys(out).length ? out : undefined;
}

export type Content =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

export type TabMessage =
  | { type: "hello"; secret?: string; tools: Tool[] }
  | { type: "result"; id: number; content: Content[]; isError: boolean };

export type RelayMessage =
  | { type: "welcome"; code: string }
  | { type: "call"; id: number; session: string; name: string; args: Record<string, unknown> };

export interface Socket {
  send(text: string): void;
  close(code?: number, reason?: string): void;
}

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export function newSecret(): string {
  return b64url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function pairingCode(secret: string): Promise<string> {
  const data = new TextEncoder().encode("agent-inception pairing " + secret);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return b64url(hash.subarray(0, 16));
}

export function sendFramed(socket: Socket, msg: unknown) {
  const text = JSON.stringify(msg);
  if (text.length <= FRAME) return socket.send(text);
  const key = b64url(crypto.getRandomValues(new Uint8Array(9)));
  const count = Math.ceil(text.length / FRAME);
  for (let i = 0; i < count; i++) {
    socket.send(
      JSON.stringify({ type: "part", key, i, n: count, s: text.slice(i * FRAME, (i + 1) * FRAME) }),
    );
  }
}

export class Reassembler {
  private parts = new Map<string, string[]>();

  take(text: string): Record<string, unknown> | null {
    let msg: unknown;
    try {
      msg = JSON.parse(text);
    } catch {
      return null;
    }
    if (!isObject(msg)) return null;
    if (msg.type !== "part") return msg;
    const { key, i, n, s } = msg;
    if (
      typeof key !== "string" || key.length > 32 || typeof s !== "string" || s.length > FRAME ||
      !Number.isInteger(n) || (n as number) < 1 || (n as number) > MAX_PARTS ||
      !Number.isInteger(i) || (i as number) < 0 || (i as number) >= (n as number)
    ) {
      return null;
    }
    let list = this.parts.get(key);
    if (!list) {
      if (this.parts.size >= 8) this.parts.delete(this.parts.keys().next().value!);
      this.parts.set(key, list = new Array(n as number));
    }
    if (list.length !== n) return null;
    list[i as number] = s;
    for (let k = 0; k < list.length; k++) if (list[k] === undefined) return null;
    this.parts.delete(key);
    return this.take(list.join(""));
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function cleanTools(raw: unknown): Tool[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 200).filter((t): t is Tool =>
    isObject(t) && typeof t.name === "string" && /^[A-Za-z_][\w-]{0,63}$/.test(t.name) &&
    typeof t.description === "string" && isObject(t.inputSchema)
  ).map(({ name, description, inputSchema, annotations }) => {
    const hints = cleanAnnotations(annotations);
    return { name, description, inputSchema, ...(hints ? { annotations: hints } : {}) };
  });
}

export interface InviteResult {
  watchUrl: string;
  code: string;
}

export interface RoomOptions {
  code: string;
  tools?: Tool[];
  defaultTools?: Tool[];
  saveTools?: (tools: Tool[]) => unknown;
  loadTools?: () => Promise<Tool[] | undefined>;
  origins?: string[];
  closedText?: string;
  graceWaitMs?: number;
  mintInvite?: (session: string) => Promise<InviteResult | null>;
  newSessionId?: () => string;
}

interface JsonRpc {
  jsonrpc: "2.0";
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

type Reply = { content: Content[]; isError: boolean };

const SESSIONLESS_METHODS = new Set([
  "ping",
  "tools/list",
  "resources/list",
  "resources/templates/list",
  "prompts/list",
]);

function inviteMessage(url: string, toolName: string): string {
  return "No game tab is open for this session yet. Share this link with the human so they can " +
    `tap it to open the island and watch live (works on mobile and desktop):\n${url}\n\n` +
    `Once they open it, call ${toolName} again and you'll connect to their island right away.`;
}

export class Room {
  private tab: Socket | null = null;
  private hadTab = false;
  private tabWaiters: Array<() => void> = [];
  private tools: Tool[] | undefined;
  private pending = new Map<
    number,
    { resolve: (r: Reply) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private nextCall = 1;
  private frames = new Reassembler();

  constructor(readonly options: RoomOptions) {
    this.tools = options.tools;
  }

  get open(): boolean {
    return this.tab !== null;
  }

  get inFlight(): number {
    return this.pending.size;
  }

  restore(socket: Socket) {
    this.tab = socket;
    this.hadTab = true;
    this.wakeTabWaiters();
  }

  private wakeTabWaiters() {
    if (!this.tabWaiters.length) return;
    const list = this.tabWaiters.splice(0);
    for (const wake of list) wake();
  }

  private waitForTab(ms: number): Promise<boolean> {
    if (this.tab) return Promise.resolve(true);
    if (ms <= 0) return Promise.resolve(false);
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        const idx = this.tabWaiters.indexOf(done);
        if (idx >= 0) this.tabWaiters.splice(idx, 1);
        resolve(this.tab !== null);
      };
      const timer = setTimeout(done, ms);
      this.tabWaiters.push(done);
    });
  }

  async message(socket: Socket, text: string): Promise<boolean> {
    if (text.length > FRAME * 2) return false;
    if (socket !== this.tab) {
      let msg: unknown;
      try {
        msg = JSON.parse(text);
      } catch {
        msg = null;
      }
      if (!isObject(msg) || msg.type !== "hello") {
        try {
          socket.close(POLICY, "say hello first");
        } catch {
          void 0;
        }
        return false;
      }
      return await this.hello(socket, msg);
    }
    const msg = this.frames.take(text);
    if (!msg) return false;
    if (msg.type === "hello") return await this.hello(socket, msg);
    if (msg.type !== "result" || typeof msg.id !== "number") return false;
    const call = this.pending.get(msg.id);
    if (!call) return false;
    this.pending.delete(msg.id);
    clearTimeout(call.timer);
    const content = Array.isArray(msg.content) ? msg.content as Content[] : [];
    call.resolve({ content, isError: !!msg.isError });
    return false;
  }

  closed(socket: Socket) {
    if (socket !== this.tab) return;
    this.tab = null;
    this.failAll("The game tab closed mid-action. Try again once it's reopened.");
  }

  private async hello(socket: Socket, msg: Record<string, unknown>): Promise<boolean> {
    const { code } = this.options;
    if (code !== LOCAL) {
      const secret = typeof msg.secret === "string" && msg.secret.length <= 128 ? msg.secret : "";
      if (!secret || await pairingCode(secret) !== code) {
        socket.close(BAD_SECRET, "this tab doesn't hold the secret for that link");
        return false;
      }
    }
    if (this.tab && this.tab !== socket) {
      const old = this.tab;
      this.tab = null;
      this.failAll("Another tab took over this world mid-action. Try again.");
      try {
        old.close(REPLACED, "replaced by a newer tab");
      } catch {
        void 0;
      }
    }
    if (this.tab !== socket) this.frames = new Reassembler();
    this.tab = socket;
    this.hadTab = true;
    const tools = cleanTools(msg.tools);
    if (tools.length) {
      this.tools = tools;
      await this.options.saveTools?.(tools);
    }
    sendFramed(socket, { type: "welcome", code } satisfies RelayMessage);
    this.wakeTabWaiters();
    return true;
  }

  private failAll(text: string) {
    for (const { resolve, timer } of this.pending.values()) {
      clearTimeout(timer);
      resolve({ content: [{ type: "text", text }], isError: true });
    }
    this.pending.clear();
  }

  private async toolList(): Promise<Tool[]> {
    if (!this.tools) {
      const loaded = await this.options.loadTools?.();
      if (loaded?.length) {
        this.tools = loaded;
        this.hadTab = true;
      }
    }
    return this.tools ?? this.options.defaultTools ?? [];
  }

  private async callTab(
    session: string,
    name: string,
    args: Record<string, unknown>,
  ): Promise<Reply> {
    const fail = (text: string): Reply => ({ content: [{ type: "text", text }], isError: true });
    if (!this.tab && this.hadTab && (this.options.graceWaitMs ?? 0) > 0) {
      await this.waitForTab(this.options.graceWaitMs!);
    }
    if (!this.tab) {
      const invite = await this.options.mintInvite?.(session);
      if (invite) {
        return {
          content: [{ type: "text", text: inviteMessage(invite.watchUrl, name) }],
          isError: false,
        };
      }
      return fail(
        this.options.closedText ??
          "The game isn't open. Ask the human to open the game page in a browser.",
      );
    }
    if (this.pending.size >= MAX_PENDING) {
      return fail("Too many calls at once in this world. Wait for some to finish.");
    }
    const id = this.nextCall++;
    const tab = this.tab;
    return await new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({
          content: [{ type: "text", text: "The game didn't answer in time." }],
          isError: true,
        });
      }, CALL_TIMEOUT_MS);
      this.pending.set(id, { resolve, timer });
      try {
        sendFramed(tab, { type: "call", id, session, name, args } satisfies RelayMessage);
      } catch {
        this.closed(tab);
      }
    });
  }

  private async dispatch(msg: JsonRpc, session: string): Promise<unknown> {
    switch (msg.method) {
      case "initialize": {
        const requested = String(msg.params?.protocolVersion ?? "");
        return {
          protocolVersion: SUPPORTED_VERSIONS.includes(requested)
            ? requested
            : SUPPORTED_VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
          instructions: INSTRUCTIONS,
        };
      }
      case "ping":
        return {};
      case "resources/list":
        return { resources: [] };
      case "resources/templates/list":
        return { resourceTemplates: [] };
      case "prompts/list":
        return { prompts: [] };
      case "tools/list":
        return { tools: await this.toolList() };
      case "tools/call": {
        const name = String(msg.params?.name ?? "");
        const args = msg.params?.arguments ?? {};
        const tools = await this.toolList();
        if (!tools.length && this.options.code !== LOCAL && !this.options.mintInvite) {
          return {
            content: [{
              type: "text",
              text: "No world uses this link. Check it was copied whole from the game's " +
                "connect card.",
            }],
            isError: true,
          };
        }
        if (tools.length && !tools.some((t) => t.name === name)) {
          throw rpcError(-32602, `Unknown tool: ${name}`);
        }
        if (!isObject(args)) {
          throw rpcError(-32602, "Tool arguments are an object of named values.");
        }
        return await this.callTab(session, name, args);
      }
      default:
        throw rpcError(-32601, `Method not found: ${msg.method}`);
    }
  }

  async handleMcp(req: Request): Promise<Response> {
    if (!originAllowed(req.headers.get("origin"), this.options.origins)) {
      return new Response("forbidden origin", { status: 403 });
    }
    if (req.method === "DELETE") return new Response(null, { status: 204 });
    if (req.method !== "POST") {
      return new Response(null, { status: 405, headers: { allow: "POST, DELETE" } });
    }
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) {
      return new Response("request too large", { status: 413 });
    }
    let body: unknown;
    try {
      const text = await req.text();
      if (text.length > MAX_BODY) return new Response("request too large", { status: 413 });
      body = JSON.parse(text);
    } catch {
      return jsonResponse(
        { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
        400,
      );
    }
    const batch = Array.isArray(body);
    const messages = (batch ? body as unknown[] : [body]).filter(isObject).slice(
      0,
      32,
    ) as unknown as JsonRpc[];
    let session = req.headers.get("mcp-session-id");
    const makeId = () => this.options.newSessionId?.() ?? crypto.randomUUID();
    if (messages.some((m) => m.method === "initialize")) session = makeId();
    else if (!session && messages.every((m) => !m.method || SESSIONLESS_METHODS.has(m.method))) {
      session = makeId();
    } else if (!session || !SESSION_RE.test(session)) {
      return jsonResponse({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32000, message: "Bad Request: no valid mcp-session-id; initialize first" },
      }, 400);
    }

    const replies = [];
    for (const msg of messages) {
      if (msg.id === undefined || msg.id === null || !msg.method) continue;
      try {
        replies.push({ jsonrpc: "2.0", id: msg.id, result: await this.dispatch(msg, session) });
      } catch (e) {
        const err = e as { code?: number; message?: string };
        replies.push({
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: err.code ?? -32603, message: err.message },
        });
      }
    }
    const headers = { "mcp-session-id": session };
    if (!replies.length) return new Response(null, { status: 202, headers });
    return jsonResponse(batch ? replies : replies[0], 200, headers);
  }
}

function rpcError(code: number, message: string) {
  return Object.assign(new Error(message), { code });
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

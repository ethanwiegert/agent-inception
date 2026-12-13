import {
  BAD_SECRET,
  type Content,
  pairingCode,
  Reassembler,
  REPLACED,
  sendFramed,
  type Tool,
} from "../relay/core.ts";

export type { Content };

export interface CallReply {
  content: Content[];
  isError: boolean;
}

export type LinkState = "connecting" | "connected" | "offline" | "replaced" | "refused";

export interface Link {
  readonly agentUrl: string;
  readonly state: LinkState;
  readonly paired: boolean;
  renew(secret: string): Promise<string>;
}

export interface LinkOptions {
  socketBase: string;
  httpBase: string;
  secret: string | null;
  tools: Tool[];
  handle: (session: string, name: string, args: Record<string, unknown>) => Promise<CallReply>;
  onState: (state: LinkState) => void;
}

const RECONNECT_DELAY_MS = 2000;

export async function connectLink(o: LinkOptions & { socketUrl?: string }): Promise<Link> {
  let secret = o.secret;
  let code = secret ? await pairingCode(secret) : null;
  let socket: WebSocket | null = null;
  let state: LinkState = "connecting";
  let retry: ReturnType<typeof setTimeout> | undefined;

  const setState = (next: LinkState) => {
    state = next;
    o.onState(next);
  };
  const socketUrl = () =>
    code ? `${o.socketBase}/tab/${code}` : (o.socketUrl ?? `${o.socketBase}/bridge`);
  const agentUrl = () => (code ? `${o.httpBase}/mcp/${code}` : `${o.httpBase}/mcp`);

  const open = () => {
    clearTimeout(retry);
    const frames = new Reassembler();
    const ws = socket = new WebSocket(socketUrl());
    setState("connecting");
    ws.onopen = () =>
      sendFramed(ws, { type: "hello", secret: secret ?? undefined, tools: o.tools });
    ws.onclose = (e) => {
      if (socket !== ws) return;
      if (e.code === REPLACED) return setState("replaced");
      if (e.code === BAD_SECRET) return setState("refused");
      setState("offline");
      retry = setTimeout(open, RECONNECT_DELAY_MS);
    };
    ws.onmessage = async (e) => {
      if (typeof e.data !== "string") return;
      const msg = frames.take(e.data);
      if (!msg) return;
      if (msg.type === "welcome") return setState("connected");
      if (msg.type !== "call") return;
      let reply: CallReply;
      try {
        reply = await o.handle(
          String(msg.session),
          String(msg.name),
          (msg.args ?? {}) as Record<string, unknown>,
        );
      } catch (err) {
        reply = { content: [{ type: "text", text: String(err) }], isError: true };
      }
      if (ws.readyState === WebSocket.OPEN) {
        sendFramed(ws, { type: "result", id: msg.id, ...reply });
      }
    };
  };

  const resumeNow = () => {
    if (document.hidden) return;
    if (state === "replaced" || state === "offline") open();
    else if (
      socket && socket.readyState !== WebSocket.OPEN && socket.readyState !== WebSocket.CONNECTING
    ) {
      open();
    }
  };
  addEventListener("focus", resumeNow);
  addEventListener("pageshow", resumeNow);
  addEventListener("online", resumeNow);
  document.addEventListener("visibilitychange", resumeNow);
  open();

  return {
    get agentUrl() {
      return agentUrl();
    },
    get state() {
      return state;
    },
    get paired() {
      return secret !== null;
    },
    async renew(next: string) {
      secret = next;
      code = await pairingCode(next);
      const old = socket;
      socket = null;
      old?.close();
      open();
      return agentUrl();
    },
  };
}

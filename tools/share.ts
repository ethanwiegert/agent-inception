import { CODE_RE } from "../relay/core.ts";
import { ensureGame, GAME_PORT } from "./serve.ts";

export const GATE_PORT = 5174;
const CLOUDFLARED_NPM = "cloudflared@0.7.3";
const QUICK_TUNNEL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;
const FORWARDED_REQUEST_HEADERS = [
  "content-type",
  "accept",
  "mcp-session-id",
  "mcp-protocol-version",
  "origin",
];
const FORWARDED_RESPONSE_HEADERS = ["content-type", "mcp-session-id", "allow"];

export function createGate(
  target: string,
  send: (req: Request) => Promise<Response> | Response = fetch,
) {
  return async (req: Request): Promise<Response> => {
    const { pathname } = new URL(req.url);
    const match = pathname.match(/^\/mcp\/([^/]+)$/);
    if (!match || !CODE_RE.test(match[1])) {
      return new Response("agent-inception: only world links are shared here", { status: 404 });
    }
    const headers = new Headers();
    for (const name of FORWARDED_REQUEST_HEADERS) {
      const value = req.headers.get(name);
      if (value !== null) headers.set(name, value);
    }
    const hasBody = req.method !== "GET" && req.method !== "HEAD";
    const res = await send(
      new Request(`${target}/mcp/${match[1]}`, {
        method: req.method,
        headers,
        body: hasBody ? await req.arrayBuffer() : undefined,
      }),
    );
    const out = new Headers();
    for (const name of FORWARDED_RESPONSE_HEADERS) {
      const value = res.headers.get(name);
      if (value !== null) out.set(name, value);
    }
    return new Response(res.body, { status: res.status, headers: out });
  };
}

export function shareBase(raw: string): string | null {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && u.pathname === "/" && !u.search && !u.hash ? u.origin : null;
  } catch {
    return null;
  }
}

async function quickTunnel(): Promise<string> {
  const target = `http://127.0.0.1:${GATE_PORT}`;
  const args = ["tunnel", "--no-autoupdate", "--url", target];
  let cmd: Deno.Command;
  try {
    await new Deno.Command("cloudflared", { args: ["--version"], stdout: "null", stderr: "null" })
      .output();
    cmd = new Deno.Command("cloudflared", { args, stdout: "null", stderr: "piped" });
  } catch {
    console.log(`share: starting a Cloudflare quick tunnel with npx ${CLOUDFLARED_NPM}`);
    cmd = new Deno.Command("npx", {
      args: ["-y", CLOUDFLARED_NPM, ...args],
      stdout: "null",
      stderr: "piped",
    });
  }
  const child = cmd.spawn();
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    Deno.addSignalListener(signal, () => {
      try {
        child.kill();
      } catch {
        void 0;
      }
      Deno.exit(0);
    });
  }
  const reader = child.stderr.pipeThrough(new TextDecoderStream()).getReader();
  let output = "";
  const timeout = setTimeout(() => {
    console.error(`share: no tunnel after 60 s. cloudflared said:\n${output.slice(-2000)}`);
    Deno.exit(1);
  }, 60_000);
  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      console.error(`share: the tunnel stopped. cloudflared said:\n${output.slice(-2000)}`);
      Deno.exit(1);
    }
    output += value;
    const url = output.match(QUICK_TUNNEL_RE)?.[0];
    if (url) {
      clearTimeout(timeout);
      void (async () => {
        while (!(await reader.read()).done) {
          void 0;
        }
      })();
      return url;
    }
  }
}

if (import.meta.main) {
  const headless = Deno.args.includes("--headless");
  const own = Deno.args.find((a) => !a.startsWith("--"));
  const given = own ? shareBase(own) : null;
  if (own && !given) {
    console.error("share: your own tunnel's URL is an https origin, like https://my.example.app");
    Deno.exit(1);
  }
  const game = await ensureGame("share");
  Deno.serve(
    { port: GATE_PORT, hostname: "127.0.0.1", onListen() {} },
    createGate(`http://127.0.0.1:${GAME_PORT}`),
  );
  const base = given ?? await quickTunnel();
  const page = `${game}?share=${encodeURIComponent(base)}`;
  console.log(`share: ${base} reaches this machine; only world links go through it.`);
  if (headless) {
    console.log("share: keeping the world running headless (deno task host)");
    const host = new Deno.Command(Deno.execPath(), {
      args: ["run", "-A", "tools/host.ts", page],
    }).spawn();
    Deno.exit((await host.status).code);
  }
  console.log(
    `\nOpen this page and keep it open (a background tab is fine):\n\n  ${page}\n\n` +
      "Its connect card (panel → connect an agent) shows the world's public agent link, " +
      "ready for Muse, Dots, Grok Bot or any MCP client.",
  );
}

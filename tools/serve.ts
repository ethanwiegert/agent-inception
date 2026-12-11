import {
  HOME_HEADERS,
  MARKDOWN_PAGE,
  MARKDOWN_TYPE,
  SITE_PAGES,
  wantsMarkdown,
  withOrigin,
} from "../relay/site.ts";

export const GAME_PORT = 5173;
export const BUNDLE_ENTRYPOINTS = ["src/main.ts", "src/worker.ts", "src/mesh_worker.ts"] as const;

const STATIC_ROOTS = ["web", "dist"] as const;
const CONTENT_TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript",
  map: "application/json",
  json: "application/json",
  wgsl: "text/plain",
  txt: "text/plain; charset=utf-8",
  xml: "application/xml",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  bin: "application/octet-stream",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
};

type Route = (req: Request) => Response | Promise<Response> | undefined;

export async function runBuild(): Promise<void> {
  const build = await new Deno.Command(Deno.execPath(), {
    args: ["task", "-q", "build"],
  }).output();
  if (!build.success) {
    console.error(new TextDecoder().decode(build.stderr));
    Deno.exit(1);
  }
}

export async function up(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
    await res.body?.cancel();
    return res.ok;
  } catch {
    return false;
  }
}

export async function ensureGame(who: string): Promise<string> {
  const page = `http://localhost:${GAME_PORT}/`;
  if (await up(page)) return page;
  console.log(
    `${who}: no dev server on :${GAME_PORT}, building and serving dist/ with the MCP bridge`,
  );
  await runBuild();
  const { createBridge } = await import("./bridge.ts");
  serve(GAME_PORT, createBridge().route);
  return page;
}

export function serve(port: number, route?: Route): Deno.HttpServer<Deno.NetAddr> {
  return Deno.serve({ port, hostname: "127.0.0.1", onListen() {} }, async (req) => {
    const routed = route?.(req);
    if (routed) return routed;
    let path: string;
    try {
      path = decodeURIComponent(new URL(req.url).pathname);
    } catch {
      return new Response("bad path", { status: 400 });
    }
    const isSitePage = SITE_PAGES.includes(path);
    const isHome = path === "/";
    const isMarkdown = isHome && wantsMarkdown(req.headers.get("accept"));
    if (isMarkdown) path = MARKDOWN_PAGE;
    if (path.endsWith("/")) path += "index.html";
    if (path.includes("..") || path.includes("\0")) {
      return new Response("bad path", { status: 400 });
    }
    for (const root of STATIC_ROOTS) {
      try {
        const file = await Deno.readFile(root + path);
        const body = isSitePage
          ? withOrigin(new TextDecoder().decode(file), new URL(req.url).origin)
          : file;
        const ext = path.slice(path.lastIndexOf(".") + 1);
        return new Response(body, {
          headers: {
            "content-type": isMarkdown
              ? MARKDOWN_TYPE
              : CONTENT_TYPES[ext] ?? "application/octet-stream",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
            ...(isHome ? HOME_HEADERS : {}),
          },
        });
      } catch {
        continue;
      }
    }
    return new Response("not found", { status: 404 });
  });
}

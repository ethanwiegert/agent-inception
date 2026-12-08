import { deepStrictEqual as assertEquals, ok as assert } from "node:assert/strict";
import {
  hasOriginMark,
  MARKDOWN_TYPE,
  noWorldText,
  ORIGIN_MARK,
  SITE_HEADERS,
  SITE_PAGES,
  siteOrigin,
  wantsMarkdown,
  withOrigin,
} from "./site.ts";
import { RELAY_ORIGIN } from "./core.ts";
import worker, { RoomObject } from "./worker.ts";
import { mcpTools } from "../src/sim/tooldefs.ts";

const repo = (path: string) => new URL(`../${path}`, import.meta.url);
const read = (path: string) => Deno.readTextFileSync(repo(path));
/** A site path's file in `web/`. */
const webFile = (page: string) => `web${page === "/" ? "/index.html" : page}`;

Deno.test("site: the address is the pinned one if it's valid, else the request's", () => {
  const req = "https://agent-inception.someone.workers.dev/llms.txt?x=1";
  assertEquals(siteOrigin(req), "https://agent-inception.someone.workers.dev");
  assertEquals(siteOrigin(req, "https://example.com/some/path"), "https://example.com");
  for (const bad of ["", "example.com", "javascript:alert(1)", "ftp://example.com"]) {
    assertEquals(siteOrigin(req, bad), "https://agent-inception.someone.workers.dev", bad);
  }
  assertEquals(
    withOrigin(`a ${ORIGIN_MARK}/x {{ origin }}/y $&`, "https://e.com"),
    "a https://e.com/x https://e.com/y $&",
  );
});

Deno.test("site: exactly the pages the Worker fills in carry the address mark", () => {
  for (const page of SITE_PAGES) assert(hasOriginMark(read(webFile(page))), page);
  // Any other file with the mark would be served unfilled in production.
  const filled = new Set(SITE_PAGES.map(webFile));
  const walk = (dir: string) => {
    for (const e of Deno.readDirSync(repo(dir))) {
      const path = `${dir}/${e.name}`;
      if (e.isDirectory) walk(path);
      else if (/\.(html|txt|xml|json|js|css|svg)$/.test(e.name) && !filled.has(path)) {
        assert(!hasOriginMark(read(path)), `${path} has ${ORIGIN_MARK} but isn't filled in`);
      }
    }
  };
  walk("web");
  // And Cloudflare runs the Worker first for exactly those paths (else it serves the raw file).
  const first = read("wrangler.jsonc").match(/"run_worker_first":\s*(\[[^\]]*\])/);
  assert(first, "wrangler.jsonc has run_worker_first");
  assertEquals(JSON.parse(first[1]), SITE_PAGES);
});

Deno.test("site: filled-in pages carry the same security headers as web/_headers", () => {
  const block = read("web/_headers").split("\n/*\n")[1];
  const headers = Object.fromEntries(
    block.split("\n").filter((l) => /^\s+\S/.test(l)).map((l) => {
      const [name, ...value] = l.trim().split(": ");
      return [name, value.join(": ")];
    }),
  );
  assertEquals(headers, SITE_HEADERS);
});

/** The Worker with a fake asset store holding `files`, and the requests it saw. */
function site(files: Record<string, string>, siteUrl?: string) {
  const seen: Request[] = [];
  const env = {
    SITE_URL: siteUrl,
    ROOMS: {
      idFromName: () => null,
      get: () => ({ fetch: () => Promise.resolve(new Response("room")) }),
    },
    ASSETS: {
      fetch(req: Request) {
        seen.push(req);
        const path = new URL(req.url).pathname;
        if (path === "/index.html") return Promise.resolve(new Response(null, { status: 307 }));
        const body = files[path];
        if (body === undefined) return Promise.resolve(new Response("nope", { status: 404 }));
        return Promise.resolve(
          new Response(body, {
            headers: { "content-type": "text/plain", etag: '"abc"', "content-length": "999" },
          }),
        );
      },
    },
  };
  const get = (path: string, init?: RequestInit) =>
    worker.fetch(new Request(`https://w.example${path}`, init), env as never);
  return { get, seen };
}

Deno.test("worker: fills in the site's address on its pages, with the site's headers", async () => {
  const { get, seen } = site({
    "/llms.txt": `MCP: ${ORIGIN_MARK}/mcp/<code>`,
    "/main.js": `"${ORIGIN_MARK}"`,
  });
  const res = await get("/llms.txt");
  assertEquals(res.status, 200);
  assertEquals(await res.text(), "MCP: https://w.example/mcp/<code>");
  assertEquals(res.headers.get("content-type"), "text/plain");
  assertEquals(res.headers.get("etag"), null);
  assertEquals(res.headers.get("x-content-type-options"), "nosniff");
  assertEquals(res.headers.get("content-security-policy"), "frame-ancestors 'none'");
  // HEAD asks the store for the file and answers without a body.
  const head = await get("/llms.txt", { method: "HEAD" });
  assertEquals([head.status, await head.text()], [200, ""]);
  assertEquals(seen.at(-1)!.method, "GET");
  // Other files go straight through, untouched.
  assertEquals(await (await get("/main.js")).text(), `"${ORIGIN_MARK}"`);
  // Redirects and misses pass through as they are.
  assertEquals((await get("/index.html")).status, 307);
  assertEquals((await get("/sitemap.xml")).status, 404);
});

Deno.test("site: Markdown when the request prefers it, the page for browsers", () => {
  for (
    const accept of [
      "text/markdown",
      "text/markdown, text/html;q=0.9",
      "text/html;q=0.5, TEXT/Markdown;q=0.8, */*;q=0.1",
      "text/markdown, text/html",
    ]
  ) assert(wantsMarkdown(accept), accept);
  for (
    const accept of [
      null,
      "",
      "*/*",
      "text/*",
      "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,*/*;q=0.8",
      "text/markdown;q=0, text/html",
      "text/markdown;q=0.4, text/html;q=0.9",
      "text/markdown;q=nope",
    ]
  ) assert(!wantsMarkdown(accept), String(accept));
});

Deno.test("worker: the home page answers agents in Markdown and says where it is", async () => {
  const { get, seen } = site({
    "/": `<link rel="canonical" href="${ORIGIN_MARK}/">`,
    "/llms.txt": `# agent-inception\n\nMCP: ${ORIGIN_MARK}/mcp/<code>`,
  });
  const md = await get("/", { headers: { accept: "text/markdown, text/html;q=0.9" } });
  assertEquals(md.status, 200);
  assertEquals(await md.text(), "# agent-inception\n\nMCP: https://w.example/mcp/<code>");
  assertEquals(md.headers.get("content-type"), "text/markdown; charset=utf-8");
  assertEquals(new URL(seen.at(-1)!.url).pathname, "/llms.txt");
  // A browser gets the page; both carry the Markdown link and vary on Accept for caches.
  const page = await get("/", { headers: { accept: "text/html,*/*;q=0.8" } });
  assertEquals(await page.text(), `<link rel="canonical" href="https://w.example/">`);
  assertEquals(page.headers.get("content-type"), "text/plain");
  for (const res of [md, page]) {
    assertEquals(res.headers.get("vary"), "Accept");
    assertEquals(res.headers.get("link"), '</llms.txt>; rel="alternate"; type="text/markdown"');
    assertEquals(res.headers.get("x-content-type-options"), "nosniff");
  }
  // HEAD negotiates too, with no body; only the home page has a Markdown form.
  const head = await get("/", { method: "HEAD", headers: { accept: "text/markdown" } });
  assertEquals([head.headers.get("content-type"), await head.text()], [MARKDOWN_TYPE, ""]);
  const llms = await get("/llms.txt", { headers: { accept: "text/markdown" } });
  assertEquals([llms.headers.get("vary"), llms.headers.get("link")], [null, null]);
  // Other methods aren't negotiated: they reach the store as they came.
  await get("/", { method: "POST", headers: { accept: "text/markdown" } });
  assertEquals([seen.at(-1)!.method, new URL(seen.at(-1)!.url).pathname], ["POST", "/"]);
});

Deno.test("worker: an MCP client without a world link learns where links come from", async () => {
  const { get, seen } = site({}, "https://ai.example");
  for (const path of ["/mcp", "/mcp/", "/mcp/not-a-code"]) {
    const res = await get(path, { method: "POST", body: "{}" });
    assertEquals(res.status, 404, path);
    const text = await res.text();
    assertEquals(text, noWorldText("https://ai.example"));
    assert(text.includes("https://ai.example/llms.txt") && text.includes("/mcp/<code>"), text);
  }
  assertEquals((await get("/tab/not-a-code")).status, 404);
  // None of them touched the asset store or a room.
  assertEquals(seen.length, 0);
  assertEquals(await (await get("/mcp/abcdefghijklmnopqrstuv")).text(), "room");
});

Deno.test("worker: an itch embed may attach to a room; a random site is refused", async () => {
  const accepted: unknown[] = [];
  const state = {
    acceptWebSocket(ws: WebSocket) {
      accepted.push(ws);
    },
    getWebSockets: (): WebSocket[] => [],
    storage: {
      get: <T>(_key: string): Promise<T | undefined> => Promise.resolve(undefined),
      put: (_key: string, _value: unknown) => Promise.resolve(),
    },
  };
  // Cloudflare provides this global. The origin check returns before it is used on a refusal.
  const socket = () => ({ serializeAttachment() {} }) as unknown as WebSocket;
  (globalThis as unknown as { WebSocketPair: new () => { 0: WebSocket; 1: WebSocket } })
    .WebSocketPair = class {
      0 = socket();
      1 = socket();
    };
  const room = new RoomObject(state);
  const code = "AAAAAAAAAAAAAAAAAAAAAA";
  const tab = (origin?: string) =>
    room.fetch(
      new Request(`https://agent-inception.com/tab/${code}`, {
        headers: { upgrade: "websocket", ...(origin ? { origin } : {}) },
      }),
    );
  const denied = await tab("https://evil.example");
  assertEquals(denied.status, 403);
  assertEquals(await denied.text(), "forbidden origin");
  assertEquals(accepted.length, 0);
  for (
    const origin of [
      "https://html-classic.itch.zone",
      "https://html.itch.zone",
      "https://agent-inception.com",
      "http://localhost:8787",
      undefined,
    ]
  ) {
    const res = await tab(origin);
    assertEquals(res.status, 101, String(origin));
    assertEquals(res.headers.get("cross-origin-resource-policy"), "cross-origin", String(origin));
  }
  assertEquals(accepted.length, 5);

  const mcp = (origin?: string) =>
    room.fetch(
      new Request(`https://agent-inception.com/mcp/${code}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(origin ? { origin } : {}),
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
      }),
    );
  const evil = await mcp("https://evil.example");
  assertEquals([evil.status, await evil.text()], [403, "forbidden origin"]);
  for (
    const origin of [
      "https://html-classic.itch.zone",
      "https://html.itch.zone",
      "https://agent-inception.com",
      undefined,
    ]
  ) {
    const res = await mcp(origin);
    assertEquals(res.status, 200, String(origin));
    assertEquals((await res.json()).result, {});
  }
});

Deno.test("worker: SITE_URL pins the canonical address", async () => {
  const { get } = site(
    { "/": `<link rel="canonical" href="${ORIGIN_MARK}/">` },
    "https://ai.example",
  );
  assertEquals(await (await get("/")).text(), `<link rel="canonical" href="https://ai.example/">`);
});

Deno.test("page: an itch embed can load the bundles and open the production socket", () => {
  const html = read("web/index.html");
  const host = new URL(RELAY_ORIGIN).host;
  // Relative, so a game served from /html/<id>/ still finds its bundle.
  assert(html.includes('src="main.js"'));
  assert(!html.includes('src="/main.js"'));
  // The meta policy has to name the relay. 'self' on the itch CDN is not the relay.
  assert(html.includes(`https://${host}`));
  assert(html.includes(`wss://${host}`));
  assert(!read("src/simclient.ts").includes('"/worker.js"'));
});

Deno.test("site: the page tells search engines, previews and agents what this is", () => {
  const html = withOrigin(read("web/index.html"), "https://e.example");
  for (
    const tag of [
      /<title>agent-inception[^<]+<\/title>/,
      /<meta\s+name="description"\s+content="[^"]{50,160}"/,
      /<link rel="canonical" href="https:\/\/e\.example\/"/,
      /<meta property="og:image" content="https:\/\/e\.example\/og\.jpg"/,
      /<meta name="twitter:card" content="summary_large_image"/,
      /<link rel="describedby" href="\/llms\.txt"/,
      /<link rel="alternate" href="\/llms\.txt" type="text\/markdown"/,
    ]
  ) assert(tag.test(html), String(tag));
  // The structured data is valid JSON (a typo would silently drop it).
  const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert(ld, "has JSON-LD");
  assertEquals(JSON.parse(ld[1]).url, "https://e.example/");
  // The files it points at exist.
  for (const file of ["og.jpg", "favicon.svg", "apple-touch-icon.png", "llms.txt"]) {
    assert(Deno.statSync(repo(`web/${file}`)).isFile, file);
  }
});

Deno.test("site: llms.txt follows llmstxt.org, names every tool and links real files", () => {
  const text = read("web/llms.txt");
  // An H1 with the name, then a blockquote summary.
  assert(/^# agent-inception\n\n> \S/.test(text));
  for (const { name } of mcpTools()) assert(text.includes(`\`${name}\``), `llms.txt names ${name}`);
  // H2 sections are file lists: each item a markdown link, then optional notes.
  const sections = text.split(/^## /m).slice(1);
  assert(sections.some((s) => s.startsWith("Optional\n")), "has an Optional section");
  const raw = "https://raw.githubusercontent.com/ethanwiegert/agent-inception/main/";
  for (const section of sections) {
    for (const line of section.split("\n").slice(1).filter((l) => l.trim())) {
      const link = line.match(/^- \[[^\]]+\]\(([^)]+)\)(: .+)?$/);
      assert(link, `file list item: ${line}`);
      // Links into this repo point at files that exist (renaming one breaks the test, not agents).
      if (link[1].startsWith(raw)) {
        const path = link[1].slice(raw.length);
        assert(Deno.statSync(repo(path)).isFile, path);
      }
    }
  }
});

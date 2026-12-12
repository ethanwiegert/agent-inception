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
import worker, { INVITE_TTL_MS, RoomObject } from "./worker.ts";
import { mcpTools } from "../src/sim/tooldefs.ts";

const repo = (path: string) => new URL(`../${path}`, import.meta.url);
const read = (path: string) => Deno.readTextFileSync(repo(path));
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

function site(files: Record<string, string>, siteUrl?: string) {
  const seen: Request[] = [];
  let roomHits = 0;
  const env = {
    SITE_URL: siteUrl,
    ROOMS: {
      idFromName: () => null,
      get: () => ({
        fetch: () => {
          roomHits++;
          return Promise.resolve(new Response("room"));
        },
      }),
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
  return { get, seen, roomHits: () => roomHits };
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
  const head = await get("/llms.txt", { method: "HEAD" });
  assertEquals([head.status, await head.text()], [200, ""]);
  assertEquals(seen.at(-1)!.method, "GET");
  assertEquals(await (await get("/main.js")).text(), `"${ORIGIN_MARK}"`);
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
  ) {
    assert(wantsMarkdown(accept), accept);
  }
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
  ) {
    assert(!wantsMarkdown(accept), String(accept));
  }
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
  const page = await get("/", { headers: { accept: "text/html,*/*;q=0.8" } });
  assertEquals(await page.text(), `<link rel="canonical" href="https://w.example/">`);
  assertEquals(page.headers.get("content-type"), "text/plain");
  for (const res of [md, page]) {
    assertEquals(res.headers.get("vary"), "Accept");
    assertEquals(res.headers.get("link"), '</llms.txt>; rel="alternate"; type="text/markdown"');
    assertEquals(res.headers.get("x-content-type-options"), "nosniff");
  }
  const head = await get("/", { method: "HEAD", headers: { accept: "text/markdown" } });
  assertEquals([head.headers.get("content-type"), await head.text()], [MARKDOWN_TYPE, ""]);
  const llms = await get("/llms.txt", { headers: { accept: "text/markdown" } });
  assertEquals([llms.headers.get("vary"), llms.headers.get("link")], [null, null]);
  await get("/", { method: "POST", headers: { accept: "text/markdown" } });
  assertEquals([seen.at(-1)!.method, new URL(seen.at(-1)!.url).pathname], ["POST", "/"]);
});

Deno.test("worker: invalid world links return 404 while /mcp filters stateless probes at edge", async () => {
  const { get, seen, roomHits } = site({}, "https://ai.example");
  const bad = await get("/mcp/not-a-code", { method: "POST", body: "{}" });
  assertEquals(bad.status, 404);
  const text = await bad.text();
  assertEquals(text, noWorldText("https://ai.example"));
  assert(text.includes("https://ai.example/llms.txt") && text.includes("/mcp/<code>"), text);

  assertEquals((await get("/mcp", { method: "GET" })).status, 405);
  assertEquals((await get("/mcp", { method: "DELETE" })).status, 204);
  // Sessionless probes and invalid bodies must NOT allocate a Durable Object:
  assertEquals((await get("/mcp", { method: "POST", body: "{}" })).status, 202);
  assertEquals((await get("/mcp", { method: "POST", body: "{bad json" })).status, 400);
  assertEquals(
    (await get("/mcp", {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    })).status,
    200,
  );
  assertEquals(
    (await get("/mcp", {
      method: "POST",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "join" },
      }),
    })).status,
    400,
  );
  assertEquals(roomHits(), 0);
  // Only an actual JSON-RPC `initialize` allocates a new Durable Object:
  assertEquals(
    (await get("/mcp", {
      method: "POST",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18" },
      }),
    })).status,
    200,
  );
  assertEquals(roomHits(), 1);
  assertEquals((await get("/tab/not-a-code")).status, 404);
  assertEquals(seen.length, 0);
  assertEquals(await (await get("/mcp/abcdefghijklmnopqrstuv")).text(), "room");
});

Deno.test("worker: universal /mcp and expired /mcp/<code> enforce single-claim invites and alarm TTL cleanup", async () => {
  type MemSocket = WebSocket & {
    attachment: unknown;
    sent: string[];
    serializeAttachment(v: unknown): void;
    deserializeAttachment(): unknown;
  };
  const makePair = () => {
    const mk = (): MemSocket => {
      const sock: MemSocket = {
        attachment: null,
        sent: [],
        send(text: string) {
          sock.sent.push(text);
        },
        close() {},
        serializeAttachment(v: unknown) {
          sock.attachment = v;
        },
        deserializeAttachment() {
          return sock.attachment;
        },
      } as unknown as MemSocket;
      return sock;
    };
    return [mk(), mk()] as const;
  };
  let clock = 1_700_000_000_000;
  const rooms = new Map<
    string,
    {
      obj: RoomObject;
      sockets: MemSocket[];
      store: Map<string, unknown>;
      getAlarm: () => number | null;
    }
  >();
  const env = {
    SITE_URL: "https://ai.example",
    ROOMS: {
      idFromName: (name: string) => name,
      get(id: unknown) {
        const name = String(id);
        let entry = rooms.get(name);
        if (!entry) {
          const store = new Map<string, unknown>();
          const sockets: MemSocket[] = [];
          let alarmAt: number | null = null;
          const state = {
            acceptWebSocket(ws: WebSocket) {
              sockets.push(ws as MemSocket);
            },
            getWebSockets: () => sockets,
            storage: {
              get: <T>(key: string) => Promise.resolve(store.get(key) as T | undefined),
              put: (key: string, val: unknown) => {
                store.set(key, val);
                return Promise.resolve();
              },
              delete: (key: string) => Promise.resolve(store.delete(key)),
              deleteAll: () => {
                store.clear();
                alarmAt = null;
                return Promise.resolve();
              },
              setAlarm: (t: number | Date) => {
                alarmAt = typeof t === "number" ? t : t.getTime();
                return Promise.resolve();
              },
              deleteAlarm: () => {
                alarmAt = null;
                return Promise.resolve();
              },
            },
          };
          entry = {
            obj: new RoomObject(state, env as never, { now: () => clock, graceWaitMs: 0 }),
            sockets,
            store,
            getAlarm: () => alarmAt,
          };
          rooms.set(name, entry);
        }
        return entry.obj;
      },
    },
    ASSETS: { fetch: () => Promise.resolve(new Response("ok")) },
  };
  (globalThis as unknown as { WebSocketPair: new () => { 0: WebSocket; 1: WebSocket } })
    .WebSocketPair = class {
      0: WebSocket;
      1: WebSocket;
      constructor() {
        const [a, b] = makePair();
        this[0] = a;
        this[1] = b;
      }
    };

  const post = (path: string, body: unknown, session?: string) =>
    worker.fetch(
      new Request(`https://ai.example${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(session ? { "mcp-session-id": session } : {}),
        },
        body: JSON.stringify(body),
      }),
      env as never,
    );

  // 1) Universal /mcp flow: initialize -> tools/list -> tools/call("join") returns #watch= link,
  //    and schedules an expiration alarm; if unclaimed after TTL, alarm() deletes all DO storage.
  const initRes = await post("/mcp", {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18" },
  });
  assertEquals(initRes.status, 200);
  const sid = initRes.headers.get("mcp-session-id")!;
  const listRes = await post("/mcp", { jsonrpc: "2.0", id: 2, method: "tools/list" }, sid);
  assert((await listRes.json()).result.tools.some((t: { name: string }) => t.name === "listen"));

  const joinInvite = await (await post("/mcp", {
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { name: "join", arguments: { name: "Pip" } },
  }, sid)).json();
  assertEquals(joinInvite.result.isError, false);
  const watchMatch = joinInvite.result.content[0].text.match(
    /https:\/\/ai\.example\/#watch=([\w-]+)/,
  );
  assert(watchMatch, joinInvite.result.content[0].text);

  const { pairingCode } = await import("./core.ts");
  const universalCode = await pairingCode(watchMatch[1]);
  const universalRoom = rooms.get(universalCode)!;
  assertEquals(universalRoom.getAlarm(), clock + INVITE_TTL_MS);

  // Advance past invite TTL and run alarm: unclaimed room wipes all SQLite state cleanly.
  clock += INVITE_TTL_MS + 1000;
  await universalRoom.obj.alarm();
  assertEquals(universalRoom.store.size, 0);
  assertEquals(universalRoom.getAlarm(), null);
  const expiredJoin = await (await post("/mcp", {
    jsonrpc: "2.0",
    id: 4,
    method: "tools/call",
    params: { name: "join", arguments: { name: "Pip" } },
  }, sid)).json();
  assertEquals(expiredJoin.result.isError, true);
  assert(!expiredJoin.result.content[0].text.includes("#watch="));

  // 2) Expired /mcp/<oldcode> flow: mints a fresh watch link without hijacking oldcode, proxies
  //    after claim, and NEVER re-issues the claimed secret if that tab later closes.
  const oldCode = "BBBBBBBBBBBBBBBBBBBBBB";
  const expInit = await post(`/mcp/${oldCode}`, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18" },
  });
  const expSid = expInit.headers.get("mcp-session-id")!;
  const expInvite = await (await post(`/mcp/${oldCode}`, {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "join", arguments: { name: "Moss" } },
  }, expSid)).json();
  assertEquals(expInvite.result.isError, false);
  const expMatch = expInvite.result.content[0].text.match(/https:\/\/ai\.example\/#watch=([\w-]+)/);
  assert(expMatch, expInvite.result.content[0].text);
  const expSecret = expMatch[1];

  // Tab opens the watch link and connects to the newly minted room code.
  const mintedCode = await pairingCode(expSecret);
  assert(mintedCode !== oldCode);
  const upgrade = await worker.fetch(
    new Request(`https://ai.example/tab/${mintedCode}`, {
      headers: { upgrade: "websocket", origin: "https://ai.example" },
    }),
    env as never,
  );
  assertEquals(upgrade.status, 101);
  const mintedRoom = rooms.get(mintedCode)!;
  const tabSock = mintedRoom.sockets[0];
  await mintedRoom.obj.webSocketMessage(
    tabSock,
    JSON.stringify({ type: "hello", secret: expSecret, tools: mcpTools() }),
  );
  assert(tabSock.sent.some((m) => m.includes('"welcome"')));
  assertEquals(mintedRoom.store.get("claimed"), true);

  // Next call to expired /mcp/<oldcode> with the same session forwards cleanly to the new tab!
  const callPromise = post(`/mcp/${oldCode}`, {
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { name: "join", arguments: { name: "Moss" } },
  }, expSid);
  for (let i = 0; i < 50 && !tabSock.sent.some((m) => m.includes('"call"')); i++) {
    await new Promise((r) => setTimeout(r, 1));
  }
  const callMsg = JSON.parse(tabSock.sent.find((m) => m.includes('"call"'))!);
  assertEquals(callMsg.name, "join");
  await mintedRoom.obj.webSocketMessage(
    tabSock,
    JSON.stringify({
      type: "result",
      id: callMsg.id,
      content: [{ type: "text", text: "Welcome, Moss." }],
      isError: false,
    }),
  );
  const finalRes = await (await callPromise).json();
  assertEquals(finalRes.result.content[0].text, "Welcome, Moss.");

  // Once the claimed tab closes, a subsequent call to /mcp/<oldcode> must NOT re-issue the
  // previously claimed #watch= secret or chain another forward room.
  mintedRoom.obj.webSocketClose(tabSock);
  mintedRoom.sockets.length = 0;
  const afterClose = await (await post(`/mcp/${oldCode}`, {
    jsonrpc: "2.0",
    id: 4,
    method: "tools/call",
    params: { name: "look", arguments: {} },
  }, expSid)).json();
  assertEquals(afterClose.result.isError, true);
  assert(!afterClose.result.content[0].text.includes("#watch="));
  assert(!afterClose.result.content[0].text.includes(expSecret));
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
  assert(html.includes('src="main.js"'));
  assert(!html.includes('src="/main.js"'));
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
  ) {
    assert(tag.test(html), String(tag));
  }
  const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert(ld, "has JSON-LD");
  assertEquals(JSON.parse(ld[1]).url, "https://e.example/");
  for (const file of ["og.jpg", "favicon.svg", "apple-touch-icon.png", "llms.txt"]) {
    assert(Deno.statSync(repo(`web/${file}`)).isFile, file);
  }
});

Deno.test("site: llms.txt follows llmstxt.org, names every tool and links real files", () => {
  const text = read("web/llms.txt");
  assert(/^# agent-inception\n\n> \S/.test(text));
  for (const { name } of mcpTools()) assert(text.includes(`\`${name}\``), `llms.txt names ${name}`);
  const sections = text.split(/^## /m).slice(1);
  assert(sections.some((s) => s.startsWith("Optional\n")), "has an Optional section");
  const raw = "https://raw.githubusercontent.com/ethanwiegert/agent-inception/main/";
  for (const section of sections) {
    for (const line of section.split("\n").slice(1).filter((l) => l.trim())) {
      const link = line.match(/^- \[[^\]]+\]\(([^)]+)\)(: .+)?$/);
      assert(link, `file list item: ${line}`);
      if (link[1].startsWith(raw)) {
        const path = link[1].slice(raw.length);
        assert(Deno.statSync(repo(path)).isFile, path);
      }
    }
  }
});

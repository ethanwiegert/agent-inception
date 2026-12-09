export const webgpuFlags = ["--enable-unsafe-webgpu", "--enable-features=Vulkan"];
const SOFTWARE_WEBGPU_FLAGS = [
  "--headless=new",
  "--enable-unsafe-webgpu",
  "--use-webgpu-adapter=swiftshader",
  "--enable-unsafe-swiftshader",
  "--no-sandbox",
];
const BROWSER_BINARIES = [
  "chromium",
  "google-chrome-stable",
  "google-chrome",
  "chromium-browser",
] as const;

export const headless = Deno.env.get("AI_HEADLESS") === "1" ||
  (Deno.build.os === "linux" && !Deno.env.get("DISPLAY") && !Deno.env.get("WAYLAND_DISPLAY"));

async function chromiumPath(): Promise<string> {
  const env = Deno.env.get("CHROMIUM");
  if (env) return env;
  for (const bin of BROWSER_BINARIES) {
    try {
      const probe = await new Deno.Command(bin, {
        args: ["--version"],
        stdout: "null",
        stderr: "null",
      }).output();
      if (probe.success) return bin;
    } catch {
      continue;
    }
  }
  for (const root of ["/opt/pw-browsers", `${Deno.env.get("HOME")}/.cache/ms-playwright`]) {
    try {
      for await (const entry of Deno.readDir(root)) {
        if (!/^chromium-\d+$/.test(entry.name)) continue;
        for (const sub of ["chrome-linux64", "chrome-linux"]) {
          const candidate = `${root}/${entry.name}/${sub}/chrome`;
          if (await Deno.stat(candidate).then(() => true, () => false)) return candidate;
        }
      }
    } catch {
      continue;
    }
  }
  return "chromium";
}

export interface Browser {
  send<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
  evaluate<T = unknown>(expression: string): Promise<T>;
  screenshot(): Promise<Uint8Array>;
  waitForFrames(frames: number, timeoutMs?: number): Promise<void>;
  close(): Promise<void>;
}

export interface LaunchOptions {
  width?: number;
  height?: number;
  profile?: string;
}

export async function launch(
  url: string,
  { width = 1280, height = 720, profile: keep }: LaunchOptions = {},
): Promise<Browser> {
  const port = 9300 + Math.floor(Math.random() * 600);
  const profile = keep ?? await Deno.makeTempDir({ prefix: "agent-inception-chromium-" });
  if (keep) {
    await Deno.mkdir(keep, { recursive: true });
    for (const dir of ["Sessions", "Sessions_Encrypted", "Current Session", "Current Tabs"]) {
      await Deno.remove(`${keep}/Default/${dir}`, { recursive: true }).catch(() => {});
    }
  }
  if (headless) url += (url.includes("?") ? "&" : "?") + "headless";
  const proc = new Deno.Command(await chromiumPath(), {
    args: [
      ...(headless ? SOFTWARE_WEBGPU_FLAGS : webgpuFlags),
      `--user-data-dir=${profile}`,
      `--remote-debugging-port=${port}`,
      `--window-size=${width},${height}`,
      "--no-first-run",
      "--no-default-browser-check",
      headless ? url : `--app=${url}`,
    ],
    stdout: "null",
    stderr: "null",
  }).spawn();

  type Target = { id: string; type: string; url: string; webSocketDebuggerUrl: string };
  const devtools = `http://127.0.0.1:${port}/json`;
  let target: Target | undefined;
  for (let i = 0; i < 100 && !target; i++) {
    try {
      const list: Target[] = await (await fetch(devtools)).json();
      target = list.find((t) => t.type === "page" && t.url === url) ??
        list.find((t) => t.type === "page");
      for (const tab of list) {
        if (tab.type === "page" && tab !== target) {
          await fetch(`${devtools}/close/${tab.id}`).then((r) => r.body?.cancel(), () => {});
        }
      }
    } catch {
      void 0;
    }
    if (!target) await new Promise((r) => setTimeout(r, 100));
  }
  if (!target) throw new Error("Chromium did not expose a page target");

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });

  let nextId = 1;
  const pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  ws.onclose = () => {
    for (const p of pending.values()) p.reject(new Error("Chromium closed"));
    pending.clear();
  };
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    const call = pending.get(msg.id);
    if (!call) return;
    pending.delete(msg.id);
    if (msg.error) call.reject(new Error(msg.error.message));
    else call.resolve(msg.result);
  };

  const send = <T>(method: string, params: Record<string, unknown> = {}) =>
    new Promise<T>((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const evaluate = async <T>(expression: string) => {
    const r = await send<{
      result: { value: T };
      exceptionDetails?: { text: string; exception?: { description?: string } };
    }>("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    }
    return r.result.value;
  };
  const decodeBase64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

  return {
    send,
    evaluate,
    async screenshot() {
      if (headless) {
        const dataUrl = await evaluate<string>(`__game.capture()`);
        return decodeBase64(dataUrl.slice(dataUrl.indexOf(",") + 1));
      }
      const { data } = await send<{ data: string }>("Page.captureScreenshot", { format: "png" });
      return decodeBase64(data);
    },
    async waitForFrames(frames: number, timeoutMs = 60_000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const count = await evaluate<number>(
          `globalThis.__game?.camera() ? __perf.summary().frames : 0`,
        ).catch(() => 0);
        const fatal = await evaluate<string>(`document.getElementById("fatal")?.textContent ?? ""`)
          .catch(() => "");
        if (count >= frames || fatal) return;
        await new Promise((r) => setTimeout(r, 250));
      }
    },
    async close() {
      ws.close();
      proc.kill();
      await proc.status;
      if (!keep) await Deno.remove(profile, { recursive: true }).catch(() => {});
    },
  };
}

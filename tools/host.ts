Deno.env.set("AI_HEADLESS", "1");
const { launch } = await import("./browser.ts");
const { ensureGame } = await import("./serve.ts");

const HEALTH_CHECK_INTERVAL_MS = 30_000;
const HEALTH_CHECK_TIMEOUT_MS = 60_000;
const profile = Deno.env.get("AI_HOST_PROFILE") ?? ".host-profile";

let page = Deno.args[0];
if (!page) page = await ensureGame("host");

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  Deno.addSignalListener(signal, () => {
    stopping = true;
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const within = <T>(p: Promise<T>, ms: number, what: string) =>
  Promise.race([
    p,
    sleep(ms).then(() => {
      throw new Error(`${what} didn't answer in ${ms / 1000} s`);
    }),
  ]);

while (!stopping) {
  let browser: Awaited<ReturnType<typeof launch>> | null = null;
  try {
    browser = await launch(page, { profile });
    await browser.waitForFrames(1, 180_000);
    const fatal = await within(
      browser.evaluate<string>(`document.getElementById("fatal").textContent`),
      HEALTH_CHECK_TIMEOUT_MS,
      "the page",
    );
    if (fatal) throw new Error(fatal);
    const url = await within(
      browser.evaluate<string | null>(`__game.agentUrl()`),
      HEALTH_CHECK_TIMEOUT_MS,
      "the page",
    );
    console.log(`host: world running headless. Agents connect to ${url ?? "(link pending)"}`);
    for (let waited = 0; !stopping; waited += 1000) {
      await sleep(1000);
      if (waited % HEALTH_CHECK_INTERVAL_MS) continue;
      const ok = await within(
        browser.evaluate<boolean>(`!!globalThis.__game`),
        HEALTH_CHECK_TIMEOUT_MS,
        "the page",
      );
      if (!ok) throw new Error("the game page went away");
    }
  } catch (e) {
    if (!stopping) console.error(`host: ${(e as Error).message}; relaunching in 5 s`);
    await sleep(5000);
  } finally {
    await browser?.close();
  }
}
Deno.exit(0);

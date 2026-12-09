import { type Browser, launch } from "./browser.ts";
import { runBuild, serve } from "./serve.ts";

export async function readFatalText(browser: Browser): Promise<string> {
  return (await browser.evaluate<string>(`document.getElementById("fatal")?.textContent ?? ""`)) ??
    "";
}

export async function withGameBrowser<T>(
  query: string,
  run: (browser: Browser) => Promise<T>,
): Promise<T> {
  await runBuild();
  const server = serve(0);
  const suffix = query ? `?${query.replace(/^\?/, "")}` : "";
  const browser = await launch(`http://127.0.0.1:${server.addr.port}/${suffix}`);
  try {
    return await run(browser);
  } finally {
    await browser.close();
    await server.shutdown();
  }
}

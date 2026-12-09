export const ORIGIN_MARK = "{{origin}}";
const ORIGIN_MARK_RE = /\{\{\s*origin\s*\}\}/;
const ORIGIN_MARKS_RE = new RegExp(ORIGIN_MARK_RE.source, "g");

export const hasOriginMark = (text: string) => ORIGIN_MARK_RE.test(text);

export const SITE_PAGES = ["/", "/robots.txt", "/sitemap.xml", "/llms.txt"];

export const SITE_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": "frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
};

export function siteOrigin(requestUrl: string, pinned?: string): string {
  if (pinned) {
    try {
      const url = new URL(pinned);
      if (url.protocol === "https:" || url.protocol === "http:") return url.origin;
    } catch {
      void 0;
    }
  }
  return new URL(requestUrl).origin;
}

export const withOrigin = (text: string, origin: string) =>
  text.replace(ORIGIN_MARKS_RE, () => origin);

export const MARKDOWN_PAGE = "/llms.txt";

export const HOME_HEADERS: Readonly<Record<string, string>> = {
  Link: `<${MARKDOWN_PAGE}>; rel="alternate"; type="text/markdown"`,
  Vary: "Accept",
};

export const MARKDOWN_TYPE = "text/markdown; charset=utf-8";

export function wantsMarkdown(accept: string | null): boolean {
  if (!accept) return false;
  let markdown = 0;
  let html = 0;
  for (const range of accept.slice(0, 1024).split(",")) {
    const [type, ...params] = range.split(";").map((s) => s.trim().toLowerCase());
    const qParam = params.find((p) => p.startsWith("q="));
    const q = qParam ? Number(qParam.slice(2)) : 1;
    if (!(q >= 0 && q <= 1)) continue;
    if (type === "text/markdown") markdown = Math.max(markdown, q);
    else if (type === "text/html") html = Math.max(html, q);
  }
  return markdown > 0 && markdown >= html;
}

export const noWorldText = (origin: string) =>
  `No world here. Each world has its own MCP link, ${origin}/mcp/<code>` +
  " (a 22-character code), shown on the game's connect card: ask the person whose world it is. " +
  `How to connect and play: ${origin}${MARKDOWN_PAGE}`;

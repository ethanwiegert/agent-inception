import { onLocaleChange, t } from "./i18n.ts";
import type { Mat4 } from "./math.ts";
import type { AgentView } from "./simclient.ts";
import { injectStyles } from "./ui/dom.ts";

interface Tag {
  root: HTMLDivElement;
  name: HTMLDivElement;
  swatch: HTMLSpanElement;
  label: HTMLSpanElement;
  bubble: HTMLDivElement;
  until: number;
  lastColor: string;
  lastFollowed: boolean;
  visible: boolean;
  lastTransform: string;
}

const OVERLAY_CSS = `
.ai-tag{position:fixed;left:0;top:0;pointer-events:none;display:flex;flex-direction:column;
  align-items:center;gap:4px;transform-origin:50% 100%;will-change:transform}
.ai-name{display:inline-flex;align-items:center;gap:5px;font:600 11px/1 ui-sans-serif,system-ui;
  color:#faf4e8;background:rgba(24,22,30,.58);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
  padding:4px 9px;border-radius:999px;white-space:nowrap;pointer-events:auto;cursor:pointer;
  border:1px solid rgba(255,244,218,.22);box-shadow:0 2px 8px rgba(0,0,0,.22);
  transition:background .15s,border-color .15s;-webkit-tap-highlight-color:transparent;
  touch-action:manipulation}
.ai-swatch{width:7px;height:7px;border-radius:50%;border:1px solid rgba(255,255,255,.55);flex:none}
@media (hover:hover){.ai-name:hover{background:rgba(30,28,38,.82);border-color:rgba(255,238,196,.5)}}
.ai-name.followed{border-color:#b8df90;background:rgba(32,52,32,.82)}
.ai-bubble{max-width:min(220px,60vw);font:13px/1.35 ui-sans-serif,system-ui;color:#2c241d;
  background:rgba(253,248,236,.95);padding:7px 11px;border-radius:14px;
  border:1px solid rgba(182,148,104,.35);box-shadow:0 4px 14px rgba(16,12,8,.25);opacity:0;
  transition:opacity .3s;text-align:center}
.ai-feed{position:fixed;left:calc(12px + env(safe-area-inset-left));
  bottom:calc(62px + env(safe-area-inset-bottom));width:min(380px,calc(100vw - 24px));
  max-height:36vh;overflow:hidden;
  display:flex;flex-direction:column-reverse;gap:4px;font:12px/1.4 ui-sans-serif,system-ui,sans-serif;
  pointer-events:none;mask-image:linear-gradient(to top,#000 72%,transparent)}
.ai-feed div{background:rgba(20,19,26,.62);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
  border:1px solid rgba(255,244,218,.12);color:#ece5d8;padding:5px 10px;border-radius:10px}
.ai-feed div.you{background:rgba(42,66,46,.78);border-color:rgba(184,223,144,.38)}
.ai-feed b{color:#b8df90;font-weight:600;unicode-bidi:isolate}
.ai-feed span{unicode-bidi:isolate}
.ai-feed .err{color:#f09c8a}
.ai-feed i{color:#a89f94;font-style:normal;unicode-bidi:isolate}
@media (pointer:coarse){.ai-name{font-size:12px;padding:7px 11px}}
@media (pointer:coarse) and (hover:none){
  .ai-name:not(.followed),.ai-feed div{background:rgba(20,19,26,.84)}
  .ai-feed div.you{background:rgba(42,66,46,.88)}
  .ai-name,.ai-feed div{backdrop-filter:none;-webkit-backdrop-filter:none}
}
@media (max-width:640px){.ai-feed{left:calc(10px + env(safe-area-inset-left));
  right:calc(10px + env(safe-area-inset-right));width:auto;
  bottom:calc(114px + env(safe-area-inset-bottom));
  max-height:22vh;font-size:12px}.ai-bubble{font-size:12px}}
`;

export const TAG_HEIGHT = 2.15;
const MAX_FEED_LINES = 30;
const projectedPoint: [number, number] = [0, 0];

export function project(
  m: Mat4,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  out: [number, number],
): boolean {
  const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
  if (cw <= 0) return false;
  out[0] = ((m[0] * x + m[4] * y + m[8] * z + m[12]) / cw * 0.5 + 0.5) * width;
  out[1] = (0.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / cw * 0.5) * height;
  return true;
}

export class Overlay {
  private tags = new Map<number, Tag>();
  private seen = new Set<number>();
  private feed: HTMLDivElement;

  constructor(private onSelect: (agentId: number) => void) {
    injectStyles(OVERLAY_CSS);
    this.feed = document.createElement("div");
    this.feed.className = "ai-feed";
    document.body.append(this.feed);
    onLocaleChange(() => {
      for (const tag of this.tags.values()) {
        tag.name.title = t("overlay.follow", { name: tag.label.textContent ?? "" });
      }
    });
  }

  say(agentId: number, text: string, now: number) {
    const tag = this.tags.get(agentId);
    if (!tag) return;
    tag.bubble.textContent = text;
    tag.bubble.style.opacity = "1";
    tag.until = now + 5000 + text.length * 60;
  }

  log(who: string, text: string, isError = false, tone?: "you") {
    const newest = this.feed.firstElementChild as HTMLDivElement | null;
    const key = `${who}\u0000${text}\u0000${isError}\u0000${tone ?? ""}`;
    if (newest?.dataset.key === key) {
      const count = Number(newest.dataset.count ?? 1) + 1;
      newest.dataset.count = String(count);
      newest.querySelector("i")!.textContent = ` ×${count}`;
      return;
    }
    const line = document.createElement("div");
    line.dataset.key = key;
    if (tone) line.className = tone;
    const name = document.createElement("b");
    name.dir = "auto";
    name.textContent = who;
    const body = document.createElement("span");
    body.dir = "auto";
    body.textContent = text;
    if (isError) body.className = "err";
    const repeat = document.createElement("i");
    repeat.dir = "ltr";
    line.append(name, " ", body, repeat);
    this.feed.prepend(line);
    while (this.feed.childElementCount > MAX_FEED_LINES) this.feed.lastElementChild!.remove();
  }

  update(
    agents: AgentView[],
    viewProj: Mat4,
    width: number,
    height: number,
    now: number,
    followed: number | null,
  ) {
    const seen = this.seen;
    seen.clear();
    for (const a of agents) {
      seen.add(a.id);
      let tag = this.tags.get(a.id);
      if (!tag) tag = this.createTag(a);
      const swatchColor = a.floatsee.colors.primary;
      if (tag.lastColor !== swatchColor) {
        tag.lastColor = swatchColor;
        tag.swatch.style.background = swatchColor;
      }
      if (tag.label.textContent !== a.name) {
        tag.label.textContent = a.name;
        tag.name.title = t("overlay.follow", { name: a.name });
      }
      const isFollowed = a.id === followed;
      if (tag.lastFollowed !== isFollowed) {
        tag.lastFollowed = isFollowed;
        tag.name.classList.toggle("followed", isFollowed);
      }
      if (!project(viewProj, a.x, a.y + TAG_HEIGHT, a.z, width, height, projectedPoint)) {
        if (tag.visible) {
          tag.visible = false;
          tag.root.style.display = "none";
        }
        continue;
      }
      if (!tag.visible) {
        tag.visible = true;
        tag.root.style.display = "";
      }
      const transform = `translate(${projectedPoint[0]}px, ${
        projectedPoint[1]
      }px) translate(-50%, -100%)`;
      if (tag.lastTransform !== transform) {
        tag.lastTransform = transform;
        tag.root.style.transform = transform;
      }
      if (tag.until && now > tag.until) {
        tag.bubble.style.opacity = "0";
        tag.until = 0;
      }
    }
    for (const [id, tag] of this.tags) {
      if (!seen.has(id)) {
        tag.root.remove();
        this.tags.delete(id);
      }
    }
  }

  private createTag(a: AgentView): Tag {
    const root = document.createElement("div");
    root.className = "ai-tag";
    const bubble = document.createElement("div");
    bubble.className = "ai-bubble";
    bubble.dir = "auto";
    const name = document.createElement("div");
    name.className = "ai-name";
    const swatch = document.createElement("span");
    swatch.className = "ai-swatch";
    swatch.style.background = a.floatsee.colors.primary;
    const label = document.createElement("span");
    label.dir = "auto";
    label.textContent = a.name;
    name.append(swatch, label);
    name.title = t("overlay.follow", { name: a.name });
    name.onclick = () => this.onSelect(a.id);
    root.append(bubble, name);
    document.body.append(root);
    const tag: Tag = {
      root,
      name,
      swatch,
      label,
      bubble,
      until: 0,
      lastColor: a.floatsee.colors.primary,
      lastFollowed: false,
      visible: true,
      lastTransform: "",
    };
    this.tags.set(a.id, tag);
    return tag;
  }
}

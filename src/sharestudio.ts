/**
 * World Chronicle & Share Studio: per-world IndexedDB keyframe store, handcrafted painterly
 * postcard live studio, and zero-dependency MediaRecorder timelapse / clip exporter.
 */

import { isRtlPack, onLocaleChange, t } from "./i18n.ts";
import {
  captureDimensionsFor,
  POSTCARD_ASPECTS,
  POSTCARD_THEMES,
  type PostcardAspect,
  type PostcardData,
  postcardFilename,
  type PostcardTheme,
  type PostcardVillager,
  renderPostcard,
  sanitizePostcardText,
} from "./postcard.ts";

export interface ChronicleFrame {
  id?: number;
  at: number;
  label: string;
  jpeg: string; // base64 JPEG/PNG, never world secrets or links
  slot?: number;
  seed?: number;
  day?: number;
  kind?: string; // "daily" | "manual" | WorldMoment["kind"]
}

export interface ShareWorldSnapshot {
  slot: number;
  seed: number;
  worldName: string;
  day: number;
  timeOfDay: number;
  clouds: number;
  rain: number;
  levelLabel: string;
  villagers: PostcardVillager[];
}

export interface ShareStudioOptions {
  canvas: HTMLCanvasElement;
  capture: (width: number, height: number) => Promise<string>;
  snapshot: () => ShareWorldSnapshot;
  onOpenChange?: (open: boolean) => void;
}

export const CHRONICLE_CAP = 120;
const MOMENT_COOLDOWN_MS = 15_000;
const MILESTONE_KINDS = new Set([
  "first_join",
  "village_level",
  "big_build",
  "first_harvest",
  "boat_launch",
  "proposal_passed",
  "wish_done",
]);

/** Pick frame IDs to evict so at most `cap` frames remain, dropping oldest non-milestones first. */
export function pickEvictions(frames: ChronicleFrame[], cap: number): number[] {
  const excess = frames.length - cap;
  if (excess <= 0) return [];
  const sorted = [...frames].sort((a, b) => a.at - b.at);
  const routine = sorted.filter((f) => !f.kind || !MILESTONE_KINDS.has(f.kind));
  const milestones = sorted.filter((f) => f.kind && MILESTONE_KINDS.has(f.kind));
  const ordered = [...routine, ...milestones];
  const drop: number[] = [];
  for (const f of ordered) {
    if (drop.length >= excess) break;
    if (f.id !== undefined) drop.push(f.id);
  }
  return drop;
}

/** Pick the best browser-native MediaRecorder MIME type & container extension, or null. */
export function selectRecorderMime(
  isSupported?: (mime: string) => boolean,
): { mimeType: string; ext: "mp4" | "webm" } | null {
  const check = isSupported ??
    ((m: string) =>
      typeof MediaRecorder !== "undefined" &&
      typeof MediaRecorder.isTypeSupported === "function" &&
      MediaRecorder.isTypeSupported(m));
  if (!isSupported && typeof MediaRecorder === "undefined") return null;
  const candidates: { mimeType: string; ext: "mp4" | "webm" }[] = [
    { mimeType: "video/mp4;codecs=avc1.42E01E", ext: "mp4" },
    { mimeType: "video/mp4", ext: "mp4" },
    { mimeType: "video/webm;codecs=vp9", ext: "webm" },
    { mimeType: "video/webm;codecs=vp8", ext: "webm" },
    { mimeType: "video/webm", ext: "webm" },
  ];
  for (const c of candidates) {
    try {
      if (check(c.mimeType)) return c;
    } catch { /* unsupported candidate */ }
  }
  return null;
}

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("agent-inception-chronicle", 1);
    req.onupgradeneeded = () =>
      req.result.createObjectStore("frames", { keyPath: "id", autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store<T>(
  mode: IDBTransactionMode,
  run: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const d = await db();
  return await new Promise((resolve, reject) => {
    const tx = d.transaction("frames", mode), req = run(tx.objectStore("frames"));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => d.close();
  });
}

function belongsToWorld(f: ChronicleFrame, slot: number, seed: number): boolean {
  if (f.slot !== undefined && f.slot !== slot) return false;
  if (f.seed !== undefined && seed > 0 && f.seed !== seed) return false;
  return true;
}

export async function chronicleAdd(
  jpeg: string,
  label: string,
  meta?: { slot?: number; seed?: number; day?: number; kind?: string },
): Promise<ChronicleFrame> {
  const entry: ChronicleFrame = {
    at: Date.now(),
    label: sanitizePostcardText(label, 80) || "Island moment",
    jpeg,
    slot: meta?.slot,
    seed: meta?.seed,
    day: meta?.day,
    kind: meta?.kind,
  };
  const id = await store("readwrite", (s) => s.add(entry) as IDBRequest<number>);
  entry.id = id;
  const all = await chronicleList();
  const scoped = meta?.slot !== undefined
    ? all.filter((f) => f.slot === undefined || f.slot === meta.slot)
    : all;
  for (const dropId of pickEvictions(scoped, CHRONICLE_CAP)) {
    await store("readwrite", (s) => s.delete(dropId));
  }
  return entry;
}

export async function chronicleList(slot?: number, seed?: number): Promise<ChronicleFrame[]> {
  const all = await store("readonly", (s) => s.getAll() as IDBRequest<ChronicleFrame[]>);
  const filtered = slot !== undefined ? all.filter((f) => belongsToWorld(f, slot, seed ?? 0)) : all;
  return filtered.sort((a, b) => a.at - b.at);
}

/** Delete every Chronicle frame saved for `slot` (called when deleting/importing a world slot). */
export async function chronicleClearSlot(slot: number): Promise<void> {
  try {
    const all = await store("readonly", (s) => s.getAll() as IDBRequest<ChronicleFrame[]>);
    for (const f of all) {
      if (f.slot === slot && f.id !== undefined) {
        await store("readwrite", (s) => s.delete(f.id!));
      }
    }
  } catch { /* IndexedDB may be unavailable in restricted contexts */ }
}

const css = `
.ai-studio{position:fixed;right:calc(12px + env(safe-area-inset-right));
  bottom:calc(102px + env(safe-area-inset-bottom));width:min(416px,calc(100vw - 24px));
  max-height:calc(100vh - 126px);max-height:calc(100dvh - 126px);overflow:auto;z-index:9;
  background:rgba(24,22,30,.92);color:#f4eadb;border:1px solid rgba(255,244,218,.22);
  border-radius:16px;padding:12px 14px;font:12.5px/1.45 ui-sans-serif,system-ui,sans-serif;
  backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);
  box-shadow:0 12px 42px rgba(8,6,14,.55);box-sizing:border-box;
  overscroll-behavior:contain;-webkit-overflow-scrolling:touch}
.ai-studio-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}
.ai-studio-head h3{margin:0;font:600 14px/1.25 Georgia,"Palatino Linotype",serif;color:#faf2e2;
  letter-spacing:.01em}
.ai-studio-close{width:28px;height:28px;border-radius:9px;border:1px solid rgba(255,244,218,.2);
  background:rgba(255,255,255,.06);color:#f4eadb;font:600 16px/1 ui-sans-serif,system-ui;
  cursor:pointer;display:grid;place-items:center;padding:0;flex:none}
.ai-studio button{border:1px solid rgba(255,244,218,.2);border-radius:9px;
  background:rgba(255,255,255,.08);color:inherit;padding:6px 10px;font:600 12px/1.2 inherit;
  cursor:pointer;transition:background .15s,border-color .15s,transform .1s;
  -webkit-tap-highlight-color:transparent}
.ai-studio button:disabled{opacity:.48;cursor:default}
@media (hover:hover){.ai-studio button:not(:disabled):hover{background:rgba(255,244,218,.16);
  border-color:rgba(255,244,218,.42)}}
.ai-studio button.on{background:rgba(215,182,107,.32);border-color:#e7ca83;color:#fff9ec}
.ai-studio button.primary{background:rgba(86,126,78,.72);border-color:#b8df90;color:#fbf8ef}
@media (hover:hover){.ai-studio button.primary:not(:disabled):hover{background:rgba(98,144,88,.88)}}
.ai-studio button.recording{background:rgba(176,66,54,.72);border-color:#f09c8a;color:#fff}
.ai-studio input[type="text"]{width:100%;box-sizing:border-box;margin:6px 0;padding:7px 10px;
  border-radius:9px;border:1px solid rgba(255,244,218,.22);background:rgba(12,11,18,.68);
  color:#faf4e8;font:13px/1.35 inherit}
.ai-studio input[type="text"]:focus{outline:2px solid rgba(231,202,131,.65);outline-offset:0}
.ai-tabs{display:flex;gap:5px;margin:0 0 9px}
.ai-tabs button{flex:1;padding:6px 8px}
.ai-row{display:flex;flex-wrap:wrap;gap:5px;align-items:center;margin:6px 0}
.ai-row.spread{justify-content:space-between}
.ai-pill-group{display:inline-flex;gap:4px;flex-wrap:wrap}
.ai-toggle{display:inline-flex;align-items:center;gap:5px;font-size:12px;color:#dfd4c2;
  cursor:pointer;user-select:none;padding:2px 4px}
.ai-toggle input{accent-color:#b8df90;margin:0}
.ai-stage{position:relative;margin:7px 0;border-radius:11px;overflow:hidden;
  background:rgba(10,9,16,.55);border:1px solid rgba(255,244,218,.14);
  display:grid;place-items:center;min-height:130px}
.ai-postcard-preview{display:block;max-width:100%;max-height:280px;width:auto;height:auto;
  border-radius:8px;box-shadow:0 6px 20px rgba(0,0,0,.38)}
.ai-preview{display:block;width:100%;max-height:230px;object-fit:contain;border-radius:9px}
.ai-video{display:block;width:100%;max-height:230px;border-radius:9px;margin:7px 0;background:#09080e}
.ai-strip{display:flex;gap:6px;overflow-x:auto;padding:6px 2px;scrollbar-width:thin}
.ai-thumb{position:relative;flex:none;border:2px solid transparent;border-radius:8px;
  padding:0;background:none;overflow:hidden}
.ai-thumb.on{border-color:#e7ca83}
.ai-thumb img{display:block;width:86px;height:56px;object-fit:cover}
.ai-thumb .star{position:absolute;top:3px;right:3px;font-size:10px;line-height:1;
  background:rgba(24,22,30,.78);color:#f3cb6c;padding:2px 4px;border-radius:999px}
.ai-note{color:#bcb2a5;font-size:11.5px;margin:6px 0 0}
.ai-status{color:#e7ca83;font-size:12px;margin:5px 0 0;min-height:16px}
@media (pointer:coarse){
  .ai-studio{bottom:calc(114px + env(safe-area-inset-bottom));font-size:13px}
  .ai-studio button{min-height:36px;padding:7px 11px}
  .ai-studio input[type="text"]{font-size:16px;min-height:38px}
}
@media (max-width:640px){
  .ai-studio{left:calc(8px + env(safe-area-inset-left));
    right:calc(8px + env(safe-area-inset-right));width:auto;
    max-height:calc(100dvh - 132px)}
}`;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Image decode failed"));
    img.src = src;
  });
}

function canvasToBlob(c: HTMLCanvasElement, type = "image/png"): Promise<Blob> {
  return new Promise((resolve, reject) => {
    c.toBlob((b) => (b ? resolve(b) : reject(new Error("Canvas export failed"))), type);
  });
}

export function createShareStudio(opts: ShareStudioOptions) {
  const { canvas, capture, snapshot, onOpenChange } = opts;
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);

  const panel = document.createElement("section");
  panel.className = "ai-studio";
  panel.setAttribute("role", "dialog");
  panel.hidden = true;
  document.body.append(panel);

  let selected: ChronicleFrame | null = null;
  let tab: "postcard" | "chronicle" | "timelapse" = "postcard";
  let aspect: PostcardAspect = "3:2";
  let theme: PostcardTheme = "botanical";
  let showVillagers = true;
  let showSeed = false;
  let captionText = t("share.defaultCaption");
  let captionEdited = false;
  let lastMomentMs = 0;
  let busy = false;
  let statusNote = "";
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  let copiedFlash = false;
  let clipUrl: string | null = null;
  let clipExt: "mp4" | "webm" = "webm";
  let activeStop: (() => void) | null = null;
  let activeCountdown = 0;
  let renderSeq = 0;

  // Reusable full-resolution postcard canvas (preview scales via CSS, download exports full-res).
  const postcardCanvas = document.createElement("canvas");
  postcardCanvas.className = "ai-postcard-preview";

  function buildPostcardData(): PostcardData {
    const snap = snapshot();
    const day = selected?.day ?? snap.day;
    return {
      worldName: snap.worldName,
      day,
      timeOfDay: snap.timeOfDay,
      clouds: snap.clouds,
      rain: snap.rain,
      levelLabel: snap.levelLabel,
      greetingLabel: t("share.greetings"),
      dayLabel: t("share.dayStamp", { day }),
      seedLabel: t("share.seedStamp", { seed: snap.seed }),
      seed: snap.seed,
      caption: captionText,
      aspect,
      theme,
      showSeed,
      showVillagers,
      villagers: snap.villagers,
      rtl: isRtlPack(),
      credit: "agent-inception",
    };
  }

  async function paintPostcardPreview(): Promise<boolean> {
    if (!selected) return false;
    const seq = ++renderSeq;
    try {
      const img = await loadImage(`data:image/jpeg;base64,${selected.jpeg}`);
      if (seq !== renderSeq) return false;
      const ctx = postcardCanvas.getContext("2d");
      if (!ctx) return false;
      renderPostcard(ctx, img, buildPostcardData());
      return true;
    } catch {
      return false;
    }
  }

  async function snapFreshFrame(label = "Spectator capture", kind = "manual") {
    if (busy) return;
    busy = true;
    try {
      const [w, h] = captureDimensionsFor(aspect);
      const jpeg = await capture(w, h);
      const snap = snapshot();
      selected = await chronicleAdd(jpeg, label, {
        slot: snap.slot,
        seed: snap.seed,
        day: snap.day,
        kind,
      });
    } finally {
      busy = false;
    }
  }

  function setOpen(next: boolean) {
    if (panel.hidden === !next) return;
    panel.hidden = !next;
    onOpenChange?.(next);
    if (next) {
      void (async () => {
        const snap = snapshot();
        const frames = await chronicleList(snap.slot, snap.seed);
        if (!frames.length && !busy) {
          await snapFreshFrame(
            snap.worldName ? `Day ${snap.day} · ${snap.worldName}` : "Live view",
          );
        }
        await render();
      })();
    }
  }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !panel.hidden) setOpen(false);
  });

  onLocaleChange(() => {
    if (!captionEdited) captionText = t("share.defaultCaption");
    if (!panel.hidden) void render();
  });

  async function render() {
    const snap = snapshot();
    const frames = await chronicleList(snap.slot, snap.seed);
    if (selected && !frames.some((f) => f.id === selected!.id)) selected = null;
    selected ??= frames[frames.length - 1] ?? null;

    panel.textContent = "";
    panel.setAttribute("aria-label", t("share.title"));

    // Header row with title + crisp close button.
    const head = document.createElement("div");
    head.className = "ai-studio-head";
    const title = document.createElement("h3");
    title.textContent = t("share.title");
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "ai-studio-close";
    closeBtn.textContent = "×";
    closeBtn.title = t("share.close");
    closeBtn.setAttribute("aria-label", t("share.close"));
    closeBtn.onclick = () => setOpen(false);
    head.append(title, closeBtn);
    panel.append(head);

    // 3 Tabs: Postcard · Chronicle · Timelapse
    const tabs = document.createElement("div");
    tabs.className = "ai-tabs";
    for (
      const [id, label] of [
        ["postcard", t("share.tabPostcard")],
        ["chronicle", t("share.tabChronicle")],
        ["timelapse", t("share.tabTimelapse")],
      ] as const
    ) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.classList.toggle("on", tab === id);
      b.onclick = () => {
        tab = id;
        statusNote = "";
        void render();
      };
      tabs.append(b);
    }
    panel.append(tabs);

    if (tab === "postcard") {
      renderPostcardTab(frames);
    } else if (tab === "chronicle") {
      renderChronicleTab(frames);
    } else {
      renderTimelapseTab(frames);
    }

    if (statusNote) {
      const st = document.createElement("p");
      st.className = "ai-status";
      st.textContent = statusNote;
      panel.append(st);
    }

    const kept = document.createElement("p");
    kept.className = "ai-note";
    kept.textContent = t("share.keptCount", { count: frames.length, cap: CHRONICLE_CAP });
    panel.append(kept);
  }

  function renderAspectRow(onChange: () => void) {
    const row = document.createElement("div");
    row.className = "ai-pill-group";
    for (const a of POSTCARD_ASPECTS) {
      const b = document.createElement("button");
      b.type = "button";
      b.dir = "ltr";
      b.textContent = a;
      b.classList.toggle("on", aspect === a);
      b.onclick = () => {
        aspect = a;
        onChange();
      };
      row.append(b);
    }
    return row;
  }

  function renderPostcardTab(frames: ChronicleFrame[]) {
    // Aspect ratio & theme mood controls.
    const topBar = document.createElement("div");
    topBar.className = "ai-row spread";
    const aspects = renderAspectRow(() => {
      void render();
    });
    const snapBtn = document.createElement("button");
    snapBtn.type = "button";
    snapBtn.textContent = t("share.snapFresh");
    snapBtn.disabled = busy;
    snapBtn.onclick = async () => {
      snapBtn.disabled = true;
      await snapFreshFrame();
      await render();
    };
    topBar.append(aspects, snapBtn);
    panel.append(topBar);

    const themeBar = document.createElement("div");
    themeBar.className = "ai-row spread";
    const themeGroup = document.createElement("div");
    themeGroup.className = "ai-pill-group";
    const themeKeys: Record<PostcardTheme, Parameters<typeof t>[0]> = {
      botanical: "share.themeBotanical",
      twilight: "share.themeTwilight",
      clean: "share.themeClean",
    };
    for (const th of POSTCARD_THEMES) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = t(themeKeys[th]);
      b.classList.toggle("on", theme === th);
      b.onclick = () => {
        theme = th;
        void render();
      };
      themeGroup.append(b);
    }
    const toggles = document.createElement("div");
    toggles.className = "ai-pill-group";
    const makeToggle = (label: string, checked: boolean, onToggle: (v: boolean) => void) => {
      const l = document.createElement("label");
      l.className = "ai-toggle";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = checked;
      cb.onchange = () => onToggle(cb.checked);
      l.append(cb, label);
      return l;
    };
    toggles.append(
      makeToggle(t("share.showVillagers"), showVillagers, (v) => {
        showVillagers = v;
        void paintPostcardPreview();
      }),
      makeToggle(t("share.showSeed"), showSeed, (v) => {
        showSeed = v;
        void paintPostcardPreview();
      }),
    );
    themeBar.append(themeGroup, toggles);
    panel.append(themeBar);

    if (!selected) {
      const p = document.createElement("p");
      p.className = "ai-note";
      p.textContent = t("share.empty");
      panel.append(p);
      return;
    }

    // Live handcrafted postcard preview!
    const stage = document.createElement("div");
    stage.className = "ai-stage";
    stage.append(postcardCanvas);
    panel.append(stage);
    void paintPostcardPreview();

    // Caption field (persists across switches, live-updates postcard preview).
    const caption = document.createElement("input");
    caption.type = "text";
    caption.value = captionText;
    caption.placeholder = t("share.captionPlaceholder");
    caption.maxLength = 96;
    caption.oninput = () => {
      captionText = caption.value;
      captionEdited = true;
      void paintPostcardPreview();
    };
    panel.append(caption);

    // One-click Share Bar: Download PNG · Copy Image · Native Share…
    const actions = document.createElement("div");
    actions.className = "ai-row";

    const downloadBtn = document.createElement("button");
    downloadBtn.type = "button";
    downloadBtn.className = "primary";
    downloadBtn.textContent = t("share.downloadPostcard");
    downloadBtn.onclick = async () => {
      await paintPostcardPreview();
      const snap = snapshot();
      const a = document.createElement("a");
      a.download = postcardFilename(snap.worldName, selected?.day ?? snap.day, aspect, "png");
      a.href = postcardCanvas.toDataURL("image/png");
      a.click();
    };
    actions.append(downloadBtn);

    if (typeof navigator !== "undefined" && navigator.clipboard && "ClipboardItem" in globalThis) {
      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.textContent = copiedFlash ? t("share.copied") : t("share.copyImage");
      copyBtn.onclick = async () => {
        try {
          await paintPostcardPreview();
          const blob = await canvasToBlob(postcardCanvas, "image/png");
          await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
          copiedFlash = true;
          copyBtn.textContent = t("share.copied");
          clearTimeout(copiedTimer);
          copiedTimer = setTimeout(() => {
            copiedFlash = false;
            copyBtn.textContent = t("share.copyImage");
          }, 2200);
        } catch {
          // Clipboard write blocked: fall back to PNG download silently.
          downloadBtn.click();
        }
      };
      actions.append(copyBtn);
    }

    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      const shareBtn = document.createElement("button");
      shareBtn.type = "button";
      shareBtn.textContent = t("share.nativeShare");
      shareBtn.onclick = async () => {
        try {
          await paintPostcardPreview();
          const snap = snapshot();
          const blob = await canvasToBlob(postcardCanvas, "image/png");
          const name = postcardFilename(snap.worldName, selected?.day ?? snap.day, aspect, "png");
          const file = new File([blob], name, { type: "image/png" });
          const payload: ShareData = {
            files: [file],
            title: sanitizePostcardText(snap.worldName, 60) || "agent-inception",
            text: sanitizePostcardText(captionText, 96),
          };
          if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
            await navigator.share(payload);
          } else {
            downloadBtn.click();
          }
        } catch { /* user cancelled native share */ }
      };
      actions.append(shareBtn);
    }

    panel.append(actions);

    // Compact Chronicle frame picker strip when > 1 frame exists.
    if (frames.length > 1) {
      panel.append(buildFilmstrip(frames));
    }
  }

  function buildFilmstrip(frames: ChronicleFrame[]): HTMLElement {
    const strip = document.createElement("div");
    strip.className = "ai-strip";
    for (const f of frames.slice(-24).reverse()) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ai-thumb";
      btn.classList.toggle("on", selected?.id === f.id);
      const img = document.createElement("img");
      img.src = `data:image/jpeg;base64,${f.jpeg}`;
      img.alt = f.label;
      btn.title = `${f.label} — ${new Date(f.at).toLocaleString()}`;
      btn.append(img);
      if (f.kind && MILESTONE_KINDS.has(f.kind)) {
        const star = document.createElement("span");
        star.className = "star";
        star.textContent = "★";
        btn.append(star);
      }
      btn.onclick = () => {
        selected = f;
        void render();
      };
      strip.append(btn);
    }
    return strip;
  }

  function renderChronicleTab(frames: ChronicleFrame[]) {
    const bar = document.createElement("div");
    bar.className = "ai-row";
    const snapBtn = document.createElement("button");
    snapBtn.type = "button";
    snapBtn.className = "primary";
    snapBtn.textContent = t("share.captureNow");
    snapBtn.disabled = busy;
    snapBtn.onclick = async () => {
      snapBtn.disabled = true;
      await snapFreshFrame();
      await render();
    };
    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.textContent = t("share.clearOldest");
    clearBtn.disabled = frames.length === 0;
    clearBtn.onclick = async () => {
      const oldest = frames.slice(0, 12);
      for (const old of oldest) {
        if (old.id !== undefined) await store("readwrite", (s) => s.delete(old.id!));
      }
      if (selected && oldest.some((o) => o.id === selected!.id)) selected = null;
      await render();
    };
    bar.append(snapBtn, clearBtn);
    panel.append(bar);

    if (!frames.length) {
      const p = document.createElement("p");
      p.className = "ai-note";
      p.textContent = t("share.empty");
      panel.append(p);
      return;
    }

    panel.append(buildFilmstrip(frames));
    if (selected) {
      const img = document.createElement("img");
      img.className = "ai-preview";
      img.src = `data:image/jpeg;base64,${selected.jpeg}`;
      img.alt = selected.label;
      const cap = document.createElement("p");
      cap.className = "ai-note";
      cap.textContent = `${selected.label} · ${new Date(selected.at).toLocaleString()}`;
      panel.append(img, cap);
    }
  }

  function setClipBlob(blob: Blob, ext: "mp4" | "webm") {
    if (clipUrl) URL.revokeObjectURL(clipUrl);
    clipUrl = URL.createObjectURL(blob);
    clipExt = ext;
  }

  async function stitchChronicleTimelapse(frames: ChronicleFrame[]) {
    const mime = selectRecorderMime();
    if (!mime) {
      statusNote = t("share.recorderUnsupported");
      await render();
      return;
    }
    if (frames.length < 2) {
      statusNote = t("share.needMoreFrames");
      await render();
      return;
    }
    busy = true;
    statusNote = t("share.rendering");
    await render();
    try {
      const dims: Record<PostcardAspect, [number, number]> = {
        "3:2": [1080, 720],
        "16:9": [1280, 720],
        "1:1": [900, 900],
        "9:16": [720, 1280],
      };
      const [w, h] = dims[aspect];
      const exportCanvas = document.createElement("canvas");
      exportCanvas.width = w;
      exportCanvas.height = h;
      const ctx = exportCanvas.getContext("2d")!;
      const decoded: { img: HTMLImageElement; frame: ChronicleFrame }[] = [];
      for (const f of frames.slice(-36)) {
        try {
          decoded.push({ img: await loadImage(`data:image/jpeg;base64,${f.jpeg}`), frame: f });
        } catch { /* skip corrupt frame */ }
      }
      if (decoded.length < 2) {
        statusNote = t("share.needMoreFrames");
        return;
      }

      const stream = exportCanvas.captureStream(30);
      const rec = new MediaRecorder(stream, {
        mimeType: mime.mimeType,
        videoBitsPerSecond: 5_000_000,
      });
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      const stopped = new Promise<void>((resolve) => {
        rec.onstop = () => resolve();
      });
      rec.start();

      const snap = snapshot();
      const worldTitle = sanitizePostcardText(snap.worldName, 40) || "Agent Island";
      const drawCover = (img: HTMLImageElement, alpha: number) => {
        ctx.save();
        ctx.globalAlpha = alpha;
        const sr = img.width / img.height;
        const tr = w / h;
        let sw = img.width, sh = img.height, sx = 0, sy = 0;
        if (sr > tr) sw = img.height * tr, sx = (img.width - sw) / 2;
        else sh = img.width / tr, sy = (img.height - sh) / 2;
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
        ctx.restore();
      };
      const drawBanner = (label: string) => {
        ctx.save();
        ctx.fillStyle = "rgba(24, 20, 28, 0.72)";
        ctx.fillRect(24, h - 72, Math.min(w - 48, 520), 46);
        ctx.strokeStyle = "rgba(232, 196, 118, 0.5)";
        ctx.lineWidth = 1.2;
        ctx.strokeRect(24, h - 72, Math.min(w - 48, 520), 46);
        ctx.fillStyle = "#faf2e2";
        ctx.font = '600 18px Georgia, "Palatino Linotype", serif';
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(`${worldTitle}  ·  ${sanitizePostcardText(label, 48)}`, 40, h - 49, 488);
        ctx.restore();
      };

      const holdMs = Math.max(240, Math.min(850, Math.round(7000 / decoded.length)));
      const steps = Math.max(4, Math.round(holdMs / 33));
      for (let i = 0; i < decoded.length; i++) {
        const cur = decoded[i];
        const prev = i > 0 ? decoded[i - 1] : null;
        for (let s = 0; s < steps; s++) {
          const blend = prev && s < 4 ? (s + 1) / 4 : 1;
          if (prev && blend < 1) drawCover(prev.img, 1);
          drawCover(cur.img, blend);
          drawBanner(cur.frame.label);
          await new Promise((r) => setTimeout(r, 33));
        }
      }
      rec.stop();
      await stopped;
      setClipBlob(new Blob(chunks, { type: mime.mimeType }), mime.ext);
      statusNote = "";
    } finally {
      busy = false;
      await render();
    }
  }

  function startLiveClip() {
    if (activeStop) {
      activeStop();
      return;
    }
    const mime = selectRecorderMime();
    if (!mime || typeof canvas.captureStream !== "function") {
      statusNote = t("share.recorderUnsupported");
      void render();
      return;
    }
    const stream = canvas.captureStream(30);
    const rec = new MediaRecorder(stream, {
      mimeType: mime.mimeType,
      videoBitsPerSecond: 5_000_000,
    });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    activeCountdown = 8;
    const interval = setInterval(() => {
      activeCountdown = Math.max(0, activeCountdown - 1);
      if (activeCountdown === 0) stop();
      else void render();
    }, 1000);
    const stop = () => {
      clearInterval(interval);
      activeStop = null;
      if (rec.state !== "inactive") rec.stop();
    };
    activeStop = stop;
    rec.onstop = () => {
      clearInterval(interval);
      activeStop = null;
      setClipBlob(new Blob(chunks, { type: mime.mimeType }), mime.ext);
      statusNote = "";
      void render();
    };
    rec.start();
    void render();
  }

  function renderTimelapseTab(frames: ChronicleFrame[]) {
    const aspectRow = document.createElement("div");
    aspectRow.className = "ai-row";
    aspectRow.append(renderAspectRow(() => void render()));
    panel.append(aspectRow);

    const actions = document.createElement("div");
    actions.className = "ai-row";

    const stitchBtn = document.createElement("button");
    stitchBtn.type = "button";
    stitchBtn.className = "primary";
    stitchBtn.textContent = busy ? t("share.rendering") : t("share.stitchTimelapse");
    stitchBtn.disabled = busy || activeStop !== null || frames.length < 2;
    stitchBtn.onclick = () => void stitchChronicleTimelapse(frames);

    const liveBtn = document.createElement("button");
    liveBtn.type = "button";
    liveBtn.classList.toggle("recording", activeStop !== null);
    liveBtn.textContent = activeStop !== null
      ? t("share.stopRecording", { sec: activeCountdown })
      : t("share.recordTimelapse");
    liveBtn.disabled = busy;
    liveBtn.onclick = () => startLiveClip();

    actions.append(stitchBtn, liveBtn);
    panel.append(actions);

    if (frames.length < 2 && !clipUrl) {
      const hint = document.createElement("p");
      hint.className = "ai-note";
      hint.textContent = t("share.needMoreFrames");
      panel.append(hint);
    }

    if (clipUrl) {
      const video = document.createElement("video");
      video.className = "ai-video";
      video.src = clipUrl;
      video.controls = true;
      video.loop = true;
      video.muted = true;
      video.playsInline = true;
      const dl = document.createElement("button");
      dl.type = "button";
      dl.className = "primary";
      dl.textContent = t("share.downloadClip");
      dl.onclick = () => {
        const snap = snapshot();
        const a = document.createElement("a");
        a.download = postcardFilename(snap.worldName, snap.day, aspect, clipExt, "timelapse");
        a.href = clipUrl!;
        a.click();
      };
      panel.append(video, dl);
    }
  }

  return {
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle: () => setOpen(Boolean(panel.hidden)),
    isOpen: () => !panel.hidden,
    async moment(label: string, kind = "daily") {
      if (document.hidden || busy) return;
      const now = Date.now();
      const snap = snapshot();
      if (!snap.worldName) return;
      if (kind !== "daily" && now - lastMomentMs < MOMENT_COOLDOWN_MS) return;
      try {
        if (kind === "daily") {
          const existing = await chronicleList(snap.slot, snap.seed);
          if (existing.some((f) => f.day === snap.day && f.kind === "daily")) return;
        }
        lastMomentMs = now;
        const jpeg = await capture(1200, 800);
        await chronicleAdd(jpeg, label, {
          slot: snap.slot,
          seed: snap.seed,
          day: snap.day,
          kind,
        });
        if (!panel.hidden) await render();
      } catch { /* chronicle capture is best-effort */ }
    },
    /** Render a full-res postcard PNG data URL of the current view (used by harnesses/tests). */
    async renderPostcardDataUrl(
      override?: Partial<{
        aspect: PostcardAspect;
        theme: PostcardTheme;
        caption: string;
        showSeed: boolean;
        showVillagers: boolean;
      }>,
    ): Promise<string> {
      const prevAspect = aspect, prevTheme = theme, prevCaption = captionText;
      const prevSeed = showSeed, prevVillagers = showVillagers;
      if (override?.aspect) aspect = override.aspect;
      if (override?.theme) theme = override.theme;
      if (override?.caption !== undefined) captionText = override.caption;
      if (override?.showSeed !== undefined) showSeed = override.showSeed;
      if (override?.showVillagers !== undefined) showVillagers = override.showVillagers;
      try {
        const [w, h] = captureDimensionsFor(aspect);
        const jpeg = await capture(w, h);
        const img = await loadImage(`data:image/jpeg;base64,${jpeg}`);
        const c = document.createElement("canvas");
        const ctx = c.getContext("2d")!;
        renderPostcard(ctx, img, buildPostcardData());
        return c.toDataURL("image/png");
      } finally {
        aspect = prevAspect;
        theme = prevTheme;
        captionText = prevCaption;
        showSeed = prevSeed;
        showVillagers = prevVillagers;
      }
    },
  };
}

import {
  CHRONICLE_CAP,
  chronicleAdd,
  chronicleClearSlot,
  chronicleDeleteMany,
  type ChronicleFrame,
  chronicleList,
  MILESTONE_KINDS,
  pickEvictions,
} from "./chronicle_db.ts";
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
import { injectStyles } from "./ui/dom.ts";
import {
  canvasToBlob,
  loadImage,
  selectRecorderMime,
  startLiveRecorder,
  stitchTimelapse,
} from "./video_export.ts";

export {
  CHRONICLE_CAP,
  chronicleAdd,
  chronicleClearSlot,
  type ChronicleFrame,
  chronicleList,
  pickEvictions,
  selectRecorderMime,
};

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

const MOMENT_COOLDOWN_MS = 15_000;
const LIVE_CLIP_SECONDS = 8;

const STUDIO_CSS = `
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

export function createShareStudio(opts: ShareStudioOptions) {
  const { canvas, capture, snapshot, onOpenChange } = opts;
  injectStyles(STUDIO_CSS);

  const panel = document.createElement("section");
  panel.className = "ai-studio";
  panel.setAttribute("role", "dialog");
  panel.hidden = true;
  document.body.append(panel);

  let selected: ChronicleFrame | null = null;
  let cachedFrameId: number | null = null;
  let cachedFrameJpeg = "";
  let cachedImage: HTMLImageElement | null = null;
  let paintRaf = 0;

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
  let liveRecordButton: HTMLButtonElement | null = null;
  let renderSeq = 0;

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

  async function resolveSelectedImage(frame: ChronicleFrame): Promise<HTMLImageElement> {
    if (
      cachedImage &&
      cachedFrameId === (frame.id ?? null) &&
      cachedFrameJpeg === frame.jpeg
    ) {
      return cachedImage;
    }
    const img = await loadImage(`data:image/jpeg;base64,${frame.jpeg}`);
    cachedFrameId = frame.id ?? null;
    cachedFrameJpeg = frame.jpeg;
    cachedImage = img;
    return img;
  }

  async function paintPostcardPreview(): Promise<boolean> {
    if (!selected) return false;
    const frame = selected;
    const seq = ++renderSeq;
    try {
      const img = await resolveSelectedImage(frame);
      if (seq !== renderSeq) return false;
      const ctx = postcardCanvas.getContext("2d");
      if (!ctx) return false;
      renderPostcard(ctx, img, buildPostcardData());
      return true;
    } catch {
      return false;
    }
  }

  function schedulePostcardRepaint() {
    if (paintRaf) return;
    paintRaf = requestAnimationFrame(() => {
      paintRaf = 0;
      void paintPostcardPreview();
    });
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
    liveRecordButton = null;

    panel.textContent = "";
    panel.setAttribute("aria-label", t("share.title"));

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

    const tabs = document.createElement("div");
    tabs.className = "ai-tabs";
    for (
      const [id, label] of [
        ["postcard", t("share.tabPostcard")],
        ["chronicle", t("share.tabChronicle")],
        ["timelapse", t("share.tabTimelapse")],
      ] as const
    ) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = label;
      btn.classList.toggle("on", tab === id);
      btn.onclick = () => {
        tab = id;
        statusNote = "";
        void render();
      };
      tabs.append(btn);
    }
    panel.append(tabs);

    if (tab === "postcard") renderPostcardTab(frames);
    else if (tab === "chronicle") renderChronicleTab(frames);
    else renderTimelapseTab(frames);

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
      const btn = document.createElement("button");
      btn.type = "button";
      btn.dir = "ltr";
      btn.textContent = a;
      btn.classList.toggle("on", aspect === a);
      btn.onclick = () => {
        aspect = a;
        onChange();
      };
      row.append(btn);
    }
    return row;
  }

  function renderPostcardTab(frames: ChronicleFrame[]) {
    const topBar = document.createElement("div");
    topBar.className = "ai-row spread";
    const aspects = renderAspectRow(() => void render());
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
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = t(themeKeys[th]);
      btn.classList.toggle("on", theme === th);
      btn.onclick = () => {
        theme = th;
        void render();
      };
      themeGroup.append(btn);
    }
    const toggles = document.createElement("div");
    toggles.className = "ai-pill-group";
    const makeToggle = (label: string, checked: boolean, onToggle: (v: boolean) => void) => {
      const lbl = document.createElement("label");
      lbl.className = "ai-toggle";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = checked;
      cb.onchange = () => onToggle(cb.checked);
      lbl.append(cb, label);
      return lbl;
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

    const stage = document.createElement("div");
    stage.className = "ai-stage";
    stage.append(postcardCanvas);
    panel.append(stage);
    void paintPostcardPreview();

    const caption = document.createElement("input");
    caption.type = "text";
    caption.value = captionText;
    caption.placeholder = t("share.captionPlaceholder");
    caption.maxLength = 96;
    caption.oninput = () => {
      captionText = caption.value;
      captionEdited = true;
      schedulePostcardRepaint();
    };
    panel.append(caption);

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
        } catch {
          void 0;
        }
      };
      actions.append(shareBtn);
    }

    panel.append(actions);
    if (frames.length > 1) panel.append(buildFilmstrip(frames));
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
      const ids = oldest.map((f) => f.id).filter((id): id is number => id !== undefined);
      await chronicleDeleteMany(ids);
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
      const result = await stitchTimelapse(frames, aspect, snapshot().worldName, mime);
      if (!result) {
        statusNote = t("share.needMoreFrames");
        return;
      }
      setClipBlob(result.blob, result.ext);
      statusNote = "";
    } finally {
      busy = false;
      await render();
    }
  }

  function startLiveClip() {
    if (activeStop) {
      const stop = activeStop;
      activeStop = null;
      stop();
      return;
    }
    const mime = selectRecorderMime();
    if (!mime || typeof canvas.captureStream !== "function") {
      statusNote = t("share.recorderUnsupported");
      void render();
      return;
    }
    activeCountdown = LIVE_CLIP_SECONDS;
    activeStop = startLiveRecorder(canvas, mime, LIVE_CLIP_SECONDS, {
      onTick: (remaining) => {
        activeCountdown = remaining;
        if (liveRecordButton) {
          liveRecordButton.textContent = t("share.stopRecording", { sec: remaining });
        }
      },
      onComplete: (blob, ext) => {
        activeStop = null;
        setClipBlob(blob, ext);
        statusNote = "";
        void render();
      },
    });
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
    liveRecordButton = liveBtn;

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
      } catch {
        void 0;
      }
    },
    async renderPostcardDataUrl(
      override?: Partial<{
        aspect: PostcardAspect;
        theme: PostcardTheme;
        caption: string;
        showSeed: boolean;
        showVillagers: boolean;
      }>,
    ): Promise<string> {
      const prevAspect = aspect;
      const prevTheme = theme;
      const prevCaption = captionText;
      const prevSeed = showSeed;
      const prevVillagers = showVillagers;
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

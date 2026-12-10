import type { LinkState } from "./agentlink.ts";
import {
  bdi,
  type MessageKey,
  onLocaleChange,
  populateLanguageSelect,
  setLocale,
  t,
  tPlural,
} from "./i18n.ts";
import { pref, setPref } from "./prefs.ts";
import type { Wish } from "./sim/board.ts";
import type { CatalogLookup } from "./sim/catalog_types.ts";
import type { SlotInfo } from "./sim/protocol.ts";
import type { VillageStatus } from "./sim/village.ts";
import { createBoardSection } from "./ui/board_section.ts";
import { createQuickDock } from "./ui/dock.ts";
import { injectStyles, WEATHER_PRESET_CLOUDS, type WeatherPreset } from "./ui/dom.ts";
import { createWorldsSection } from "./ui/worlds_section.ts";

export interface DevHandlers {
  time: (t: number) => void;
  speed: (s: number) => void;
  worlds: {
    open: (slot: number) => void;
    create: () => void;
    remove: (slot: number) => void;
    exportWorld: (slot: number) => void;
    importWorld: (file: File) => void;
  };
  connect: () => void;
  freeVillagers: () => void;
  follow: (agentId: number | null) => void;
  villageLife: (on: boolean) => void;
  wish: (text: string, forName: string | null) => void;
  unpin: (id: number) => void;
  hideReply: (wish: number, index: number, hidden: boolean) => void;
  quality: (q: "auto" | "low" | "medium" | "high") => void;
  weather: (preset: WeatherPreset) => void;
  sound: (muted: boolean) => void;
  share?: () => void;
}

export interface DevStatus {
  timeOfDay: number;
  day: number;
  speed: number;
  seed: number;
  link: LinkState;
  worldName: string;
  agents: { id: number; name: string }[];
  following: number | null;
  catalog: CatalogLookup;
  village: VillageStatus | null;
  clouds: number;
  heldClouds: number | null;
  board: Wish[];
  boardVersion: number;
  muted: boolean;
  stats: string[];
  quality: "low" | "medium" | "high";
  qualityAuto: boolean;
}

const SPEEDS: [string | null, number][] = [[null, 0], ["1×", 1], ["10×", 10], ["60×", 60]];
const QUALITY_BUTTONS = ["auto", "low", "medium", "high"] as const;
const WEATHER_BUTTON_KEYS: [WeatherPreset, MessageKey][] = [
  ["natural", "panel.weatherNatural"],
  ["clear", "panel.weatherClear"],
  ["breezy", "panel.weatherBreezy"],
  ["cloudy", "panel.weatherCloudy"],
  ["rain", "panel.weatherRain"],
  ["storm", "panel.weatherStorm"],
];

const skyLabel = (clouds: number) =>
  clouds < 0.16
    ? t("panel.skyClear")
    : clouds < 0.36
    ? t("panel.skyLight")
    : clouds < 0.62
    ? t("panel.skyPartly")
    : clouds < 0.84
    ? t("panel.skyCloudy")
    : t("panel.skyOvercast");

const LINK_DOT: Record<LinkState, string> = {
  connecting: "",
  connected: "on",
  offline: "off",
  replaced: "off",
  refused: "off",
};
const LINK_KEY: Record<LinkState, MessageKey> = {
  connecting: "panel.linkConnecting",
  connected: "panel.linkConnected",
  offline: "panel.linkOffline",
  replaced: "panel.linkReplaced",
  refused: "panel.linkRefused",
};
const QUALITY_KEY: Record<"auto" | "low" | "medium" | "high", MessageKey> = {
  auto: "panel.qualityAuto",
  low: "panel.qualityLow",
  medium: "panel.qualityMedium",
  high: "panel.qualityHigh",
};
const LEVEL_KEY: Record<string, MessageKey> = {
  camp: "panel.levelCamp",
  hamlet: "panel.levelHamlet",
  village: "panel.levelVillage",
};
const KIND_KEY: Record<string, MessageKey> = {
  material: "panel.kindMaterial",
  design: "panel.kindDesign",
  rule: "panel.kindRule",
  relation: "panel.kindRelation",
};
const SMALL_SCREEN_QUERY = "(max-width: 640px), (max-height: 500px)";

const PANEL_CSS = `
.ai-panel{position:fixed;z-index:5;top:calc(12px + env(safe-area-inset-top));
  right:calc(12px + env(safe-area-inset-right));width:254px;box-sizing:border-box;
  display:flex;flex-direction:column;background:rgba(24,22,30,.66);backdrop-filter:blur(10px);
  -webkit-backdrop-filter:blur(10px);border:1px solid rgba(255,244,218,.18);border-radius:14px;
  font:12px/1.5 ui-monospace,monospace;color:#f2ebe0;user-select:none;-webkit-user-select:none;
  box-shadow:0 8px 28px rgba(10,8,16,.3);
  max-height:calc(100vh - 142px);max-height:calc(100dvh - 142px)}
.ai-panel.closed{width:auto;max-width:calc(100vw - 120px)}
.ai-panel-bar{display:flex;align-items:center;gap:8px;width:100%;min-height:34px;margin:0;
  padding:4px 10px 4px 14px;padding-inline:14px 10px;border:0;background:none;color:inherit;
  font:inherit;cursor:pointer;text-align:start;border-radius:14px;-webkit-tap-highlight-color:transparent}
.ai-panel-bar .sum{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
  opacity:.82}
.ai-panel-bar .dot{width:7px;height:7px;border-radius:50%;background:#e4b956;flex:none}
.ai-panel-bar .dot.on{background:#9ad88c}
.ai-panel-bar .dot.off{background:#e07b67}
.ai-panel-bar .chev{flex:none;opacity:.75;transition:transform .15s}
.ai-panel.closed .chev{transform:rotate(-90deg)}
[dir="rtl"] .ai-panel.closed .chev{transform:rotate(90deg)}
.ai-panel-bar:focus-visible{outline:2px solid #b8df90;outline-offset:-2px}
.ai-panel-body{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;overflow:auto;
  padding:2px 14px 12px;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}
.ai-panel.closed .ai-panel-body{display:none}
.ai-panel-body button{margin:2px 0 0;margin-inline-end:4px;padding:3px 8px;border-radius:8px;
  border:1px solid rgba(255,244,218,.18);background:rgba(38,35,48,.75);color:inherit;font:inherit;
  cursor:pointer;-webkit-tap-highlight-color:transparent}
.ai-panel-body button.on,.ai-panel-body button.accent{border-color:#b8df90;
  background:rgba(56,82,56,.62)}
.ai-panel-body button.small{padding:0 6px;margin:0}
.ai-panel-body .head{opacity:.66;color:#dfd4c2}
.ai-panel-body input:not([type]),.ai-panel-body select{width:100%;box-sizing:border-box;
  margin-top:4px;padding:4px 7px;border-radius:8px;border:1px solid rgba(255,244,218,.2);
  background:rgba(16,15,22,.78);color:inherit;font:inherit}
.ai-panel-body select{width:auto;max-width:130px}
.ai-panel-body select.full{width:100%;max-width:100%}
.ai-panel-body input[type=range]{width:100%;margin:4px 0;accent-color:#b8df90}
@media (hover:hover){.ai-panel-body button:hover,.ai-panel-bar:hover{background:rgba(56,52,70,.72)}}
.ai-dock{position:fixed;z-index:5;right:calc(12px + env(safe-area-inset-right));
  bottom:calc(54px + env(safe-area-inset-bottom));display:flex;gap:8px;align-items:center}
.ai-dock button{width:38px;height:38px;border-radius:11px;border:1px solid rgba(255,246,228,.36);
  background:rgba(28,26,38,.44);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);
  color:#faf4e8;display:grid;place-items:center;cursor:pointer;padding:0;
  box-shadow:0 4px 14px rgba(10,10,18,.24);transition:background .15s,border-color .15s,transform .12s;
  -webkit-tap-highlight-color:transparent;touch-action:manipulation}
.ai-dock button svg{width:20px;height:20px;stroke:currentColor;fill:none;stroke-width:1.8;
  stroke-linecap:round;stroke-linejoin:round}
.ai-dock button.on{border-color:rgba(184,223,144,.82);background:rgba(44,68,48,.58)}
@media (hover:hover){.ai-dock button:hover{background:rgba(46,43,60,.68);
  border-color:rgba(255,244,218,.68);transform:translateY(-1px)}}
@media (pointer:coarse){
  .ai-panel{font-size:13px}
  .ai-panel-bar{min-height:40px}
  .ai-panel-body button{min-height:36px;padding:4px 12px;margin:3px 0 0;margin-inline-end:5px}
  .ai-panel-body button.small{min-width:36px;min-height:32px;padding:0 8px}
  .ai-panel-body input:not([type]),.ai-panel-body select{font-size:16px;min-height:38px}
  .ai-panel-body input[type=range]{height:32px}
  .ai-dock{bottom:calc(62px + env(safe-area-inset-bottom))}
  .ai-dock button{width:42px;height:42px}
}
@media (max-width:640px){
  .ai-panel:not(.closed){left:calc(8px + env(safe-area-inset-left));
    right:calc(8px + env(safe-area-inset-right));top:calc(8px + env(safe-area-inset-top));
    width:auto;max-height:72vh;max-height:72dvh;background:rgba(22,20,28,.88)}
}`;

export function createDevPanel(on: DevHandlers) {
  injectStyles(PANEL_CSS);
  const panel = document.createElement("div");
  panel.className = "ai-panel";
  const bar = document.createElement("button");
  bar.type = "button";
  bar.className = "ai-panel-bar";
  const dot = Object.assign(document.createElement("span"), { className: "dot" });
  const summary = Object.assign(document.createElement("span"), {
    className: "sum",
    textContent: t("panel.spectator"),
  });
  const chev = Object.assign(document.createElement("span"), {
    className: "chev",
    textContent: "▾",
  });
  chev.setAttribute("aria-hidden", "true");
  bar.append(dot, summary, chev);
  const body = document.createElement("div");
  body.className = "ai-panel-body";
  body.id = "ai-panel-body";
  bar.setAttribute("aria-controls", body.id);
  panel.append(bar, body);
  document.body.append(panel);

  const dock = createQuickDock({
    share: on.share,
    time: on.time,
    weather: on.weather,
    villageLife: on.villageLife,
  });

  const small = matchMedia(SMALL_SCREEN_QUERY);
  let open = pref("panel") ? pref("panel") === "open" : !small.matches;
  let lastStatus: DevStatus | null = null;
  let bodyStale = true;

  const setOpen = (isOpen: boolean, remember = true) => {
    open = isOpen;
    panel.classList.toggle("closed", !isOpen);
    bar.setAttribute("aria-expanded", String(isOpen));
    bar.title = isOpen ? t("panel.hide") : t("panel.show");
    if (remember) setPref("panel", isOpen ? "open" : "closed");
    if (isOpen && bodyStale && lastStatus) renderBody(lastStatus);
  };
  setOpen(open, false);
  bar.onclick = () => setOpen(!open);

  let press: { x: number; y: number; t: number } | null = null;
  document.addEventListener("pointerdown", (e) => {
    press = open && small.matches && !panel.contains(e.target as Node)
      ? { x: e.clientX, y: e.clientY, t: e.timeStamp }
      : null;
  }, true);
  document.addEventListener("pointerup", (e) => {
    const start = press;
    press = null;
    if (
      !start || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10 ||
      e.timeStamp - start.t > 400
    ) {
      return;
    }
    if ((e.target as Element | null)?.tagName === "CANVAS") setOpen(false, false);
  }, true);

  const section = (label: string) => {
    const wrap = document.createElement("div");
    const head = document.createElement("div");
    head.className = "head";
    head.textContent = label;
    const content = document.createElement("div");
    wrap.append(head, content);
    body.append(wrap);
    return { head, body: content };
  };
  const makeButton = (label: string, onclick: () => void) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = label;
    btn.onclick = onclick;
    return btn;
  };
  const mark = (btn: HTMLButtonElement, active: boolean) => btn.classList.toggle("on", active);

  const quality = section(t("panel.quality"));
  const qualityButtons = QUALITY_BUTTONS.map((id) =>
    makeButton(t(QUALITY_KEY[id]), () => on.quality(id))
  );
  quality.body.append(...qualityButtons);

  const time = section(t("panel.time"));
  const slider = document.createElement("input");
  slider.type = "range";
  slider.min = "0";
  slider.max = "1";
  slider.step = "0.001";
  let dragging = false;
  slider.onpointerdown = () => (dragging = true);
  slider.onpointerup = slider.onpointercancel = () => (dragging = false);
  slider.oninput = () => on.time(Number(slider.value));
  const speedButtons = SPEEDS.map(([label, s]) =>
    makeButton(label ?? t("panel.pause"), () => on.speed(s))
  );
  time.body.append(slider, ...speedButtons);

  const world = section(t("panel.world"));
  let muted = false;
  const soundButton = makeButton("", () => on.sound(!muted));
  const weatherButtons = WEATHER_BUTTON_KEYS.map(([preset, key]) =>
    makeButton(t(key), () => on.weather(preset))
  );
  world.body.append(soundButton, ...weatherButtons);

  const language = section(t("panel.language"));
  const langSelect = document.createElement("select");
  langSelect.className = "full";
  langSelect.onchange = () => setLocale(langSelect.value);
  language.body.append(langSelect);

  const worldsWrap = section(t("panel.worlds"));
  const worldsSection = createWorldsSection(
    worldsWrap.head,
    worldsWrap.body,
    makeButton,
    on.worlds,
  );

  const boardWrap = section(t("panel.board"));
  const boardSection = createBoardSection(boardWrap.head, boardWrap.body, makeButton, {
    wish: on.wish,
    unpin: on.unpin,
    hideReply: on.hideReply,
  });

  const village = section(t("panel.village"));
  let life = true;
  const lifeButton = makeButton(t("panel.villageLife"), () => on.villageLife(true));
  const sandboxButton = makeButton(t("panel.sandbox"), () => on.villageLife(false));
  const errands = document.createElement("div");
  village.body.append(lifeButton, sandboxButton, errands);
  let villageKey = "";

  const agents = section(t("panel.agents"));
  const connectButton = makeButton(t("panel.connectAgent"), () => on.connect());
  connectButton.classList.add("accent");
  const freeButton = makeButton(t("panel.freeVillagers"), () => on.freeVillagers());
  agents.head.after(connectButton, freeButton);
  let agentsKey = "";

  const catalog = section(t("panel.catalog"));
  let catalogVersion = -1;

  const stats = document.createElement("div");
  stats.style.opacity = "0.8";
  body.append(stats);

  const formatClock = (timeOfDay: number) => {
    const minutes = Math.floor(timeOfDay * 24 * 60);
    return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${
      String(minutes % 60).padStart(2, "0")
    }`;
  };

  function renderBody(s: DevStatus) {
    bodyStale = false;
    const clock = formatClock(s.timeOfDay);
    qualityButtons.forEach((btn, i) => {
      const id = QUALITY_BUTTONS[i];
      mark(btn, id === "auto" ? s.qualityAuto : id === s.quality && !s.qualityAuto);
    });
    const held = s.heldClouds;
    weatherButtons.forEach((btn, i) => {
      const clouds = WEATHER_PRESET_CLOUDS[WEATHER_BUTTON_KEYS[i][0]];
      mark(
        btn,
        clouds === held || (clouds !== null && held !== null && Math.abs(clouds - held) < 0.001),
      );
    });
    const qualityLabel = t(QUALITY_KEY[s.quality]);
    quality.head.textContent = s.qualityAuto
      ? t("panel.qualityHeadAuto", { quality: qualityLabel })
      : t("panel.qualityHeadFixed", { quality: qualityLabel });
    speedButtons.forEach((btn, i) => mark(btn, SPEEDS[i][1] === s.speed));
    if (!dragging) slider.value = String(s.timeOfDay);
    time.head.textContent = t("panel.timeHead", { day: s.day, clock });
    worldsWrap.head.textContent = t("panel.worldsHead", { seed: s.seed });
    world.head.textContent = t("panel.worldHead", { sky: skyLabel(s.clouds) });
    world.head.title = t("panel.worldSkyTitle", { pct: Math.round(s.clouds * 100) });
    muted = s.muted;
    soundButton.textContent = muted ? t("panel.soundOff") : t("panel.soundOn");
    mark(soundButton, !muted);

    boardSection.update(s.agents.map((a) => a.name), s.board, s.boardVersion);

    const linkLabel = t(LINK_KEY[s.link]);
    agents.head.textContent = t("panel.agentsHead", { link: linkLabel });

    const v = s.village;
    if (v) {
      life = v.life;
      mark(lifeButton, life);
      mark(sandboxButton, !life);
      const levelLabel = LEVEL_KEY[v.level] ? t(LEVEL_KEY[v.level]) : v.level;
      village.head.textContent = life
        ? v.next === null
          ? t("panel.villageHead", { level: levelLabel, points: v.points })
          : t("panel.villageHeadNext", { level: levelLabel, points: v.points, next: v.next })
        : t("panel.villageSandbox");
      const nextVillageKey = JSON.stringify([life, v.errands]);
      if (nextVillageKey !== villageKey) {
        villageKey = nextVillageKey;
        errands.replaceChildren(
          ...(life ? v.errands : []).map((errand) => {
            const line = document.createElement("div");
            line.dir = "auto";
            line.textContent = line.title = errand;
            line.style.cssText =
              "white-space:nowrap;overflow:hidden;text-overflow:ellipsis;opacity:.85";
            return line;
          }),
        );
      }
    }

    const needs = new Map((s.village?.needs ?? []).map(([id, fed, rested]) => [id, [fed, rested]]));
    const tenth = (val: number) => Math.round(val * 10) * 10;
    const labelKey = (a: { id: number; name: string }) => {
      const need = needs.get(a.id);
      return need && life ? `${a.name} ${tenth(need[0])}·${tenth(need[1])}` : a.name;
    };
    const nextAgentsKey = JSON.stringify([s.agents.map(labelKey), s.following]);
    if (nextAgentsKey !== agentsKey) {
      agentsKey = nextAgentsKey;
      agents.body.replaceChildren(
        ...(s.agents.length
          ? s.agents.map((a) => {
            const btn = makeButton("", () => {
              on.follow(s.following === a.id ? null : a.id);
              if (small.matches && s.following !== a.id) setOpen(false, false);
            });
            const need = needs.get(a.id);
            if (need && life) {
              btn.append(bdi(a.name), " ", bdi(`${tenth(need[0])}·${tenth(need[1])}`, "ltr"));
              btn.title = t("panel.needsTitle", { fed: tenth(need[0]), rested: tenth(need[1]) });
            } else {
              btn.append(bdi(a.name));
            }
            mark(btn, s.following === a.id);
            return btn;
          })
          : [Object.assign(document.createElement("span"), { textContent: t("panel.noneYet") })]),
      );
    }

    if (s.catalog.version !== catalogVersion) {
      catalogVersion = s.catalog.version;
      const c = s.catalog;
      const authored = c.entries.filter((e) => e && e.author !== "nature");
      catalog.head.textContent = t("panel.catalogHead", {
        total: c.entries.length,
        byVillagers: authored.length,
      });
      const makeLine = (text: string, color = "") => {
        const line = document.createElement("div");
        line.textContent = line.title = text;
        line.style.cssText =
          `color:${color};white-space:nowrap;overflow:hidden;text-overflow:ellipsis`;
        return line;
      };
      const openVotes = c.proposals.filter((p) => p.status === "open");
      catalog.body.replaceChildren(
        ...authored.filter((e) => e.kind !== "relation").slice(-3).reverse().map((e) => {
          const kind = KIND_KEY[e.kind] ? t(KIND_KEY[e.kind]) : e.kind;
          return makeLine(t("panel.catalogEntry", { kind, name: e.name, author: e.author }));
        }),
        ...openVotes.slice(0, 3).map((p) =>
          makeLine(
            t("panel.catalogVote", {
              id: p.id,
              action: p.action,
              name: c.get(p.entry)?.name ?? "",
              by: p.by,
            }),
            "#e8c46a",
          )
        ),
        ...(openVotes.length > 3
          ? [makeLine(t("panel.catalogMoreVotes", { count: openVotes.length - 3 }), "#e8c46a")]
          : []),
      );
      if (!catalog.body.childElementCount) catalog.body.append(makeLine(t("panel.catalogEmpty")));
    }

    const statNodes: (HTMLElement | string)[] = [];
    s.stats.forEach((item, i) => {
      if (i > 0) statNodes.push("  ·  ");
      statNodes.push(bdi(item));
    });
    stats.replaceChildren(...statNodes);
  }

  const renderStatus = (s: DevStatus) => {
    lastStatus = s;
    const clock = formatClock(s.timeOfDay);
    const linkLabel = t(LINK_KEY[s.link]);
    summary.textContent = tPlural("panel.summaryOne", "panel.summaryOther", s.agents.length, {
      day: s.day,
      clock,
    });
    dot.className = `dot ${LINK_DOT[s.link]}`;
    bar.setAttribute(
      "aria-label",
      t("panel.barAria", { summary: summary.textContent, link: linkLabel }),
    );
    dock.sync(s.heldClouds, s.village ? s.village.life : null);
    if (open) renderBody(s);
    else bodyStale = true;
  };

  const applyStaticLocale = () => {
    bar.title = open ? t("panel.hide") : t("panel.show");
    dock.applyLocale();
    quality.head.textContent = t("panel.quality");
    qualityButtons.forEach((b, i) => (b.textContent = t(QUALITY_KEY[QUALITY_BUTTONS[i]])));
    time.head.textContent = t("panel.time");
    slider.setAttribute("aria-label", t("panel.timeAria"));
    speedButtons[0].textContent = t("panel.pause");
    world.head.textContent = t("panel.world");
    soundButton.textContent = muted ? t("panel.soundOff") : t("panel.soundOn");
    weatherButtons.forEach((b, i) => (b.textContent = t(WEATHER_BUTTON_KEYS[i][1])));
    language.head.textContent = t("panel.language");
    populateLanguageSelect(langSelect);
    worldsSection.applyLocale();
    boardSection.applyLocale();
    village.head.textContent = t("panel.village");
    lifeButton.textContent = t("panel.villageLife");
    sandboxButton.textContent = t("panel.sandbox");
    agents.head.textContent = t("panel.agents");
    connectButton.textContent = t("panel.connectAgent");
    freeButton.textContent = t("panel.freeVillagers");
    freeButton.title = t("panel.freeVillagersTitle");
    catalog.head.textContent = t("panel.catalog");
    if (!lastStatus) summary.textContent = t("panel.spectator");
  };
  applyStaticLocale();
  onLocaleChange(() => {
    applyStaticLocale();
    boardSection.invalidate();
    villageKey = "";
    agentsKey = "";
    catalogVersion = -1;
    if (lastStatus) renderStatus(lastStatus);
  });

  return {
    notice: worldsSection.notice,
    setShareOpen: dock.setShareOpen,
    worlds: (slots: SlotInfo[], current: number) => worldsSection.render(slots, current),
    update: renderStatus,
  };
}

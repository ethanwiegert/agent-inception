import type { LinkState } from "./agentlink.ts";
import {
  bdi,
  type MessageKey,
  onLocaleChange,
  populateLanguageSelect,
  setLocale,
  t,
} from "./i18n.ts";
import type { SlotInfo } from "./sim/protocol.ts";
import { injectStyles, svgIcon } from "./ui/dom.ts";
import { createWorldsSection } from "./ui/worlds_section.ts";

export interface DevHandlers {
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
  quality: (q: "auto" | "low" | "medium" | "high") => void;
  sound: (muted: boolean) => void;
  share?: () => void;
  home?: () => void;
}

export interface DevStatus {
  seed: number;
  link: LinkState;
  worldName: string;
  agents: { id: number; name: string }[];
  following: number | null;
  muted: boolean;
  quality: "low" | "medium" | "high";
  qualityAuto: boolean;
}

const QUALITY_BUTTONS = ["auto", "low", "medium", "high"] as const;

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

const HUD_CSS = `
.ai-hud{position:fixed;z-index:6;top:calc(12px + env(safe-area-inset-top));
  inset-inline-end:calc(12px + env(safe-area-inset-right));display:flex;flex-direction:column;
  align-items:flex-end;gap:6px;font:13px/1.35 ui-sans-serif,system-ui,sans-serif;
  color:#f5efe4;user-select:none;-webkit-user-select:none;pointer-events:none;
  max-width:calc(100vw - 20px)}
.ai-hud-bar{display:flex;align-items:center;gap:6px;pointer-events:auto;max-width:100%}
.ai-hud-btn{height:34px;min-width:34px;padding:0 11px;border-radius:999px;
  border:1px solid rgba(255,246,228,.24);background:rgba(20,19,26,.62);
  backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);color:#faf4e8;
  font:600 12px/1 ui-sans-serif,system-ui,sans-serif;cursor:pointer;
  display:inline-flex;align-items:center;justify-content:center;gap:7px;
  box-shadow:0 4px 16px rgba(8,8,14,.28);transition:background .15s,border-color .15s;
  -webkit-tap-highlight-color:transparent;touch-action:manipulation}
.ai-hud-btn.icon{width:34px;padding:0}
.ai-hud-btn svg{width:17px;height:17px;stroke:currentColor;fill:none;stroke-width:1.85;
  stroke-linecap:round;stroke-linejoin:round;flex:none}
.ai-hud-btn.on,.ai-hud-btn[aria-expanded="true"]{border-color:rgba(184,223,144,.85);
  background:rgba(42,66,46,.72)}
.ai-hud-btn:focus-visible{outline:2px solid #b8df90;outline-offset:2px}
@media (hover:hover){.ai-hud-btn:hover{background:rgba(36,34,46,.82);
  border-color:rgba(255,244,218,.48)}}
.ai-hud-dot{width:7px;height:7px;border-radius:50%;background:#e4b956;flex:none}
.ai-hud-dot.on{background:#9ad88c}
.ai-hud-dot.off{background:#e07b67}
.ai-villagers{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:5px;
  max-width:min(320px,calc(100vw - 24px));pointer-events:auto}
.ai-villagers:empty{display:none}
.ai-villagers button{height:28px;padding:0 10px;border-radius:999px;
  border:1px solid rgba(255,246,228,.2);background:rgba(20,19,26,.58);
  backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);color:#f5efe4;
  font:600 12px/1 ui-sans-serif,system-ui,sans-serif;cursor:pointer;
  -webkit-tap-highlight-color:transparent;touch-action:manipulation}
.ai-villagers button.on{border-color:#b8df90;background:rgba(42,66,46,.78)}
.ai-settings{pointer-events:auto;width:min(296px,calc(100vw - 24px));box-sizing:border-box;
  background:rgba(20,19,26,.88);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);
  border:1px solid rgba(255,244,218,.2);border-radius:14px;padding:12px 14px;
  box-shadow:0 10px 30px rgba(8,8,14,.42);display:grid;gap:10px;
  font:12px/1.45 ui-monospace,monospace;max-height:min(68dvh,460px);
  overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain}
.ai-settings[hidden]{display:none}
.ai-settings>*{min-width:0}
.ai-settings .head{opacity:.68;color:#dfd4c2;margin-bottom:4px;overflow:hidden;text-overflow:ellipsis;
  white-space:nowrap}
.ai-settings .btn-row{display:flex;flex-wrap:wrap;gap:5px;min-width:0}
.ai-settings button{margin:0;padding:4px 9px;border-radius:8px;max-width:100%;
  border:1px solid rgba(255,244,218,.18);background:rgba(38,35,48,.78);color:inherit;
  font:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}
.ai-settings button.on{border-color:#b8df90;background:rgba(56,82,56,.68)}
.ai-settings button.small{padding:2px 6px;margin:0;flex:none}
.ai-settings select{width:100%;max-width:100%;min-width:0;box-sizing:border-box;margin-top:3px;
  padding:5px 7px;border-radius:8px;border:1px solid rgba(255,244,218,.2);
  background:rgba(14,13,20,.82);color:inherit;font:inherit;text-overflow:ellipsis}
@media (hover:hover){.ai-settings button:hover{background:rgba(56,52,70,.8)}}
@media (pointer:coarse){
  .ai-hud-btn{height:38px;min-width:38px;font-size:13px}
  .ai-hud-btn.icon{width:38px}
  .ai-villagers button{height:32px;padding:0 11px}
  .ai-settings button{min-height:36px;padding:5px 11px}
  .ai-settings button.small{min-width:32px;min-height:30px;padding:0 7px}
  .ai-settings select{font-size:16px;min-height:38px}
}
@media (max-width:520px){
  .ai-hud{top:calc(10px + env(safe-area-inset-top));
    inset-inline-end:calc(10px + env(safe-area-inset-right))}
  .ai-hud-bar{gap:5px}
  .ai-hud-btn{height:36px;min-width:36px;padding:0 10px;font-size:12px}
  .ai-hud-btn.icon{width:36px}
  .ai-hud-btn .lbl{max-width:88px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
}`;

export function createDevPanel(on: DevHandlers) {
  injectStyles(HUD_CSS);

  const hud = document.createElement("div");
  hud.className = "ai-hud";

  const bar = document.createElement("div");
  bar.className = "ai-hud-bar";

  const connectBtn = document.createElement("button");
  connectBtn.type = "button";
  connectBtn.className = "ai-hud-btn";
  const dot = Object.assign(document.createElement("span"), { className: "ai-hud-dot" });
  const connectLbl = Object.assign(document.createElement("span"), { className: "lbl" });
  connectBtn.append(dot, connectLbl);
  connectBtn.onclick = () => on.connect();

  const soundBtn = document.createElement("button");
  soundBtn.type = "button";
  soundBtn.className = "ai-hud-btn icon";
  const soundOnIcon = svgIcon([
    "M11 5L6 9H3v6h3l5 4V5Z",
    "M15.5 8.5a5 5 0 0 1 0 7",
    "M18.5 5.5a9 9 0 0 1 0 13",
  ]);
  const soundOffIcon = svgIcon([
    "M11 5L6 9H3v6h3l5 4V5Z",
    "M22 9l-6 6",
    "M16 9l6 6",
  ]);
  let muted = false;
  soundBtn.onclick = () => on.sound(!muted);

  const shareBtn = document.createElement("button");
  shareBtn.type = "button";
  shareBtn.className = "ai-hud-btn icon";
  shareBtn.setAttribute("aria-expanded", "false");
  shareBtn.append(svgIcon([
    "M4 8.5A2.5 2.5 0 0 1 6.5 6h2.1l1.2-2h4.4l1.2 2h2.1A2.5 2.5 0 0 1 20 8.5v8.5a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17V8.5Z",
    "M12 16a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z",
  ]));
  shareBtn.onclick = () => on.share?.();
  if (!on.share) shareBtn.hidden = true;

  const settingsBtn = document.createElement("button");
  settingsBtn.type = "button";
  settingsBtn.className = "ai-hud-btn icon";
  settingsBtn.setAttribute("aria-expanded", "false");
  settingsBtn.setAttribute("aria-controls", "ai-settings");
  settingsBtn.append(svgIcon([
    "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
    "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z",
  ]));

  const homeBtn = document.createElement("button");
  homeBtn.type = "button";
  homeBtn.className = "ai-hud-btn icon";
  homeBtn.title = "Home";
  homeBtn.setAttribute("aria-label", "Home");
  homeBtn.append(svgIcon([
    "M3 10.5L12 3l9 7.5",
    "M5.5 9.5V20h13V9.5",
  ]));
  homeBtn.onclick = () => on.home?.();
  if (!on.home) homeBtn.hidden = true;

  bar.append(homeBtn, connectBtn, soundBtn, shareBtn, settingsBtn);

  const villagers = document.createElement("div");
  villagers.className = "ai-villagers";

  const popover = document.createElement("div");
  popover.id = "ai-settings";
  popover.className = "ai-settings";
  popover.setAttribute("role", "dialog");
  popover.hidden = true;

  const section = (label: string) => {
    const wrap = document.createElement("div");
    const head = document.createElement("div");
    head.className = "head";
    head.textContent = label;
    const content = document.createElement("div");
    wrap.append(head, content);
    popover.append(wrap);
    return { wrap, head, body: content };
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
  quality.body.className = "btn-row";
  const qualityButtons = QUALITY_BUTTONS.map((id) =>
    makeButton(t(QUALITY_KEY[id]), () => on.quality(id))
  );
  quality.body.append(...qualityButtons);

  const worldsWrap = section(t("panel.worlds"));
  const worldsSection = createWorldsSection(
    worldsWrap.head,
    worldsWrap.body,
    makeButton,
    on.worlds,
  );

  const language = section(t("panel.language"));
  const langSelect = document.createElement("select");
  langSelect.onchange = () => setLocale(langSelect.value);
  language.body.append(langSelect);

  const freeWrap = document.createElement("div");
  const freeButton = makeButton(t("panel.freeVillagers"), () => {
    on.freeVillagers();
    setSettingsOpen(false);
  });
  freeWrap.append(freeButton);
  freeWrap.hidden = true;
  popover.append(freeWrap);

  hud.append(bar, villagers, popover);
  document.body.append(hud);

  let settingsOpen = false;
  let lastStatus: DevStatus | null = null;
  let agentsKey = "";

  const setSettingsOpen = (open: boolean) => {
    settingsOpen = open;
    popover.hidden = !open;
    settingsBtn.setAttribute("aria-expanded", String(open));
    if (open && lastStatus) renderSettings(lastStatus);
  };

  settingsBtn.onclick = () => setSettingsOpen(!settingsOpen);

  document.addEventListener("pointerdown", (e) => {
    if (settingsOpen && !hud.contains(e.target as Node)) setSettingsOpen(false);
  }, true);
  document.addEventListener("keydown", (e) => {
    if (settingsOpen && e.key === "Escape") setSettingsOpen(false);
  });

  const syncSoundIcon = () => {
    soundBtn.replaceChildren(muted ? soundOffIcon : soundOnIcon);
    soundBtn.classList.toggle("on", !muted);
    const tip = muted ? t("panel.soundOff") : t("panel.soundOn");
    soundBtn.title = tip;
    soundBtn.setAttribute("aria-label", tip);
  };

  const renderSettings = (s: DevStatus) => {
    qualityButtons.forEach((btn, i) => {
      const id = QUALITY_BUTTONS[i];
      mark(btn, id === "auto" ? s.qualityAuto : id === s.quality && !s.qualityAuto);
    });
    const qualityLabel = t(QUALITY_KEY[s.quality]);
    quality.head.textContent = s.qualityAuto
      ? t("panel.qualityHeadAuto", { quality: qualityLabel })
      : t("panel.qualityHeadFixed", { quality: qualityLabel });
    worldsWrap.head.textContent = t("panel.worldsHead", { seed: s.seed });
    freeWrap.hidden = s.agents.length === 0;
  };

  const renderStatus = (s: DevStatus) => {
    lastStatus = s;
    muted = s.muted;
    syncSoundIcon();
    dot.className = `ai-hud-dot ${LINK_DOT[s.link]}`;
    const linkLabel = t(LINK_KEY[s.link]);
    connectBtn.title = t("panel.agentsHead", { link: linkLabel });
    connectBtn.setAttribute("aria-label", `${t("panel.connectAgent")} (${linkLabel})`);
    connectLbl.textContent = t("panel.connectAgent");

    const nextAgentsKey = JSON.stringify([s.agents.map((a) => [a.id, a.name]), s.following]);
    if (nextAgentsKey !== agentsKey) {
      agentsKey = nextAgentsKey;
      villagers.replaceChildren(
        ...s.agents.map((a) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.append(bdi(a.name));
          btn.title = t("overlay.follow", { name: a.name });
          mark(btn, s.following === a.id);
          btn.onclick = () => on.follow(s.following === a.id ? null : a.id);
          return btn;
        }),
      );
    }

    if (settingsOpen) renderSettings(s);
  };

  const applyStaticLocale = () => {
    homeBtn.title = t("landing.home");
    homeBtn.setAttribute("aria-label", t("landing.home"));
    connectLbl.textContent = t("panel.connectAgent");
    syncSoundIcon();
    shareBtn.title = t("share.open");
    shareBtn.setAttribute("aria-label", t("share.open"));
    settingsBtn.title = t("panel.spectator");
    settingsBtn.setAttribute("aria-label", t("panel.spectator"));
    popover.setAttribute("aria-label", t("panel.spectator"));
    quality.head.textContent = t("panel.quality");
    qualityButtons.forEach((b, i) => (b.textContent = t(QUALITY_KEY[QUALITY_BUTTONS[i]])));
    language.head.textContent = t("panel.language");
    populateLanguageSelect(langSelect);
    worldsSection.applyLocale();
    freeButton.textContent = t("panel.freeVillagers");
    freeButton.title = t("panel.freeVillagersTitle");
  };
  applyStaticLocale();
  onLocaleChange(() => {
    applyStaticLocale();
    agentsKey = "";
    if (lastStatus) renderStatus(lastStatus);
  });

  return {
    notice: (text: string) => {
      worldsSection.notice(text);
      setSettingsOpen(true);
    },
    setShareOpen: (isOpen: boolean) => {
      shareBtn.classList.toggle("on", isOpen);
      shareBtn.setAttribute("aria-expanded", String(isOpen));
    },
    worlds: (slots: SlotInfo[], current: number) => worldsSection.render(slots, current),
    update: renderStatus,
  };
}

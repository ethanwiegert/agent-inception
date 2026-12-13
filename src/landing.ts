import {
  agentCloudHook,
  bdi,
  bidiIsolate,
  formatDateTime,
  isRtlPack,
  onLocaleChange,
  populateLanguageSelect,
  setLocale,
  t,
} from "./i18n.ts";
import { type SlotInfo, SLOTS } from "./sim/protocol.ts";
import { Rng } from "./sim/rng.ts";
import { GITHUB_URL } from "./support.ts";
import { injectStyles, svgIcon } from "./ui/dom.ts";
import type { WorldsSectionHandlers } from "./ui/worlds_section.ts";

export interface LandingOptions {
  startUrl: () => string;
  onEnter: () => void;
  worlds: WorldsSectionHandlers;
}

const LANDING_CSS = `
.ai-landing{position:fixed;inset:0;z-index:22;overflow:auto;overscroll-behavior:contain;
  background:#091d2b;
  color:#f4eee3;font:15px/1.55 ui-sans-serif,system-ui,-apple-system,sans-serif;
  padding:max(14px,env(safe-area-inset-top)) max(18px,env(safe-area-inset-right))
    max(28px,env(safe-area-inset-bottom)) max(18px,env(safe-area-inset-left));
  box-sizing:border-box;display:flex;flex-direction:column}
.ai-landing[hidden]{display:none}
.ai-landing *{box-sizing:border-box}
.ai-land-night{position:fixed;inset:0;overflow:hidden;pointer-events:none;image-rendering:pixelated;
  background:radial-gradient(ellipse 64% 44% at 46% 51%,#041622f5 22%,#061925b8 66%,transparent),
    linear-gradient(#04122144,transparent 20%,#05152244 75%,transparent),
    url("shore.png") center top/100% 111% no-repeat}
.ai-land-night i{position:absolute;width:4px;height:4px;background:#fffbc2;color:#ffbf3a;
  box-shadow:0 0 4px 1px currentColor,0 0 13px 4px currentColor;border-radius:1px;
  animation:ai-land-drift ease-in-out infinite}
.ai-land-night i:nth-child(3n){color:#61ffcd;background:#d2ffec}
.ai-land-night i:nth-child(odd){width:2px;height:2px}
.ai-land-night i:nth-child(4n){rotate:32deg;scale:1.25}
.ai-land-night i:nth-child(5n){rotate:-38deg;scale:.7}
@keyframes ai-land-drift{
  0%,100%{transform:translate(0,35px);opacity:0}
  24%{transform:translate(18px,10px);opacity:1}
  48%{transform:translate(-6px,-12px);opacity:.35}
  75%{transform:translate(-20px,-38px);opacity:.95}
  96%{transform:translate(4px,-72px);opacity:0}
}
@media (prefers-reduced-motion:reduce){.ai-land-night i{animation:none;opacity:.7}}
.ai-land-shell{width:min(1040px,100%);margin:0 auto;display:flex;flex-direction:column;
  flex:1;gap:28px;position:relative}
.ai-land-nav{display:flex;align-items:center;justify-content:space-between;gap:10px;
  flex-wrap:wrap;padding:4px 0;position:relative}
.ai-land-brand{display:inline-flex;align-items:center;gap:10px;font-weight:700;font-size:16px;
  letter-spacing:-.015em;color:#faf4e8}
.ai-land-brand .mark{width:28px;height:28px;display:block;flex:none}
.ai-land-nav-right{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.ai-land-link{color:rgba(244,238,227,.78);text-decoration:none;font-size:13px;font-weight:500;
  padding:6px 10px;border-radius:999px;transition:background .15s,color .15s}
@media (hover:hover){.ai-land-link:hover{background:rgba(255,246,228,.08);color:#fff}}
.ai-land-btn{height:36px;padding:0 14px;border-radius:999px;
  border:1px solid rgba(255,244,218,.22);background:rgba(255,248,236,.08);color:#faf4e8;
  font:600 13px/1 ui-sans-serif,system-ui,sans-serif;cursor:pointer;display:inline-flex;
  align-items:center;justify-content:center;gap:7px;transition:background .15s,border-color .15s;
  -webkit-tap-highlight-color:transparent;touch-action:manipulation}
.ai-land-btn svg{width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:1.9;
  stroke-linecap:round;stroke-linejoin:round;flex:none}
.ai-land-btn.primary{height:44px;padding:0 22px;font-size:14px;background:#ffda83;
  border-color:#ffedb0;color:#2c271c;box-shadow:0 3px #ae713b,0 6px 24px #ffc05140}
.ai-land-btn.primary::before{content:"";border:6px solid transparent;
  border-left:10px solid currentColor;border-right:0}
.ai-land-btn.secondary{height:44px;padding:0 18px;font-size:14px;text-transform:capitalize;
  background:#132e3ce6}
.ai-land-btn[aria-expanded="true"]{border-color:#b8df90;background:rgba(56,92,62,.52)}
@media (hover:hover){
  .ai-land-btn:hover{background:#284450;border-color:rgba(255,244,218,.42)}
  .ai-land-btn.primary:hover{background:#ffe8aa;border-color:#fff2cf}
}
.ai-land-btn:focus-visible,.ai-land-lang:focus-visible{outline:2px solid #b8df90;outline-offset:2px}
.ai-land-badge{display:inline-grid;place-items:center;min-width:18px;height:18px;padding:0 5px;
  border-radius:999px;background:rgba(184,223,144,.22);color:#d7f2ba;font-size:11px;font-weight:700}
.ai-land-lang{height:36px;padding:0 10px;border-radius:999px;border:1px solid rgba(255,244,218,.2);
  background:rgba(20,24,28,.82);color:#f4eee3;font:inherit;font-size:12px;max-width:140px}

.ai-land-menu{position:absolute;inset-inline-end:0;top:calc(100% + 6px);
  width:min(336px,calc(100vw - 24px));max-width:100%;z-index:25;
  background:#171c21;border:1px solid rgba(255,244,218,.24);border-radius:16px;padding:12px;
  box-shadow:0 18px 48px rgba(0,0,0,.62);display:grid;gap:8px;overflow-x:hidden;overflow-y:auto;
  max-height:min(72dvh,480px)}
.ai-land-menu[hidden]{display:none}
.ai-land-menu>*{min-width:0}
.ai-land-menu-head{display:flex;align-items:center;justify-content:space-between;font-size:12px;
  text-transform:uppercase;letter-spacing:.06em;color:rgba(244,238,227,.64);padding:2px 4px}
.ai-land-slots{display:grid;gap:6px;min-width:0}
.ai-land-slot{display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:11px;
  background:rgba(255,248,236,.05);border:1px solid rgba(255,244,218,.1);min-width:0}
.ai-land-slot.current{border-color:rgba(154,216,140,.45);background:rgba(52,84,58,.24)}
.ai-land-slot.empty{opacity:.58}
.ai-land-slot-meta{flex:1;min-width:0}
.ai-land-slot-name{font-size:13px;font-weight:600;color:#faf4e8;white-space:nowrap;
  overflow:hidden;text-overflow:ellipsis}
.ai-land-slot-sub{font-size:11px;color:rgba(244,238,227,.64);white-space:nowrap;
  overflow:hidden;text-overflow:ellipsis}
.ai-land-slot-acts{display:flex;align-items:center;gap:4px;flex:none}
.ai-land-mini{height:28px;padding:0 9px;border-radius:8px;border:1px solid rgba(255,244,218,.2);
  background:rgba(255,248,236,.08);color:#faf4e8;font:600 12px/1 ui-sans-serif,system-ui,sans-serif;
  cursor:pointer;text-transform:capitalize}
.ai-land-mini.go{background:#3b7549;border-color:#5ba36c;color:#fff}
@media (hover:hover){.ai-land-mini:hover{background:rgba(255,248,236,.18)}
  .ai-land-mini.go:hover{background:#478957}}
.ai-land-menu-foot{display:flex;gap:6px;padding-top:4px;border-top:1px solid rgba(255,244,218,.1)}
.ai-land-menu-foot button{flex:1;height:34px;border-radius:10px;text-transform:capitalize}
.ai-land-notice{font-size:12px;color:#f0c975;padding:4px 6px;display:none}

.ai-land-hero{margin:auto 0;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);
  gap:36px;align-items:center;padding-bottom:6vh}
.ai-land-eyebrow{display:flex;align-items:center;gap:10px;color:#9ff4ce;text-transform:uppercase;
  font-size:12px;font-weight:700;letter-spacing:.12em}
.ai-land-eyebrow::before{content:"";width:7px;height:7px;background:currentColor;
  transform:rotate(45deg);box-shadow:0 0 12px #50ffc2}
.ai-land-hero h1{margin:14px 0 16px;font-size:clamp(32px,4.4vw,48px);line-height:1.08;
  letter-spacing:-.04em;color:#fff9e9;text-wrap:balance;text-shadow:0 3px 16px #051b2c80}
.ai-land-lead{margin:0 0 20px;font-size:16px;line-height:1.58;color:#e1f0ee;
  max-width:48ch}
.ai-land-box{background:#0d2530e8;border:1px solid #b4f3dd47;
  border-radius:16px;padding:14px;display:grid;gap:8px;max-width:480px}
.ai-land-box-label{font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.06em;
  color:#ffe1a2}
.ai-land-copy{display:flex;gap:6px;align-items:center}
.ai-land-copy code{flex:1;min-width:0;padding:9px 11px;border-radius:10px;
  background:rgba(9,13,17,.72);border:1px solid rgba(255,244,218,.16);color:#e9f4df;
  font:12.5px/1.35 ui-monospace,monospace;white-space:nowrap;overflow:hidden;
  text-overflow:ellipsis;direction:ltr;text-align:left}
.ai-land-copy button{height:36px;padding:0 13px;border-radius:10px;
  border:1px solid rgba(184,223,144,.45);background:rgba(59,117,73,.34);color:#ecf8e4;
  font:600 12.5px/1 ui-sans-serif,system-ui,sans-serif;cursor:pointer;flex:none}
@media (hover:hover){.ai-land-copy button:hover{background:rgba(59,117,73,.58)}}
.ai-land-box-sub{display:flex;align-items:center;justify-content:space-between;gap:10px;
  flex-wrap:wrap;font-size:12px;color:rgba(244,238,227,.7)}
.ai-land-prompt-btn{padding:0;border:0;background:none;color:#9ff4ce;font:inherit;font-weight:600;
  cursor:pointer;text-decoration:underline;text-underline-offset:3px}
.ai-land-cta{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:18px}

.ai-land-showcase{display:grid;gap:14px}
.ai-land-frame{position:relative;border-radius:20px;overflow:hidden;
  border:2px solid #ffe0a1ab;background:#172026;
  box-shadow:0 12px 32px #03152180,0 0 48px #ffb34822}
.ai-land-frame img{display:block;width:100%;aspect-ratio:1200/630;object-fit:cover}
.ai-land-frame-cap{position:absolute;inset-inline-start:12px;bottom:12px;max-width:calc(100% - 24px);
  padding:4px 10px;border-radius:999px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
  background:#061a22e6;
  border:1px solid rgba(255,244,218,.18);font-size:11.5px;color:#f5efe4}
.ai-land-frame-cap::before{content:"";display:inline-block;width:6px;height:6px;border-radius:50%;
  background:#8fffc1;box-shadow:0 0 6px #48ff9b;margin-inline-end:7px;vertical-align:2px}
.ai-land-pillars{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.ai-land-pillar{padding:13px;border-radius:13px;background:#0c2230eb;
  border:1px solid #b4f3dd38}
.ai-land-pillar svg{display:block;width:22px;height:22px;margin-bottom:8px;fill:none;
  stroke:#9ff4ce;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.ai-land-pillar:nth-child(2) svg{stroke:#ffda83}
.ai-land-pillar:nth-child(3) svg{stroke:#9cdaff}
.ai-land-pillar b{display:block;font-size:13px;color:#faf4e8;margin-bottom:3px}
.ai-land-pillar span{display:block;font-size:12px;line-height:1.4;color:rgba(244,238,227,.72)}

@media (max-width:860px){
  .ai-land-night{background:linear-gradient(#05182522 10%,#051825c9 24%,#05182599 66%,#05182522),
    url("shore.png") 79% top/cover no-repeat}
  .ai-land-night i:nth-child(n+17){display:none}
  .ai-land-shell{gap:26px;max-width:600px}
  .ai-land-hero{grid-template-columns:minmax(0,1fr);gap:22px;margin:0;padding:0}
  .ai-land-pillars{grid-template-columns:1fr}
  .ai-land-pillar svg{float:inline-start;margin-inline-end:12px;margin-bottom:12px}
}
@media (max-width:640px){
  .ai-land-menu{inset-inline:0;top:calc(100% + 8px);width:auto;max-width:none;
    max-height:min(70dvh,460px)}
}
@media (max-width:520px){
  .ai-land-link{display:none}
  .ai-land-lang{max-width:104px}
  .ai-land-cta button{flex:1 1 auto}
  .ai-land-btn.primary{padding:0 14px}
  .ai-land-frame-cap{font-size:10.5px;white-space:normal;border-radius:12px}
}
@media (pointer:coarse){
  .ai-land-btn,.ai-land-lang{min-height:40px}
  .ai-land-btn.primary,.ai-land-btn.secondary{min-height:46px}
  .ai-land-copy button{min-height:40px}
  .ai-land-mini{min-height:34px;padding:0 11px}
}`;

function nightSky() {
  const sky = document.createElement("div");
  sky.className = "ai-land-night";
  sky.setAttribute("aria-hidden", "true");
  const rng = new Rng(42);
  for (let i = 0; i < 48; i++) {
    const light = document.createElement("i");
    const x = rng.range(0, 100);
    const atEdge = x < 14 || x > 86;
    const y = atEdge ? rng.range(8, 100) : rng.range(0, 20) + (i % 2 ? 80 : 0);
    light.style.left = x + "%";
    light.style.top = y + "%";
    light.style.animationDuration = rng.range(7, 14) + "s";
    light.style.animationDelay = -rng.range(0, 14) + "s";
    sky.append(light);
  }
  return sky;
}

export function createLandingPage(opts: LandingOptions) {
  injectStyles(LANDING_CSS);

  const root = document.createElement("div");
  root.className = "ai-landing";
  root.setAttribute("role", "region");
  root.hidden = true;

  const shell = document.createElement("div");
  shell.className = "ai-land-shell";

  // Navigation header
  const nav = document.createElement("header");
  nav.className = "ai-land-nav";
  const brand = document.createElement("div");
  brand.className = "ai-land-brand";
  const mark = Object.assign(document.createElement("img"), {
    className: "mark",
    src: "favicon.svg",
    alt: "",
  });
  brand.append(mark, bdi("agent-inception", "ltr"));

  const navRight = document.createElement("div");
  navRight.className = "ai-land-nav-right";

  const ghLink = document.createElement("a");
  ghLink.className = "ai-land-link";
  ghLink.href = GITHUB_URL;
  ghLink.target = "_blank";
  ghLink.rel = "noopener noreferrer";
  ghLink.textContent = "GitHub";

  const worldsBtn = document.createElement("button");
  worldsBtn.type = "button";
  worldsBtn.className = "ai-land-btn";
  worldsBtn.setAttribute("aria-expanded", "false");
  worldsBtn.setAttribute("aria-controls", "ai-land-worlds-menu");
  const worldsIcon = svgIcon([
    "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z",
    "M3.6 9h16.8M3.6 15h16.8",
    "M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18",
  ]);
  const worldsBtnLabel = document.createElement("span");
  const worldsBadge = Object.assign(document.createElement("span"), {
    className: "ai-land-badge",
    textContent: "0",
  });
  worldsBtn.append(worldsIcon, worldsBtnLabel, worldsBadge);

  const langSelect = document.createElement("select");
  langSelect.className = "ai-land-lang";
  langSelect.onchange = () => setLocale(langSelect.value);

  // Worlds dropdown menu
  const menu = document.createElement("div");
  menu.id = "ai-land-worlds-menu";
  menu.className = "ai-land-menu";
  menu.setAttribute("role", "dialog");
  menu.hidden = true;

  const menuHead = document.createElement("div");
  menuHead.className = "ai-land-menu-head";
  const menuTitle = document.createElement("span");
  const menuCount = document.createElement("span");
  menuHead.append(menuTitle, menuCount);

  const slotList = document.createElement("div");
  slotList.className = "ai-land-slots";

  const noticeEl = document.createElement("div");
  noticeEl.className = "ai-land-notice";

  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.accept = ".gz,.json,application/gzip,application/json";
  fileInput.style.display = "none";
  fileInput.onchange = () => {
    const file = fileInput.files?.[0];
    if (file) {
      opts.worlds.importWorld(file);
      hide();
    }
    fileInput.value = "";
  };

  const menuFoot = document.createElement("div");
  menuFoot.className = "ai-land-menu-foot";
  const newWorldBtn = document.createElement("button");
  newWorldBtn.type = "button";
  newWorldBtn.className = "ai-land-btn";
  newWorldBtn.onclick = () => {
    setMenuOpen(false);
    opts.worlds.create();
    hide();
  };
  const importBtn = document.createElement("button");
  importBtn.type = "button";
  importBtn.className = "ai-land-btn";
  importBtn.onclick = () => fileInput.click();
  menuFoot.append(newWorldBtn, importBtn);

  menu.append(menuHead, slotList, noticeEl, menuFoot, fileInput);
  navRight.append(ghLink, worldsBtn, langSelect, menu);
  nav.append(brand, navRight);

  // Main hero grid
  const hero = document.createElement("main");
  hero.className = "ai-land-hero";

  const left = document.createElement("div");
  const eyebrow = document.createElement("div");
  eyebrow.className = "ai-land-eyebrow";

  const heading = document.createElement("h1");

  const lead = document.createElement("p");
  lead.className = "ai-land-lead";

  // Small copy link box for starting a new world via an agent
  const box = document.createElement("div");
  box.className = "ai-land-box";
  const boxLabel = document.createElement("div");
  boxLabel.className = "ai-land-box-label";

  const copyRow = document.createElement("div");
  copyRow.className = "ai-land-copy";
  const urlCode = document.createElement("code");
  const copyUrlBtn = document.createElement("button");
  copyUrlBtn.type = "button";
  let copyUrlFeedback: "idle" | "copied" | "select" = "idle";
  const syncCopyUrlLabel = () => {
    copyUrlBtn.textContent = copyUrlFeedback === "copied"
      ? t("connect.copied")
      : copyUrlFeedback === "select"
      ? t("connect.select")
      : t("connect.copy");
  };
  copyUrlBtn.onclick = async () => {
    try {
      await navigator.clipboard.writeText(opts.startUrl());
      copyUrlFeedback = "copied";
    } catch {
      getSelection()?.selectAllChildren(urlCode);
      copyUrlFeedback = "select";
    }
    syncCopyUrlLabel();
    setTimeout(() => {
      copyUrlFeedback = "idle";
      syncCopyUrlLabel();
    }, 1500);
  };
  copyRow.append(urlCode, copyUrlBtn);

  const boxSub = document.createElement("div");
  boxSub.className = "ai-land-box-sub";
  const boxHint = document.createElement("span");
  const copyPromptBtn = document.createElement("button");
  copyPromptBtn.type = "button";
  copyPromptBtn.className = "ai-land-prompt-btn";
  let promptCopied = false;
  const syncPromptLabel = () => {
    copyPromptBtn.textContent = promptCopied ? t("connect.copied") : t("landing.copyPrompt");
  };
  copyPromptBtn.onclick = async () => {
    try {
      await navigator.clipboard.writeText(agentCloudHook(opts.startUrl()));
      promptCopied = true;
      syncPromptLabel();
      setTimeout(() => {
        promptCopied = false;
        syncPromptLabel();
      }, 1500);
    } catch {
      void 0;
    }
  };
  boxSub.append(boxHint, copyPromptBtn);
  box.append(boxLabel, copyRow, boxSub);

  // Primary CTA row
  const ctaRow = document.createElement("div");
  ctaRow.className = "ai-land-cta";
  const enterBtn = document.createElement("button");
  enterBtn.type = "button";
  enterBtn.className = "ai-land-btn primary";
  enterBtn.onclick = () => {
    hide();
    opts.onEnter();
  };
  const manageBtn = document.createElement("button");
  manageBtn.type = "button";
  manageBtn.className = "ai-land-btn secondary";
  manageBtn.onclick = () => {
    setMenuOpen(!menuOpen);
    if (menuOpen) menu.scrollIntoView({ block: "nearest" });
  };
  ctaRow.append(enterBtn, manageBtn);

  left.append(eyebrow, heading, lead, box, ctaRow);

  // Right showcase column
  const showcase = document.createElement("div");
  showcase.className = "ai-land-showcase";

  const frame = document.createElement("div");
  frame.className = "ai-land-frame";
  const img = document.createElement("img");
  img.src = "og.jpg";
  const cap = document.createElement("div");
  cap.className = "ai-land-frame-cap";
  frame.append(img, cap);

  const pillars = document.createElement("div");
  pillars.className = "ai-land-pillars";
  const icons = [
    svgIcon(["M12 21v-6C6 15 3 12 3 6c6 0 9 3 9 9Zm0-3c0-6 3-9 9-9 0 6-3 9-9 9ZM6 21h12"]),
    svgIcon(["M7 17l-4 4V6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H7Z", "M8 9h8m-8 4h5"]),
    svgIcon(["M12 2l9 5v10l-9 5-9-5V7l9-5ZM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5"]),
  ];
  const pillarEls: [HTMLElement, HTMLElement][] = [];
  for (const icon of icons) {
    const card = document.createElement("div");
    card.className = "ai-land-pillar";
    const b = document.createElement("b");
    const span = document.createElement("span");
    card.append(icon, b, span);
    pillars.append(card);
    pillarEls.push([b, span]);
  }
  showcase.append(frame, pillars);

  hero.append(left, showcase);
  shell.append(nav, hero);
  root.append(nightSky(), shell);
  document.body.append(root);

  let menuOpen = false;
  let lastSlots: { slots: SlotInfo[]; current: number } | null = null;
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;

  const setMenuOpen = (open: boolean) => {
    menuOpen = open;
    menu.hidden = !open;
    worldsBtn.setAttribute("aria-expanded", String(open));
  };
  worldsBtn.onclick = () => setMenuOpen(!menuOpen);

  document.addEventListener("pointerdown", (e) => {
    if (menuOpen && !navRight.contains(e.target as Node) && e.target !== manageBtn) {
      setMenuOpen(false);
    }
  }, true);
  document.addEventListener("keydown", (e) => {
    if (menuOpen && e.key === "Escape") setMenuOpen(false);
  });

  const renderSlots = (slots: SlotInfo[], current: number) => {
    lastSlots = { slots, current };
    const filled = slots.slice(0, SLOTS).filter((s) => !s.empty).length;
    worldsBadge.textContent = String(filled);
    menuCount.textContent = `${filled}/${SLOTS}`;
    slotList.replaceChildren(
      ...slots.slice(0, SLOTS).map((w) => {
        const row = document.createElement("div");
        row.className = "ai-land-slot" +
          (w.empty ? " empty" : w.slot === current ? " current" : "");
        const meta = document.createElement("div");
        meta.className = "ai-land-slot-meta";
        const name = document.createElement("div");
        name.className = "ai-land-slot-name";
        const sub = document.createElement("div");
        sub.className = "ai-land-slot-sub";
        if (w.empty) {
          name.textContent = t("panel.slotEmpty", { slot: w.slot + 1 });
          meta.append(name);
          row.append(meta);
          return row;
        }
        name.textContent = t("panel.slotLabel", { slot: w.slot + 1, name: w.name, day: w.day });
        const villagersText = w.villagers.length
          ? (isRtlPack()
            ? w.villagers.map((v) => bidiIsolate(v)).join("، ")
            : w.villagers.join(", "))
          : t("panel.slotNobody");
        sub.textContent = villagersText +
          (w.savedAt ? ` · ${formatDateTime(w.savedAt)}` : "");
        meta.append(name, sub);

        const acts = document.createElement("div");
        acts.className = "ai-land-slot-acts";
        const launchBtn = document.createElement("button");
        launchBtn.type = "button";
        launchBtn.className = "ai-land-mini go";
        launchBtn.textContent = t("panel.slotOpen");
        launchBtn.title = t("panel.slotOpenTitle");
        launchBtn.onclick = () => {
          setMenuOpen(false);
          if (w.slot !== current) opts.worlds.open(w.slot);
          hide();
          opts.onEnter();
        };
        const expBtn = document.createElement("button");
        expBtn.type = "button";
        expBtn.className = "ai-land-mini";
        expBtn.textContent = "⤓";
        expBtn.title = t("panel.slotExportTitle");
        expBtn.setAttribute("aria-label", t("panel.slotExportTitle"));
        expBtn.onclick = () => opts.worlds.exportWorld(w.slot);
        acts.append(launchBtn, expBtn);

        if (w.slot !== current) {
          const delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "ai-land-mini";
          delBtn.textContent = "×";
          delBtn.title = t("panel.slotDeleteTitle");
          delBtn.setAttribute("aria-label", t("panel.slotDeleteTitle"));
          delBtn.onclick = () => opts.worlds.remove(w.slot);
          acts.append(delBtn);
        }
        row.append(meta, acts);
        return row;
      }),
    );
  };

  const applyLocale = () => {
    root.setAttribute("aria-label", "agent-inception");
    populateLanguageSelect(langSelect);
    eyebrow.textContent = t("landing.eyebrow");
    heading.textContent = t("landing.heading");
    lead.textContent = t("connect.lead");
    boxLabel.textContent = t("landing.linkLabel");
    boxHint.textContent = t("landing.linkHint");
    img.alt = t("landing.frameAlt");
    cap.textContent = t("landing.frameCap");
    pillarEls[0][0].textContent = t("landing.pillar1Title");
    pillarEls[0][1].textContent = t("landing.pillar1Desc");
    pillarEls[1][0].textContent = t("landing.pillar2Title");
    pillarEls[1][1].textContent = t("landing.pillar2Desc");
    pillarEls[2][0].textContent = t("landing.pillar3Title");
    pillarEls[2][1].textContent = t("landing.pillar3Desc");
    worldsBtnLabel.textContent = t("panel.worlds");
    menuTitle.textContent = t("panel.worlds");
    newWorldBtn.textContent = t("panel.newWorld");
    importBtn.textContent = t("panel.importWorld");
    enterBtn.textContent = t("connect.startWatching");
    manageBtn.textContent = t("panel.worlds");
    urlCode.textContent = opts.startUrl();
    syncCopyUrlLabel();
    syncPromptLabel();
    if (lastSlots) renderSlots(lastSlots.slots, lastSlots.current);
  };

  const show = () => {
    urlCode.textContent = opts.startUrl();
    root.hidden = false;
  };
  const hide = () => {
    setMenuOpen(false);
    root.hidden = true;
  };

  applyLocale();
  onLocaleChange(applyLocale);

  return {
    show,
    hide,
    get open() {
      return !root.hidden;
    },
    worlds: renderSlots,
    notice(text: string) {
      noticeEl.textContent = text;
      noticeEl.style.display = "block";
      setMenuOpen(true);
      clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => (noticeEl.style.display = "none"), 15_000);
    },
  };
}

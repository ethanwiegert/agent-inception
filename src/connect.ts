import type { LinkState } from "./agentlink.ts";
import {
  agentCloudHook,
  agentPrompt,
  bdi,
  type MessageKey,
  onLocaleChange,
  populateLanguageSelect,
  setLocale,
  t,
} from "./i18n.ts";
import { injectStyles } from "./ui/dom.ts";

export interface ConnectInfo {
  agentUrl: string;
  state: LinkState;
  paired: boolean;
  ephemeral: boolean;
  worldName: string;
}

const CONNECT_CSS = `
.ai-connect{position:fixed;inset:0;display:grid;background:rgba(5,8,12,.42);
  z-index:19;font:14px/1.5 ui-sans-serif,system-ui,sans-serif;color:#1d232c;padding:16px;
  padding:max(16px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right))
  max(16px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left));
  box-sizing:border-box;overflow:auto;overscroll-behavior:contain}
.ai-connect>div{margin:auto;width:min(480px,100%);background:#f6f4ee;border-radius:16px;
  padding:20px 22px 18px;box-shadow:0 16px 52px rgba(0,0,0,.46);box-sizing:border-box}
.ai-connect .head-row{display:flex;justify-content:space-between;align-items:center;gap:10px;
  flex-wrap:wrap}
.ai-connect h1{margin:0;font-size:19px;letter-spacing:-.01em}
.ai-connect .lang{padding:3px 8px;border-radius:7px;border:1px solid #c9c3b4;background:#fff;
  color:#1d232c;font:inherit;font-size:12px;max-width:160px}
.ai-connect .lead{margin:8px 0 14px;color:#3c4450;font-size:14px}
.ai-connect h2{margin:14px 0 5px;font-size:12px;text-transform:uppercase;letter-spacing:.06em;
  color:#6b6556}
.ai-connect .copy{display:flex;gap:6px;align-items:flex-start;margin:4px 0}
.ai-connect code,.ai-connect pre{flex:1;min-width:0;margin:0;padding:8px 10px;border-radius:8px;
  background:#fff;border:1px solid #d6d0c1;font:12px/1.45 ui-monospace,monospace;
  white-space:pre-wrap;overflow-wrap:anywhere;color:#1d232c}
.ai-connect code.ltr,.ai-connect pre.ltr{direction:ltr;text-align:left}
.ai-connect details{margin-top:12px;border-top:1px solid #e2ddd0;padding-top:10px}
.ai-connect summary{font-size:13px;font-weight:600;color:#4e493d;cursor:pointer;list-style:none}
.ai-connect summary::-webkit-details-marker{display:none}
.ai-connect summary::before{content:"▸ ";opacity:.7}
.ai-connect details[open]>summary::before{content:"▾ "}
.ai-connect button{padding:6px 13px;border-radius:8px;border:1px solid #8a8576;background:#fff;
  font:inherit;font-size:13px;cursor:pointer;color:#1d232c}
.ai-connect button.primary{background:#2f5d3a;border-color:#2f5d3a;color:#fff;font-weight:600}
.ai-connect small{display:block;color:#6b6556;margin-top:5px;font-size:12px}
.ai-connect .label{font-size:12px;color:#6b6556;margin-top:8px}
.ai-connect .status{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:#3c4450}
.ai-connect .dot{width:8px;height:8px;border-radius:50%;background:#c9a13b}
.ai-connect .dot.on{background:#3f9a4f}
.ai-connect .dot.off{background:#b4513b}
.ai-connect .row{display:flex;justify-content:space-between;align-items:center;gap:8px;
  margin-top:16px;flex-wrap:wrap}
.ai-connect .tabs{display:flex;gap:4px;flex-wrap:wrap;margin:10px 0 6px}
.ai-connect .tabs button{padding:4px 10px;font-size:12px}
.ai-connect .tabs button[aria-selected=true]{background:#2f5d3a;border-color:#2f5d3a;color:#fff}
.ai-connect ol{margin:6px 0;padding-inline-start:20px;font-size:13px}
.ai-connect li{margin:4px 0}
.ai-connect .warn{color:#8a4b2a}
@media (pointer:coarse){.ai-connect button{min-height:42px;padding:8px 14px}
  .ai-connect .lang{min-height:36px;font-size:14px}
  .ai-connect summary{padding:6px 0}}
@media (max-width:520px){.ai-connect{padding:10px}.ai-connect>div{padding:16px 14px 14px}
  .ai-connect h1{font-size:18px}
  .ai-connect .tabs{display:grid;grid-template-columns:1fr 1fr;gap:6px}
  .ai-connect .row>div{display:flex;gap:6px;width:100%}
  .ai-connect .row>div>button{flex:1}}`;

export const PROMPT =
  "Play agent-inception: call join, follow the server instructions to build something fun on " +
  "the island, narrate with say, watch for my chat messages, and save notes with journal_write " +
  "before you stop.";

type Tab = "claude" | "chatgpt" | "code" | "other";

const CHAT_STEPS: Record<
  "claude" | "chatgpt",
  { steps: { key: MessageKey; hasUrl?: boolean }[]; note: MessageKey }
> = {
  claude: {
    steps: [
      { key: "connect.claudeStep1" },
      { key: "connect.claudeStep2", hasUrl: true },
      { key: "connect.claudeStep3" },
    ],
    note: "connect.claudeNote",
  },
  chatgpt: {
    steps: [
      { key: "connect.chatgptStep1" },
      { key: "connect.chatgptStep2", hasUrl: true },
      { key: "connect.chatgptStep3" },
    ],
    note: "connect.chatgptNote",
  },
};

const renderBoldRuns = (text: string) => {
  const span = document.createElement("span");
  text.split("**").forEach((part, i) => {
    if (!part) return;
    if (i % 2) {
      const b = document.createElement("b");
      b.dir = "auto";
      b.textContent = part;
      span.append(b);
    } else {
      span.append(part);
    }
  });
  return span;
};

export const cloudHook = (url: string) =>
  `Connect to the MCP server ${url} (agent-inception, Streamable HTTP, no auth), call join, ` +
  "follow its instructions to build something fun on the island, narrate with say, watch for my " +
  "chat messages, and save notes with journal_write before you stop.";

export const reachableFromCloud = (url: string) =>
  /^https:\/\//.test(url) && !/^https:\/\/(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url);

const STATES: Record<LinkState, [string, MessageKey]> = {
  connecting: ["", "connect.stateConnecting"],
  connected: ["on", "connect.stateConnected"],
  offline: ["off", "connect.stateOffline"],
  replaced: ["off", "connect.stateReplaced"],
  refused: ["off", "connect.stateRefused"],
};

export function createConnectCard(
  info: () => ConnectInfo,
  renew: () => Promise<void>,
) {
  injectStyles(CONNECT_CSS);
  let root: HTMLDivElement | null = null;
  let refresh = () => {};
  let applyLocale = () => {};

  const close = () => {
    root?.remove();
    root = null;
    refresh = () => {};
    applyLocale = () => {};
  };

  onLocaleChange(() => {
    if (root) {
      applyLocale();
      refresh();
    }
  });

  const copyRow = (text: () => string, opts: { block?: boolean; ltr?: boolean } = {}) => {
    const row = document.createElement("div");
    row.className = "copy";
    const code = document.createElement(opts.block ? "pre" : "code");
    if (opts.ltr) code.className = "ltr";
    else code.dir = "auto";
    const b = document.createElement("button");
    b.type = "button";
    let feedback: "idle" | "copied" | "select" = "idle";
    const updateLabel = () => {
      b.textContent = feedback === "copied"
        ? t("connect.copied")
        : feedback === "select"
        ? t("connect.select")
        : t("connect.copy");
    };
    updateLabel();
    b.onclick = async () => {
      try {
        await navigator.clipboard.writeText(text());
        feedback = "copied";
      } catch {
        getSelection()?.selectAllChildren(code);
        feedback = "select";
      }
      updateLabel();
      setTimeout(() => {
        feedback = "idle";
        updateLabel();
      }, 1500);
    };
    row.append(code, b);
    return {
      row,
      set: () => {
        code.textContent = text();
        updateLabel();
      },
    };
  };

  const show = () => {
    if (root) return;
    root = document.createElement("div");
    root.className = "ai-connect";
    root.dataset.modal = "connect";
    const card = document.createElement("div");
    card.setAttribute("role", "dialog");

    const headRow = document.createElement("div");
    headRow.className = "head-row";
    const title = document.createElement("h1");
    const langSelect = document.createElement("select");
    langSelect.className = "lang";
    langSelect.onchange = () => setLocale(langSelect.value);
    headRow.append(title, langSelect);

    const lead = document.createElement("p");
    lead.className = "lead";

    const rows: { set: () => void }[] = [];
    const trackRow = <T extends { row: HTMLElement; set: () => void }>(r: T) => (rows.push(r), r);

    const h1 = document.createElement("h2");
    const primaryLink = trackRow(copyRow(() => info().agentUrl, { ltr: true }));
    const localWarn = document.createElement("small");
    localWarn.className = "warn";

    const h2 = document.createElement("h2");
    const prompt = trackRow(copyRow(() => agentPrompt(), { block: true }));

    // Collapsible client-specific guides keep the default modal ultra-clean.
    const guidesBox = document.createElement("details");
    const guidesSummary = document.createElement("summary");

    const label = () => {
      const d = document.createElement("div");
      d.className = "label";
      return d;
    };

    const tabs = document.createElement("div");
    tabs.className = "tabs";
    tabs.setAttribute("role", "tablist");
    const panels = new Map<Tab, HTMLDivElement>();
    const tabButtons = new Map<Tab, HTMLButtonElement>();
    let current: Tab = reachableFromCloud(info().agentUrl) ? "claude" : "code";
    const select = (tabId: Tab) => {
      current = tabId;
      for (const [k, b] of tabButtons) b.setAttribute("aria-selected", String(k === tabId));
      for (const [k, p] of panels) p.hidden = k !== tabId;
      refresh();
    };
    const tabKeys: [Tab, MessageKey][] = [
      ["claude", "connect.tabClaude"],
      ["chatgpt", "connect.tabChatgpt"],
      ["code", "connect.tabCode"],
      ["other", "connect.tabOther"],
    ];
    for (const [tabId] of tabKeys) {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "tab");
      b.onclick = () => select(tabId);
      tabButtons.set(tabId, b);
      tabs.append(b);
      const p = document.createElement("div");
      p.setAttribute("role", "tabpanel");
      panels.set(tabId, p);
    }

    const chatTextSlots: { el: HTMLElement; key: MessageKey }[] = [];
    const chatNotes: { el: HTMLElement; key: MessageKey }[] = [];
    for (const tabId of ["claude", "chatgpt"] as const) {
      const ol = document.createElement("ol");
      for (const step of CHAT_STEPS[tabId].steps) {
        const li = document.createElement("li");
        const slot = document.createElement("span");
        chatTextSlots.push({ el: slot, key: step.key });
        li.append(slot);
        if (step.hasUrl) li.append(trackRow(copyRow(() => info().agentUrl, { ltr: true })).row);
        ol.append(li);
      }
      const note = document.createElement("small");
      chatNotes.push({ el: note, key: CHAT_STEPS[tabId].note });
      panels.get(tabId)!.append(ol, note);
    }

    const codeLabel = label();
    const cc = trackRow(
      copyRow(() => `claude mcp add --transport http agent-inception ${info().agentUrl}`, {
        ltr: true,
      }),
    );
    panels.get("code")!.append(codeLabel, cc.row);

    const other = trackRow(copyRow(
      () =>
        JSON.stringify(
          { mcpServers: { "agent-inception": { type: "http", url: info().agentUrl } } },
          null,
          2,
        ),
      { block: true, ltr: true },
    ));
    const otherIntro = document.createElement("small");
    const otherHookLabel = label();
    const configLabel = label();
    panels.get("other")!.append(
      otherIntro,
      otherHookLabel,
      trackRow(copyRow(() => agentCloudHook(info().agentUrl), { block: true })).row,
      configLabel,
      other.row,
    );

    guidesBox.append(guidesSummary, tabs, ...panels.values());

    const status = document.createElement("span");
    status.className = "status";
    const dot = document.createElement("span");
    dot.className = "dot";
    const statusText = document.createElement("span");
    status.append(dot, statusText);
    status.onclick = () => dispatchEvent(new Event("focus"));

    const footer = document.createElement("div");
    footer.className = "row";
    const buttons = document.createElement("div");
    const fresh = document.createElement("button");
    fresh.type = "button";
    fresh.onclick = async () => {
      if (!confirm(t("connect.newLinkConfirm"))) return;
      await renew();
      refresh();
    };
    const watch = document.createElement("button");
    watch.type = "button";
    watch.className = "primary";
    watch.onclick = close;
    buttons.append(fresh, " ", watch);
    footer.append(status, buttons);

    card.append(
      headRow,
      lead,
      h1,
      primaryLink.row,
      localWarn,
      h2,
      prompt.row,
      guidesBox,
      footer,
    );
    root.append(card);
    root.onpointerdown = (e) => {
      if (e.target === root) close();
    };
    root.onkeydown = (e) => {
      if (e.key === "Escape") close();
    };
    document.body.append(root);
    watch.focus();

    applyLocale = () => {
      card.setAttribute("aria-label", t("connect.aria"));
      populateLanguageSelect(langSelect);
      lead.textContent = t("connect.lead");
      h1.textContent = t("connect.step1");
      h2.textContent = t("connect.step2");
      guidesSummary.textContent = `${t("connect.tabClaude")} / ${t("connect.tabChatgpt")} / ${
        t("connect.tabCode")
      } / ${t("connect.tabOther")}`;
      for (const [tabId, key] of tabKeys) tabButtons.get(tabId)!.textContent = t(key);
      localWarn.textContent = t("connect.localWarn");
      for (const slot of chatTextSlots) slot.el.replaceChildren(renderBoldRuns(t(slot.key)));
      for (const note of chatNotes) {
        note.el.textContent = `${t(note.key)} ${t("connect.menuMoveNote")}`;
      }
      codeLabel.textContent = t("connect.codeLabel");
      otherIntro.textContent = t("connect.otherIntro");
      otherHookLabel.textContent = t("connect.otherHookLabel");
      configLabel.textContent = t("connect.otherConfig");
      fresh.textContent = t("connect.newLink");
      fresh.title = t("connect.newLinkTitle");
      watch.textContent = t("connect.startWatching");
    };

    refresh = () => {
      if (!root) return;
      const i = info();
      title.replaceChildren(bdi("agent-inception", "ltr"), " · ", bdi(i.worldName));
      for (const r of rows) r.set();
      localWarn.style.display = reachableFromCloud(i.agentUrl) || !i.paired ? "none" : "";
      fresh.style.display = i.paired ? "" : "none";
      const [cls, key] = STATES[i.state];
      dot.className = `dot ${cls}`;
      statusText.textContent = t(key);
    };
    applyLocale();
    select(current);
  };

  return {
    show,
    close,
    update: () => refresh(),
    get open() {
      return root !== null;
    },
  };
}

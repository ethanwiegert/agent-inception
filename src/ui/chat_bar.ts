import { onLocaleChange, t } from "../i18n.ts";
import { CHAT_MAX_TEXT } from "../sim/board.ts";
import { injectStyles, svgIcon } from "./dom.ts";

const CHAT_CSS = `
.ai-chat{position:fixed;z-index:6;left:calc(12px + env(safe-area-inset-left));
  bottom:calc(12px + env(safe-area-inset-bottom));
  width:min(380px,calc(100vw - 220px));box-sizing:border-box;
  display:flex;align-items:center;gap:6px;padding:5px 6px 5px 12px;
  border-radius:999px;background:rgba(20,19,26,.72);backdrop-filter:blur(12px);
  -webkit-backdrop-filter:blur(12px);border:1px solid rgba(255,244,218,.22);
  box-shadow:0 6px 24px rgba(8,8,14,.35);font:13px/1.35 ui-sans-serif,system-ui,sans-serif;
  color:#f5efe4}
.ai-chat:focus-within{border-color:rgba(184,223,144,.82);background:rgba(20,19,26,.86)}
.ai-chat select{max-width:96px;padding:4px 6px;border-radius:999px;border:1px solid rgba(255,244,218,.18);
  background:rgba(34,32,44,.82);color:#e9e1d2;font:600 12px/1 ui-sans-serif,system-ui,sans-serif;
  flex:none}
.ai-chat select[hidden]{display:none}
.ai-chat input{flex:1;min-width:0;border:0;background:none;color:#faf4e8;font:inherit;
  outline:none;padding:4px 2px}
.ai-chat input::placeholder{color:rgba(242,235,224,.56)}
.ai-chat button{width:32px;height:32px;border-radius:999px;border:0;background:#3a7048;
  color:#fff;display:grid;place-items:center;cursor:pointer;padding:0;flex:none;
  transition:background .15s,opacity .15s;-webkit-tap-highlight-color:transparent;
  touch-action:manipulation}
.ai-chat button:disabled{opacity:.42;cursor:default}
@media (hover:hover){.ai-chat button:not(:disabled):hover{background:#468656}}
.ai-chat button svg{width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:2;
  stroke-linecap:round;stroke-linejoin:round}
@media (pointer:coarse){
  .ai-chat{padding:6px 6px 6px 14px}
  .ai-chat input{font-size:16px;min-height:36px}
  .ai-chat select{font-size:14px;min-height:34px}
  .ai-chat button{width:38px;height:38px}
}
@media (max-width:640px){
  .ai-chat{left:calc(10px + env(safe-area-inset-left));
    right:calc(10px + env(safe-area-inset-right));width:auto;
    bottom:calc(10px + env(safe-area-inset-bottom))}
}`;

export function createChatBar(onSend: (text: string, forName: string | null) => void) {
  injectStyles(CHAT_CSS);

  const form = document.createElement("form");
  form.className = "ai-chat";

  const target = document.createElement("select");
  target.hidden = true;

  const input = document.createElement("input");
  input.type = "text";
  input.maxLength = CHAT_MAX_TEXT;
  input.autocomplete = "off";
  input.enterKeyHint = "send";

  const sendBtn = document.createElement("button");
  sendBtn.type = "submit";
  sendBtn.disabled = true;
  sendBtn.append(svgIcon(["M22 2L11 13", "M22 2l-7 20-4-9-9-4 20-7Z"]));

  const syncDisabled = () => {
    sendBtn.disabled = input.value.trim().length === 0;
  };
  input.oninput = syncDisabled;
  input.onkeydown = (e) => {
    e.stopPropagation();
  };

  form.onsubmit = (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    onSend(text, target.hidden ? null : (target.value || null));
    input.value = "";
    syncDisabled();
  };

  form.append(target, input, sendBtn);
  document.body.append(form);

  let lastAgentsKey = "";
  const applyLocale = () => {
    input.placeholder = t("panel.wishPlaceholder");
    input.setAttribute("aria-label", t("panel.wishAria"));
    target.setAttribute("aria-label", t("panel.wishForAria"));
    sendBtn.title = t("panel.wishPin");
    sendBtn.setAttribute("aria-label", t("panel.wishPin"));
    lastAgentsKey = "";
  };
  applyLocale();
  onLocaleChange(applyLocale);

  return {
    updateAgents(agentNames: string[]) {
      const key = agentNames.join("\n");
      if (key === lastAgentsKey) return;
      lastAgentsKey = key;
      target.hidden = agentNames.length < 2;
      if (target.hidden) {
        target.value = "";
        return;
      }
      const selected = target.value;
      target.replaceChildren(
        Object.assign(document.createElement("option"), {
          value: "",
          textContent: t("panel.wishAnyone"),
        }),
        ...agentNames.map((name) =>
          Object.assign(document.createElement("option"), {
            value: name,
            textContent: name,
            dir: "auto",
          })
        ),
      );
      target.value = agentNames.includes(selected) ? selected : "";
    },
    focus() {
      input.focus();
    },
  };
}

import { injectStyles } from "./dom.ts";

export type WatchChoice =
  | { action: "new-slot"; slot: number }
  | { action: "replace" }
  | { action: "cancel" };

export interface WatchPromptOptions {
  worldName: string;
  day: number;
  freeSlot: number | null;
}

const WATCH_PROMPT_CSS = `
.ai-watch{position:fixed;inset:0;display:grid;background:rgba(5,8,12,.52);z-index:22;
  font:14px/1.5 ui-sans-serif,system-ui,sans-serif;color:#1d232c;padding:16px;
  padding:max(16px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right))
  max(16px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left));
  box-sizing:border-box;overflow:auto;overscroll-behavior:contain}
.ai-watch>div{margin:auto;width:min(440px,100%);background:#f6f4ee;border-radius:16px;
  padding:20px 22px 18px;box-shadow:0 16px 52px rgba(0,0,0,.46);box-sizing:border-box}
.ai-watch h1{margin:0 0 8px;font-size:18px;letter-spacing:-.01em}
.ai-watch p{margin:0 0 10px;color:#3c4450;font-size:14px}
.ai-watch .note{padding:9px 11px;border-radius:10px;background:#ece8dc;color:#4a453a;
  font-size:13px;margin:10px 0 16px}
.ai-watch .actions{display:flex;flex-direction:column;gap:8px}
.ai-watch button{padding:9px 14px;border-radius:9px;border:1px solid #8a8576;background:#fff;
  font:inherit;font-size:14px;cursor:pointer;color:#1d232c;text-align:center}
.ai-watch button.primary{background:#2f5d3a;border-color:#2f5d3a;color:#fff;font-weight:600}
.ai-watch button.ghost{background:transparent;border-color:transparent;color:#5d584d}
.ai-watch button:hover{filter:brightness(.97)}
@media (pointer:coarse){.ai-watch button{min-height:44px;padding:10px 14px}}`;

/**
 * Ask the user before binding an incoming `#watch=` invite link to a slot that
 * already holds a saved world or an existing pairing secret.
 */
export function askWatchTarget(opts: WatchPromptOptions): Promise<WatchChoice> {
  injectStyles(WATCH_PROMPT_CSS);
  return new Promise((resolve) => {
    const root = document.createElement("div");
    root.className = "ai-watch";
    root.dataset.modal = "watch-confirm";

    const card = document.createElement("div");
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");

    const title = document.createElement("h1");
    title.textContent = "Connect this agent to a world?";

    const lead = document.createElement("p");
    lead.textContent =
      "Opening a watch link lets that agent build, craft, and chat in the world you pick. " +
      "Your saved worlds stay local in this browser.";

    const note = document.createElement("div");
    note.className = "note";
    note.textContent = opts.freeSlot !== null
      ? `Your active slot is "${opts.worldName}" (Day ${opts.day}). Start in a fresh slot to ` +
        "keep it untouched, or connect here to replace its current agent link."
      : `Your active slot is "${opts.worldName}" (Day ${opts.day}) and all world slots are full. ` +
        "Connecting here replaces this world's current agent link.";

    const actions = document.createElement("div");
    actions.className = "actions";

    const finish = (choice: WatchChoice) => {
      removeEventListener("keydown", onKey);
      root.remove();
      resolve(choice);
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") finish({ action: "cancel" });
    };
    addEventListener("keydown", onKey);

    if (opts.freeSlot !== null) {
      const freshBtn = document.createElement("button");
      freshBtn.type = "button";
      freshBtn.className = "primary";
      freshBtn.textContent = `Start in fresh world (Slot ${opts.freeSlot + 1})`;
      freshBtn.onclick = () => finish({ action: "new-slot", slot: opts.freeSlot! });
      actions.append(freshBtn);
    }

    const replaceBtn = document.createElement("button");
    replaceBtn.type = "button";
    if (opts.freeSlot === null) replaceBtn.className = "primary";
    replaceBtn.textContent = `Connect to "${opts.worldName}"`;
    replaceBtn.onclick = () => finish({ action: "replace" });

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "ghost";
    cancelBtn.textContent = "Cancel";
    cancelBtn.onclick = () => finish({ action: "cancel" });

    actions.append(replaceBtn, cancelBtn);
    card.append(title, lead, note, actions);
    root.append(card);
    document.body.append(root);
    (actions.firstElementChild as HTMLButtonElement | null)?.focus();
  });
}

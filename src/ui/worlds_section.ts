import { bidiIsolate, formatDateTime, isRtlPack, t } from "../i18n.ts";
import { type SlotInfo, SLOTS } from "../sim/protocol.ts";

export interface WorldsSectionHandlers {
  open: (slot: number) => void;
  create: () => void;
  remove: (slot: number) => void;
  exportWorld: (slot: number) => void;
  importWorld: (file: File) => void;
}

export function createWorldsSection(
  head: HTMLDivElement,
  container: HTMLDivElement,
  makeButton: (label: string, onclick: () => void) => HTMLButtonElement,
  on: WorldsSectionHandlers,
) {
  const slotList = document.createElement("div");
  slotList.style.cssText = "display:grid;gap:4px;min-width:0";
  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.accept = ".gz,.json,application/gzip,application/json";
  fileInput.style.display = "none";
  fileInput.onchange = () => {
    const file = fileInput.files?.[0];
    if (file) on.importWorld(file);
    fileInput.value = "";
  };
  const note = document.createElement("div");
  note.style.cssText = "color:#e8c46a;margin-top:4px;display:none";
  const btnRow = document.createElement("div");
  btnRow.className = "btn-row";
  btnRow.style.marginTop = "6px";
  const newWorldBtn = makeButton(t("panel.newWorld"), () => on.create());
  const importBtn = makeButton(t("panel.importWorld"), () => fileInput.click());
  btnRow.append(newWorldBtn, importBtn);
  container.append(slotList, btnRow, fileInput, note);

  let noteTimer: ReturnType<typeof setTimeout> | undefined;
  let lastSlots: { slots: SlotInfo[]; current: number } | null = null;

  const render = (slots: SlotInfo[], current: number) => {
    lastSlots = { slots, current };
    slotList.replaceChildren(
      ...slots.slice(0, SLOTS).map((w) => {
        const row = document.createElement("div");
        row.style.cssText =
          "display:flex;align-items:center;gap:4px;min-width:0;max-width:100%;overflow:hidden";
        const label = document.createElement("span");
        label.style.cssText = "flex:1;min-width:0;white-space:nowrap;overflow:hidden;" +
          "text-overflow:ellipsis;" + (w.slot === current ? "color:#9fd36b" : "");
        if (w.empty) {
          label.textContent = t("panel.slotEmpty", { slot: w.slot + 1 });
          label.style.opacity = "0.5";
          row.append(label);
          return row;
        }
        label.textContent = t("panel.slotLabel", { slot: w.slot + 1, name: w.name, day: w.day });
        const villagersText = w.villagers.length
          ? (isRtlPack()
            ? w.villagers.map((v) => bidiIsolate(v)).join("، ")
            : w.villagers.join(", "))
          : t("panel.slotNobody");
        label.title = t("panel.slotSeed", { seed: w.seed }) +
          ` · ${villagersText}` +
          (w.savedAt ? ` · ${t("panel.slotSaved", { date: formatDateTime(w.savedAt) })}` : "");
        const smallBtn = (text: string, title: string, fn: () => void) => {
          const btn = makeButton(text, fn);
          btn.title = title;
          btn.setAttribute("aria-label", title);
          btn.classList.add("small");
          return btn;
        };
        row.append(label);
        if (w.slot !== current) {
          row.append(
            smallBtn(t("panel.slotOpen"), t("panel.slotOpenTitle"), () => on.open(w.slot)),
          );
        }
        row.append(smallBtn("⤓", t("panel.slotExportTitle"), () => on.exportWorld(w.slot)));
        if (w.slot !== current) {
          row.append(smallBtn("×", t("panel.slotDeleteTitle"), () => on.remove(w.slot)));
        }
        return row;
      }),
    );
  };

  return {
    applyLocale() {
      head.textContent = t("panel.worlds");
      newWorldBtn.textContent = t("panel.newWorld");
      importBtn.textContent = t("panel.importWorld");
      if (lastSlots) render(lastSlots.slots, lastSlots.current);
    },
    render,
    notice(text: string) {
      note.textContent = text;
      note.style.display = "";
      clearTimeout(noteTimer);
      noteTimer = setTimeout(() => (note.style.display = "none"), 15_000);
    },
  };
}

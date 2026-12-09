import { bdi, isRtlPack, t } from "../i18n.ts";
import { BOARD_LIMITS, type Wish } from "../sim/board.ts";

export interface BoardSectionHandlers {
  wish: (text: string, forName: string | null) => void;
  unpin: (id: number) => void;
  hideReply: (wish: number, index: number, hidden: boolean) => void;
}

export function createBoardSection(
  head: HTMLDivElement,
  container: HTMLDivElement,
  makeButton: (label: string, onclick: () => void) => HTMLButtonElement,
  on: BoardSectionHandlers,
) {
  const wishText = document.createElement("input");
  wishText.maxLength = BOARD_LIMITS.text;
  wishText.enterKeyHint = "send";
  const wishFor = document.createElement("select");
  const pin = () => {
    const text = wishText.value.trim();
    if (!text) return;
    on.wish(text, wishFor.value || null);
    wishText.value = "";
  };
  wishText.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) pin();
  };
  const pinButton = makeButton(t("panel.wishPin"), pin);
  const wishes = document.createElement("div");
  wishes.style.cssText = "max-height:140px;overflow:auto";
  container.append(wishText, wishFor, pinButton, wishes);

  let boardVersion = -1;
  let forKey: string | null = null;

  return {
    applyLocale() {
      head.textContent = t("panel.board");
      wishText.placeholder = t("panel.wishPlaceholder");
      wishText.setAttribute("aria-label", t("panel.wishAria"));
      wishFor.setAttribute("aria-label", t("panel.wishForAria"));
      pinButton.textContent = t("panel.wishPin");
    },
    invalidate() {
      forKey = null;
      boardVersion = -1;
    },
    update(agentNames: string[], board: Wish[], version: number) {
      const nextForKey = agentNames.join("\n");
      if (nextForKey !== forKey) {
        forKey = nextForKey;
        const selected = wishFor.value;
        wishFor.replaceChildren(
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
        wishFor.value = agentNames.includes(selected) ? selected : "";
      }
      if (version === boardVersion) return;
      boardVersion = version;
      const openCount = board.filter((w) => !w.done).length;
      head.textContent = t("panel.boardHead", { open: openCount, max: BOARD_LIMITS.open });
      const arrow = isRtlPack() ? " ← " : " → ";
      wishes.replaceChildren(
        ...[...board].reverse().map((w) => {
          const item = document.createElement("div");
          item.style.cssText = `margin-top:6px;opacity:${w.done ? ".6" : ".95"}`;
          const header = document.createElement("div");
          const unpinBtn = makeButton("×", () => on.unpin(w.id));
          unpinBtn.title = t("panel.wishUnpin");
          unpinBtn.setAttribute("aria-label", t("panel.wishUnpin"));
          unpinBtn.classList.add("small");
          unpinBtn.style.cssText = "float:inline-end;margin-inline-start:4px";
          header.append(
            unpinBtn,
            bdi(`#${w.id}`, "ltr"),
            ...(w.for ? [arrow, bdi(w.for)] : []),
            ...(w.done ? [" ✓ ", bdi(w.done.by)] : []),
            ": ",
            bdi(w.text),
          );
          item.append(header);
          w.replies.forEach((reply, idx) => {
            const line = document.createElement("div");
            line.style.cssText = `padding-inline-start:10px;color:#a9c48b${
              reply.hidden ? ";opacity:.45" : ""
            }`;
            const hideBtn = makeButton("×", () => on.hideReply(w.id, idx, !reply.hidden));
            hideBtn.title = reply.hidden ? t("panel.wishShow") : t("panel.wishHide");
            hideBtn.setAttribute("aria-label", hideBtn.title);
            hideBtn.classList.add("small");
            hideBtn.style.cssText = "float:inline-end;margin-inline-start:4px";
            line.append(hideBtn, bdi(reply.by), ": ", bdi(reply.text));
            item.append(line);
          });
          if (w.done?.note) {
            const line = document.createElement("div");
            line.style.cssText = "padding-inline-start:10px;color:#a9c48b";
            line.append(bdi(w.done.by), ": ", bdi(w.done.note));
            item.append(line);
          }
          return item;
        }),
      );
      if (!board.length) wishes.textContent = t("panel.wishEmpty");
    },
  };
}

import { localizeWorkerMessage, t } from "./i18n.ts";
import { setPref } from "./prefs.ts";
import { chronicleClearSlot } from "./sharestudio.ts";
import { type SlotInfo, SLOTS, type SlotsReply } from "./sim/protocol.ts";
import type { SimClient } from "./simclient.ts";
import { downloadBlob } from "./ui/dom.ts";

export interface WorldManagerUi {
  worlds(slots: SlotInfo[], current: number): void;
  notice(text: string): void;
}

export function createWorldManager(client: SimClient, ui: WorldManagerUi) {
  const refresh = async (reply?: SlotsReply) => {
    const r = reply ?? await client.slots({ op: "list" });
    ui.worlds(r.slots, client.slot);
    if (r.error) ui.notice(localizeWorkerMessage(r.error));
    return r;
  };

  const openWorld = async (slot: number, seed?: number) => {
    await client.slots({ op: "save" });
    setPref("slot", String(slot));
    const url = new URL(location.href);
    url.searchParams.delete("seed");
    url.searchParams.delete("slot");
    url.searchParams.set("play", "1");
    if (seed !== undefined) url.searchParams.set("seed", String(seed));
    location.href = url.href;
  };

  const handlers = {
    open: (slot: number) => void openWorld(slot),
    async create() {
      const { slots } = await client.slots({ op: "list" });
      const free = slots.find((s) => s.empty);
      if (!free) return ui.notice(t("panel.allSlotsFull", { slots: SLOTS }));
      await openWorld(free.slot, (Math.random() * 1e6) | 0);
    },
    async remove(slot: number) {
      const r = await client.slots({ op: "list" });
      const info = r.slots[slot];
      if (!info || info.empty) return;
      if (!confirm(t("panel.deleteConfirm", { name: info.name, seed: info.seed, day: info.day }))) {
        return;
      }
      setPref(`link.${slot}`, null);
      await chronicleClearSlot(slot);
      await refresh(await client.slots({ op: "delete", slot }));
    },
    async exportWorld(slot: number) {
      const r = await client.slots({ op: "export", slot });
      if (!r.file) return refresh(r);
      downloadBlob(new Blob([r.file.bytes], { type: "application/gzip" }), r.file.name);
    },
    async importWorld(file: File) {
      const r = await client.slots({ op: "import", data: await file.arrayBuffer() });
      if (r.slot === undefined) return refresh(r);
      setPref(`link.${r.slot}`, null);
      await chronicleClearSlot(r.slot);
      await openWorld(r.slot);
    },
  };

  return { refresh, handlers };
}

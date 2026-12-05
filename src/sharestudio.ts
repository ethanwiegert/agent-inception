/** World Chronicle and Share Studio: local IndexedDB snapshots plus postcard/timelapse export. */

interface Frame {
  id?: number;
  at: number;
  label: string;
  jpeg: string; // base64, never world secrets or links
}

const CAP = 120;

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("agent-inception-chronicle", 1);
    req.onupgradeneeded = () =>
      req.result.createObjectStore("frames", { keyPath: "id", autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function store<T>(
  mode: IDBTransactionMode,
  run: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const d = await db();
  return await new Promise((resolve, reject) => {
    const tx = d.transaction("frames", mode), req = run(tx.objectStore("frames"));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => d.close();
  });
}
export async function chronicleAdd(jpeg: string, label: string) {
  await store("readwrite", (s) => s.add({ at: Date.now(), label, jpeg } satisfies Frame));
  const all = await chronicleList();
  for (const old of all.slice(0, Math.max(0, all.length - CAP))) {
    await store("readwrite", (s) => s.delete(old.id!));
  }
}
export function chronicleList(): Promise<Frame[]> {
  return store("readonly", (s) => s.getAll() as IDBRequest<Frame[]>).then((a) =>
    a.sort((x, y) => x.at - y.at)
  );
}

export function createShareStudio(
  canvas: HTMLCanvasElement,
  capture: () => Promise<string>,
) {
  const style = document.createElement("style");
  style.textContent = `
.ai-share-open{position:fixed;right:calc(12px + env(safe-area-inset-right));bottom:calc(12px + env(safe-area-inset-bottom));z-index:8;border:1px solid rgba(255,244,218,.25);border-radius:999px;background:rgba(24,22,30,.68);color:#faf4e8;padding:8px 12px;font:600 12px ui-sans-serif,system-ui;backdrop-filter:blur(8px)}
.ai-studio{position:fixed;right:calc(12px + env(safe-area-inset-right));bottom:calc(54px + env(safe-area-inset-bottom));width:min(390px,calc(100vw - 24px));max-height:72vh;overflow:auto;z-index:9;background:rgba(24,22,30,.9);color:#f4eadb;border:1px solid rgba(255,244,218,.18);border-radius:14px;padding:12px;font:13px ui-sans-serif,system-ui;backdrop-filter:blur(12px);box-shadow:0 10px 40px #0008}
.ai-studio button{border:1px solid rgba(255,244,218,.2);border-radius:8px;background:#ffffff14;color:inherit;padding:6px 9px;margin:2px;font:inherit}
.ai-studio input{width:100%;box-sizing:border-box;margin:5px 0;padding:7px;border-radius:8px;border:1px solid #fff2;background:#0005;color:inherit}
.ai-strip{display:flex;gap:6px;overflow-x:auto;padding:5px 0}.ai-strip img{width:96px;border-radius:7px;cursor:pointer}.ai-preview{width:100%;border-radius:9px;margin:6px 0}.ai-note{color:#bcb2a5;font-size:12px}.ai-tabs{display:flex;gap:3px;margin:5px 0}.ai-tabs button.on{background:#d7b66b55;border-color:#e7ca83}.ai-crop{outline:1px dashed #f4eadb99;outline-offset:-8px;border-radius:9px}`;
  document.head.append(style);
  const open = document.createElement("button");
  open.className = "ai-share-open";
  open.textContent = "Share studio";
  const panel = document.createElement("section");
  panel.className = "ai-studio";
  panel.hidden = true;
  document.body.append(open, panel);
  open.onclick = () => {
    panel.hidden = !panel.hidden;
    if (!panel.hidden) void render();
  };

  let selected: Frame | null = null;
  let tab: "chronicle" | "postcard" | "timelapse" = "chronicle";
  let aspect: "3:2" | "16:9" | "1:1" = "3:2";
  async function render() {
    const frames = await chronicleList();
    selected ??= frames[frames.length - 1] ?? null;
    panel.textContent = "";
    const h = document.createElement("h3");
    h.textContent = "World Chronicle & Share Studio";
    const snap = document.createElement("button");
    snap.textContent = "Capture now";
    snap.onclick = async () => {
      snap.disabled = true;
      const jpeg = await capture();
      await chronicleAdd(jpeg, "Spectator capture");
      snap.disabled = false;
      await render();
    };
    const strip = document.createElement("div");
    strip.className = "ai-strip";
    for (const f of frames.slice(-24).reverse()) {
      const img = document.createElement("img");
      img.src = `data:image/jpeg;base64,${f.jpeg}`;
      img.title = `${f.label} — ${new Date(f.at).toLocaleString()}`;
      img.onclick = () => {
        selected = f;
        void render();
      };
      strip.append(img);
    }
    const tabs = document.createElement("div");
    tabs.className = "ai-tabs";
    for (
      const [id, label] of [["chronicle", "Chronicle"], ["postcard", "Postcard"], [
        "timelapse",
        "Timelapse",
      ]] as const
    ) {
      const b = document.createElement("button");
      b.textContent = label;
      b.classList.toggle("on", tab === id);
      b.onclick = () => {
        tab = id;
        void render();
      };
      tabs.append(b);
    }
    const clear = document.createElement("button");
    clear.textContent = "Clear oldest";
    clear.onclick = async () => {
      for (const old of frames.slice(0, 12)) await store("readwrite", (s) => s.delete(old.id!));
      if (selected && !frames.slice(12).includes(selected)) selected = null;
      await render();
    };
    if (tab === "chronicle") panel.append(h, tabs, snap, clear, strip);
    else panel.append(h, tabs);
    if (!selected) {
      const p = document.createElement("p");
      p.className = "ai-note";
      p.textContent =
        "No frames yet. Capture one, or let world moments capture them automatically.";
      panel.append(p);
    } else {
      const img = document.createElement("img");
      img.className = "ai-preview ai-crop";
      img.src = `data:image/jpeg;base64,${selected.jpeg}`;
      const caption = document.createElement("input");
      caption.value = "A little world, growing by itself";
      caption.maxLength = 80;
      const crop = document.createElement("select");
      for (const a of ["3:2", "16:9", "1:1"] as const) {
        const o = document.createElement("option");
        o.value = o.textContent = a;
        crop.append(o);
      }
      crop.value = aspect;
      crop.onchange = () => (aspect = crop.value as typeof aspect);
      const post = document.createElement("button");
      post.textContent = "Download postcard";
      post.onclick = async () => {
        const image = new Image();
        image.src = img.src;
        await image.decode();
        const ratios = { "3:2": 1.5, "16:9": 16 / 9, "1:1": 1 } as const;
        const ratio = ratios[aspect];
        const iw = 1140, ih = Math.round(iw / ratio);
        const c = document.createElement("canvas");
        c.width = 1200;
        c.height = ih + 130;
        const x = c.getContext("2d")!;
        x.fillStyle = "#f4eadb";
        x.fillRect(0, 0, c.width, c.height);
        // Cover-crop the Chronicle frame into the chosen aspect, matching the dashed guide.
        const sr = image.width / image.height;
        let sw = image.width, sh = image.height, sx0 = 0, sy0 = 0;
        if (sr > ratio) sw = image.height * ratio, sx0 = (image.width - sw) / 2;
        else sh = image.width / ratio, sy0 = (image.height - sh) / 2;
        x.drawImage(image, sx0, sy0, sw, sh, 30, 30, iw, ih);
        x.strokeStyle = "rgba(74,56,44,.35)";
        x.setLineDash([8, 6]);
        x.strokeRect(34, 34, iw - 8, ih - 8);
        x.setLineDash([]);
        x.fillStyle = "#4a382c";
        x.font = "italic 34px Georgia,serif";
        x.textAlign = "center";
        x.fillText(caption.value, 600, ih + 94, 1080);
        const a = document.createElement("a");
        a.download = "island-postcard.png";
        a.href = c.toDataURL("image/png");
        a.click();
      };
      const clip = document.createElement("button");
      clip.textContent = "Record 8 s timelapse";
      clip.onclick = () => {
        const stream = canvas.captureStream(20);
        const rec = new MediaRecorder(stream, { mimeType: "video/webm" });
        const chunks: Blob[] = [];
        rec.ondataavailable = (e) => chunks.push(e.data);
        rec.onstop = () => {
          const a = document.createElement("a");
          a.download = "island-timelapse.webm";
          a.href = URL.createObjectURL(new Blob(chunks, { type: "video/webm" }));
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        };
        rec.start();
        setTimeout(() => rec.stop(), 8000);
      };
      if (tab === "postcard") panel.append(img, crop, caption, post);
      else if (tab === "timelapse") panel.append(img, clip);
      else panel.append(img);
    }
    const n = document.createElement("p");
    n.className = "ai-note";
    n.textContent =
      `${frames.length}/${CAP} frames kept locally in this browser; world saves stay small.`;
    panel.append(n);
  }
  return {
    async moment(label: string) {
      if (document.hidden) return;
      try {
        await chronicleAdd(await capture(), label);
      } catch { /* chronicle capture is best-effort */ }
    },
  };
}

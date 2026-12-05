import { onLocaleChange, t } from "./i18n.ts";
import { invert, lookAt, mat4, multiply, perspective, type Vec3 } from "./math.ts";

const MIN_PITCH = 0.12, MAX_PITCH = 1.45;
const MIN_DIST = 6;
/** Higher is snappier; the camera closes 1 - e^-k of the gap to its goal each second-ish. */
const DAMP = 10;

const css = `
.ai-cam{position:fixed;right:calc(12px + env(safe-area-inset-right));
  bottom:calc(12px + env(safe-area-inset-bottom));display:flex;gap:6px;align-items:center;
  font:600 13px/1 ui-sans-serif,system-ui;user-select:none;-webkit-user-select:none;z-index:5}
.ai-cam button{width:34px;height:34px;border-radius:10px;border:1px solid rgba(255,246,228,.28);
  background:rgba(24,22,30,.5);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
  color:#faf4e8;cursor:pointer;font:inherit;padding:0;
  box-shadow:0 2px 10px rgba(0,0,0,.22);transition:background .15s,border-color .15s;
  -webkit-tap-highlight-color:transparent;touch-action:manipulation}
@media (hover:hover){.ai-cam button:hover{background:rgba(36,33,46,.78);border-color:rgba(255,244,218,.52)}}
@media (pointer:coarse){.ai-cam{gap:8px}.ai-cam button{width:42px;height:42px;font-size:16px}}
.ai-cam button.on{border-color:#b8df90;background:rgba(36,58,36,.78)}
.ai-cam .needle{display:inline-block;transition:none;color:#f09c8a}
`;

/**
 * Orbit camera for spectators. Gestures move the *goal* values and the real view eases toward
 * them, so every input feels smooth. Mouse: drag orbits, right/middle-drag grabs the ground,
 * wheel zooms toward the cursor, double-click glides to a point. Touch: one finger orbits, pinch
 * zooms, two fingers pan, double-tap glides. No keyboard control (WASD is reserved for the gag).
 */
export class Camera {
  readonly viewProj = mat4();
  readonly invViewProj = mat4();
  readonly eye: Vec3 = [0, 0, 0];
  /** Current (eased) values. Write these directly only together with `snap()`. */
  readonly target: Vec3;
  yaw = 0.7;
  pitch = 0.95;
  distance = 58;
  /** A wider spectator lens: more meadow stays visible without pulling far away from the village. */
  fovY = 0.68;
  /** Agent id to keep centered, or null for free look. Panning breaks the follow. */
  follow: number | null = null;
  /** Slow auto-orbit for a hands-off cinematic view. */
  cinematic = false;
  private goalTarget: Vec3;
  private goalYaw = this.yaw;
  private goalPitch = this.pitch;
  private goalDistance = this.distance;
  private view = mat4();
  private proj = mat4();
  private lastTime = 0;
  private hit: Vec3 = [0, 0, 0];
  private needle: HTMLElement | null = null;
  private cinematicButton: HTMLElement | null = null;
  private wasCinematic = false;

  constructor(
    readonly worldSize: [number, number],
    private groundAt: (x: number, z: number) => number,
  ) {
    this.target = [worldSize[0] / 2, 0, worldSize[1] / 2];
    this.target[1] = this.aimHeight();
    this.goalTarget = [...this.target];
  }

  private get maxDist() {
    return this.worldSize[0] > 256 ? 240 : 160;
  }

  /** Distance to glide to (e.g. when focusing on an agent). */
  set zoomTo(d: number | null) {
    if (d !== null) this.goalDistance = clamp(d, MIN_DIST, this.maxDist);
  }

  /** Jump straight to the given pose (screenshots, tests), skipping the easing. */
  snap(o: { x?: number; z?: number; distance?: number; pitch?: number; yaw?: number }) {
    if (o.x !== undefined) this.target[0] = this.goalTarget[0] = o.x;
    if (o.z !== undefined) this.target[2] = this.goalTarget[2] = o.z;
    if (o.distance !== undefined) this.distance = this.goalDistance = o.distance;
    if (o.pitch !== undefined) this.pitch = this.goalPitch = o.pitch;
    if (o.yaw !== undefined) this.yaw = this.goalYaw = o.yaw;
    this.target[1] = this.aimHeight();
  }

  /** Aim above the ground: about waist height far out, rising to a farmer's chest up close. */
  private aimHeight() {
    const close = clamp((14 - this.distance) / 10, 0, 1);
    return this.groundAt(this.target[0], this.target[2]) + 1 + close * 0.7;
  }

  /** The current pose, in the shape `snap` takes. */
  pose() {
    return {
      x: this.target[0],
      z: this.target[2],
      distance: this.distance,
      pitch: this.pitch,
      yaw: this.yaw,
    };
  }

  attach(el: HTMLElement) {
    el.style.touchAction = "none";
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    const pointers = new Map<number, { x: number; y: number; button: number }>();
    let pinch = 0;

    const centroid = () => {
      let x = 0, y = 0;
      for (const p of pointers.values()) x += p.x, y += p.y;
      return [x / pointers.size, y / pointers.size];
    };
    const spread = () => {
      const [a, b] = [...pointers.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    };

    // Touch double-tap, where browsers don't turn it into a dblclick (touch-action: none).
    let tap: { x: number; y: number; t: number } | null = null;
    let lastTap: { x: number; y: number; t: number } | null = null;

    el.addEventListener("pointerdown", (e) => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button });
      tap = e.pointerType === "touch" && pointers.size === 1
        ? { x: e.clientX, y: e.clientY, t: e.timeStamp }
        : null;
      if (pointers.size === 2) pinch = spread();
      el.setPointerCapture(e.pointerId);
    });
    const release = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (pointers.size === 2) pinch = spread();
    };
    el.addEventListener("pointerup", (e) => {
      release(e);
      const t = tap;
      tap = null;
      if (!t || Math.hypot(e.clientX - t.x, e.clientY - t.y) > 12 || e.timeStamp - t.t > 300) {
        return;
      }
      const l = lastTap;
      if (l && t.t - l.t < 350 && Math.hypot(t.x - l.x, t.y - l.y) < 40) {
        lastTap = null;
        this.glideTo(el, e.clientX, e.clientY);
      } else lastTap = t;
    });
    el.addEventListener("pointercancel", release);
    el.addEventListener("pointermove", (e) => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      if (pointers.size > 1) tap = null;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      if (pointers.size >= 2) {
        // Two fingers: pinch zooms about their midpoint, the midpoint's motion pans.
        const before = centroid();
        p.x = e.clientX, p.y = e.clientY;
        const after = centroid();
        const s = spread();
        if (pinch > 0 && s > 0) this.zoomAt(el, after[0], after[1], pinch / s);
        pinch = s;
        this.grab(el, before[0], before[1], after[0], after[1]);
        return;
      }
      p.x = e.clientX, p.y = e.clientY;
      if (p.button === 0) {
        this.goalYaw -= dx * 0.005;
        this.goalPitch = clamp(this.goalPitch + dy * 0.004, MIN_PITCH, MAX_PITCH);
      } else {
        this.grab(el, e.clientX - dx, e.clientY - dy, e.clientX, e.clientY);
      }
    });
    el.addEventListener("wheel", (e) => {
      e.preventDefault();
      // deltaMode 1 is lines (Firefox); normalise to pixels.
      const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      this.zoomAt(el, e.clientX, e.clientY, Math.exp(clamp(dy, -200, 200) * 0.0012));
    }, { passive: false });
    el.addEventListener("dblclick", (e) => this.glideTo(el, e.clientX, e.clientY));
    this.attachHud();
  }

  /** Glide over to the ground under a screen point, closing in a little. */
  private glideTo(el: HTMLElement, cx: number, cy: number) {
    if (!this.ground(el, cx, cy, this.hit)) return;
    this.follow = null;
    this.moveGoal(this.hit[0], this.hit[2]);
    this.goalDistance = clamp(Math.min(this.goalDistance, 30), MIN_DIST, this.maxDist);
  }

  private attachHud() {
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    const bar = document.createElement("div");
    bar.className = "ai-cam";
    const button = (label: string, onclick: () => void) => {
      const b = document.createElement("button");
      b.type = "button";
      b.innerHTML = label;
      b.onclick = onclick;
      bar.append(b);
      return b;
    };
    const rotLeft = button("&#8630;", () => this.goalYaw += Math.PI / 4);
    const compass = button('<span class="needle"></span>', () => {
      this.goalYaw = Math.round(this.goalYaw / (Math.PI * 2)) * Math.PI * 2;
    });
    this.needle = compass.firstElementChild as HTMLElement;
    const rotRight = button("&#8631;", () => this.goalYaw -= Math.PI / 4);
    const overviewBtn = button("&#9974;", () => this.overview());
    this.cinematicButton = button("&#9654;", () => {
      this.cinematic = !this.cinematic;
    });
    const setTip = (b: HTMLElement, text: string) => {
      b.title = text;
      b.setAttribute("aria-label", text);
    };
    const applyLocale = () => {
      setTip(rotLeft, t("camera.rotateLeft"));
      setTip(compass, t("camera.faceNorth"));
      if (this.needle) this.needle.textContent = t("camera.north");
      setTip(rotRight, t("camera.rotateRight"));
      setTip(overviewBtn, t("camera.overview"));
      if (this.cinematicButton) setTip(this.cinematicButton, t("camera.cinematic"));
    };
    applyLocale();
    onLocaleChange(applyLocale);
    document.body.append(bar);
  }

  /** Pull back to see the whole world. */
  overview() {
    this.follow = null;
    this.moveGoal(this.worldSize[0] / 2, this.worldSize[1] / 2);
    this.goalDistance = this.maxDist * 0.8;
    this.goalPitch = 0.9;
  }

  pan(dx: number, dz: number) {
    this.moveGoal(this.goalTarget[0] + dx, this.goalTarget[2] + dz);
  }

  private moveGoal(x: number, z: number) {
    this.goalTarget[0] = clamp(x, 0, this.worldSize[0]);
    this.goalTarget[2] = clamp(z, 0, this.worldSize[1]);
  }

  /** Follow an agent and close in to a comfortable watching distance. */
  focus(agentId: number) {
    this.follow = agentId;
    this.zoomTo = Math.min(this.goalDistance, 30);
  }

  /** Aim the view at a point, e.g. a followed agent; the easing happens in `update`. */
  track(x: number, z: number) {
    this.moveGoal(x, z);
  }

  /** Zoom by `factor` (>1 out) keeping the ground point under the cursor fixed. */
  private zoomAt(el: HTMLElement, cx: number, cy: number, factor: number) {
    const next = clamp(this.goalDistance * factor, MIN_DIST, this.maxDist);
    if (next === this.goalDistance) return;
    if (this.follow === null && this.ground(el, cx, cy, this.hit)) {
      // Slide the target toward the cursor point in proportion to how much we zoom.
      const k = 1 - next / this.goalDistance;
      this.moveGoal(
        this.goalTarget[0] + (this.hit[0] - this.goalTarget[0]) * k,
        this.goalTarget[2] + (this.hit[2] - this.goalTarget[2]) * k,
      );
    }
    this.goalDistance = next;
  }

  /** Drag the ground so the point under (x0,y0) ends up under (x1,y1). */
  private grab(el: HTMLElement, x0: number, y0: number, x1: number, y1: number) {
    const a: Vec3 = [0, 0, 0], b = this.hit;
    if (!this.ground(el, x0, y0, a) || !this.ground(el, x1, y1, b)) return;
    this.follow = null;
    this.pan(a[0] - b[0], a[2] - b[2]);
  }

  /** Intersect the cursor ray with the terrain (plane at target height, refined twice). */
  private ground(el: HTMLElement, cx: number, cy: number, out: Vec3): boolean {
    const r = el.getBoundingClientRect();
    const nx = ((cx - r.left) / r.width) * 2 - 1, ny = 1 - ((cy - r.top) / r.height) * 2;
    const m = this.invViewProj;
    const unproject = (z: number, o: Vec3) => {
      const w = m[3] * nx + m[7] * ny + m[11] * z + m[15];
      o[0] = (m[0] * nx + m[4] * ny + m[8] * z + m[12]) / w;
      o[1] = (m[1] * nx + m[5] * ny + m[9] * z + m[13]) / w;
      o[2] = (m[2] * nx + m[6] * ny + m[10] * z + m[14]) / w;
    };
    const near: Vec3 = [0, 0, 0], far: Vec3 = [0, 0, 0];
    unproject(0, near), unproject(1, far);
    const dy = far[1] - near[1];
    if (dy >= -1e-6) return false; // looking at or above the horizon
    let h = this.groundAt(this.target[0], this.target[2]);
    for (let i = 0; i < 3; i++) {
      const t = (h - near[1]) / dy;
      out[0] = near[0] + (far[0] - near[0]) * t;
      out[2] = near[2] + (far[2] - near[2]) * t;
      h = this.groundAt(clamp(out[0], 0, this.worldSize[0]), clamp(out[2], 0, this.worldSize[1]));
    }
    out[1] = h;
    return true;
  }

  update(aspect: number) {
    const now = performance.now();
    const dt = this.lastTime ? Math.min(0.1, (now - this.lastTime) / 1000) : 1 / 60;
    this.lastTime = now;
    if (this.cinematic) this.goalYaw += dt * 0.12;
    if (this.cinematic !== this.wasCinematic) {
      this.wasCinematic = this.cinematic;
      this.cinematicButton?.classList.toggle("on", this.cinematic);
    }

    const k = 1 - Math.exp(-DAMP * dt);
    this.yaw += (this.goalYaw - this.yaw) * k;
    this.pitch += (this.goalPitch - this.pitch) * k;
    this.distance += (this.goalDistance - this.distance) * k;
    // Following eases a little slower than free moves so agents don't feel glued to the centre.
    const kt = this.follow === null ? k : 1 - Math.exp(-5 * dt);
    this.target[0] += (this.goalTarget[0] - this.target[0]) * kt;
    this.target[2] += (this.goalTarget[2] - this.target[2]) * kt;
    this.target[1] += (this.aimHeight() - this.target[1]) * Math.min(1, 5 * dt);

    const cp = Math.cos(this.pitch);
    this.eye[0] = this.target[0] + Math.sin(this.yaw) * cp * this.distance;
    this.eye[1] = this.target[1] + Math.sin(this.pitch) * this.distance;
    this.eye[2] = this.target[2] + Math.cos(this.yaw) * cp * this.distance;
    // Low orbits behind a hill would put the eye inside it; ride over the terrain instead.
    const [sx, sz] = this.worldSize;
    const under = this.groundAt(clamp(this.eye[0], 0, sx - 1), clamp(this.eye[2], 0, sz - 1)) + 1.5;
    if (this.eye[1] < under) this.eye[1] = under;
    lookAt(this.view, this.eye, this.target, [0, 1, 0]);
    perspective(this.proj, this.fovY, aspect, 0.5, 4000);
    multiply(this.viewProj, this.proj, this.view);
    invert(this.invViewProj, this.viewProj);

    if (this.needle) {
      // Yaw 0 puts the eye at +z looking north (-z); the needle swings opposite to the view.
      this.needle.style.transform = `rotate(${this.yaw}rad)`;
    }
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

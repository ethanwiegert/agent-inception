import type { CallReply } from "./agentlink.ts";
import type { Camera } from "./camera.ts";
import { project, TAG_HEIGHT } from "./overlay.ts";
import type { Capture, Renderer, RenderTarget } from "./render/renderer.ts";
import type { AgentView } from "./simclient.ts";

export type CameraPose = Parameters<Camera["snap"]>[0];

const AGENT_SHOT_WIDTH = 1024;
const AGENT_SHOT_HEIGHT = 640;

export interface CaptureContext {
  headless: boolean;
  camera: () => Camera | null;
  renderer: () => Renderer | null;
  agents: (now: number) => AgentView[];
  draw: (now: number, target: RenderTarget, capture: boolean) => AgentView[];
  whoIs: (session: string) => Promise<number | null>;
  prepare?: () => Promise<void>;
  onCaptured?: () => void;
}

export function createCapturer(ctx: CaptureContext) {
  let turn = Promise.resolve();

  const capturePose = async (
    pose: CameraPose | null,
    width: number,
    height: number,
    type: "image/jpeg" | "image/png",
    at: number,
  ): Promise<string> => {
    if (ctx.prepare) await ctx.prepare();
    const cam = ctx.camera();
    const renderer = ctx.renderer();
    if (!cam || !renderer) throw new Error("Still loading.");
    const viewProj = new Float32Array(16);
    let tags: { name: string; x: number; y: number; z: number }[] = [];
    const shot = await renderer.capture(width, height, (target) => {
      const saved = cam.pose();
      if (pose) cam.snap(pose);
      tags = ctx.draw(at, target, true).map(({ name, x, y, z }) => ({ name, x, y, z }));
      viewProj.set(cam.viewProj);
      cam.snap(saved);
    });
    ctx.onCaptured?.();
    return await encodeShot(shot, tags, viewProj, type);
  };

  const captureView = async (
    pose: CameraPose | null,
    width: number,
    height: number,
    type: "image/jpeg" | "image/png" = "image/jpeg",
    at = performance.now(),
  ): Promise<string> => {
    const next = turn.then(() => capturePose(pose, width, height, type, at));
    turn = next.then(() => {}, () => {});
    return await next;
  };

  const agentScreenshot = async (session: string): Promise<CallReply> => {
    const id = await ctx.whoIs(session);
    if (id === null) {
      return {
        content: [{ type: "text", text: 'Call "join" with your name first.' }],
        isError: true,
      };
    }
    const cam = ctx.camera();
    if (!cam || !ctx.renderer()) {
      return { content: [{ type: "text", text: "Still loading." }], isError: true };
    }
    cam.follow = id;
    if (!ctx.headless && !document.hidden) await new Promise((r) => setTimeout(r, 900));
    const me = ctx.agents(performance.now()).find((a) => a.id === id);
    const data = await captureView(
      { x: me?.x, z: me?.z, distance: 26 },
      AGENT_SHOT_WIDTH,
      AGENT_SHOT_HEIGHT,
    );
    return {
      content: [
        { type: "image", data, mimeType: "image/jpeg" },
        { type: "text", text: "You're in the middle of the frame, under your name tag." },
      ],
      isError: false,
    };
  };

  return { captureView, agentScreenshot };
}

async function encodeShot(
  shot: Capture,
  agents: { name: string; x: number; y: number; z: number }[],
  viewProj: Float32Array,
  type: string,
): Promise<string> {
  const offscreen = new OffscreenCanvas(shot.width, shot.height);
  const ctx = offscreen.getContext("2d", { willReadFrequently: true })!;
  ctx.putImageData(new ImageData(shot.data, shot.width, shot.height), 0, 0);
  ctx.font = "600 14px ui-sans-serif, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  const projected: [number, number] = [0, 0];
  for (const a of agents) {
    if (!project(viewProj, a.x, a.y + TAG_HEIGHT, a.z, shot.width, shot.height, projected)) {
      continue;
    }
    const pillWidth = ctx.measureText(a.name).width + 14;
    ctx.fillStyle = "rgba(10,14,18,0.6)";
    ctx.beginPath();
    ctx.roundRect(projected[0] - pillWidth / 2, projected[1] - 20, pillWidth, 20, 10);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.fillText(a.name, projected[0], projected[1] - 3);
  }
  const bytes = new Uint8Array(
    await (await offscreen.convertToBlob({ type, quality: 0.85 })).arrayBuffer(),
  );
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

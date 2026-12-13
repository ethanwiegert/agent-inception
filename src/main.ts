import { type CallReply, connectLink, type Link, type LinkState } from "./agentlink.ts";
import { SoundScape } from "./audio.ts";
import { Camera } from "./camera.ts";
import { attachReverseCaptcha } from "./captcha.ts";
import { type CameraPose, createCapturer } from "./capture.ts";
import { parseAppConfig, parseWatchSecret } from "./config.ts";
import { createConnectCard } from "./connect.ts";
import { createDevPanel } from "./devpanel.ts";
import { FrameGovernor, grassForQuality } from "./governor.ts";
import { GpuSession } from "./gpu_session.ts";
import {
  agentCloudHook,
  agentPrompt,
  applyDocumentLocale,
  availableLocales,
  initLocale,
  localeState,
  localizeWorkerMessage,
  onLocaleChange,
  registerLocale,
  setLocale,
  t,
} from "./i18n.ts";
import { createLandingPage } from "./landing.ts";
import { Overlay } from "./overlay.ts";
import { createFrameStats } from "./perf.ts";
import { pref, setPref } from "./prefs.ts";
import { newSecret, relayFor } from "../relay/core.ts";
import { MeshPool } from "./mesh_pool.ts";
import { LOOKS } from "./render/look.ts";
import { bakeMaterialTiles } from "./render/materials.ts";
import {
  compileRendererPipelines,
  type Quality,
  Renderer,
  type RendererPipelines,
  type RenderTarget,
  WorldResources,
} from "./render/renderer.ts";
import { createShareStudio } from "./sharestudio.ts";
import { FIRE_STRIDE, type SlotInfo } from "./sim/protocol.ts";
import { mcpTools, TOOL_DEFS } from "./sim/tooldefs.ts";
import { SimClient } from "./simclient.ts";
import { createSupportLinks } from "./support.ts";
import { createChatBar } from "./ui/chat_bar.ts";
import { WEATHER_PRESET_CLOUDS } from "./ui/dom.ts";
import { askWatchTarget } from "./ui/watch_prompt.ts";
import { createWorldManager } from "./worlds.ts";

const QUIET_TOOLS = new Set([
  "look",
  "listen",
  "journal_read",
  "_whoami",
  "wait",
  "join",
  "catalog_find",
  "catalog_get",
  "proposals",
  "board",
  "say",
]);
const ANNOUNCED_TOOLS = new Set(["catalog_add", "catalog_fork", "propose", "vote"]);
const LEVEL_LABEL_KEY = {
  camp: "panel.levelCamp",
  hamlet: "panel.levelHamlet",
  village: "panel.levelVillage",
} as const;

const canvas = document.getElementById("view") as HTMLCanvasElement;
const config = parseAppConfig();
initLocale({ search: location.search, saved: pref("lang") });
applyDocumentLocale();
onLocaleChange(applyDocumentLocale);
if (!config.headless) createSupportLinks();

const relay = relayFor(location.origin);
const client = new SimClient(config.seed, config.startSlot, config.size);
let panelSink: {
  worlds: (slots: SlotInfo[], current: number) => void;
  notice: (text: string) => void;
} | null = null;
let landing: ReturnType<typeof createLandingPage> | null = null;

const worldManager = createWorldManager(client, {
  worlds: (slots, current) => {
    landing?.worlds(slots, current);
    panelSink?.worlds(slots, current);
  },
  notice: (text) => {
    if (landing?.open) landing.notice(text);
    else panelSink?.notice(text);
  },
});

if (!config.headless) {
  landing = createLandingPage({
    startUrl: () => `${config.shareBase ?? relay.http}/mcp`,
    onEnter: () => setPref("welcomed", "1"),
    worlds: worldManager.handlers,
  });
  if (!config.skipLanding) {
    landing.show();
    void worldManager.refresh();
  }
}

const gpuSession = GpuSession.create(canvas, {
  devHost: config.devHost,
  headless: config.headless,
  mobile: config.mobile,
});
const meshPool = new MeshPool();
bakeMaterialTiles();
const gpu = await gpuSession;
const startupMs = {
  gpu: performance.now(),
  world: 0,
  renderer: 0,
  firstFrame: 0,
  firstFrameDone: 0,
  deferred: 0,
  terrainComplete: 0,
  pipelines: 0,
  meshing: 0,
  resources: 0,
  pipelineDetails: {} as Record<string, number>,
};

const governor = new FrameGovernor(
  canvas,
  config.mobile,
  config.fixedScale,
  config.fixedQuality,
  gpu.softwareGpu,
);
let cssWidth = 0;
let cssHeight = 0;
const resize = () => {
  const size = governor.resizeCanvas(gpu.softwareGpu);
  cssWidth = size.cssWidth;
  cssHeight = size.cssHeight;
};
new ResizeObserver(resize).observe(canvas);
resize();

const LOOK = LOOKS.miniature;
let linkState: LinkState = "connecting";
let link: Link | null = null;
let ephemeral = false;
let renderer: Renderer | null = null;
let deferredStartedFor: Renderer | null = null;
let pendingMeshing: Promise<void> = Promise.resolve();
let rendererBuild = 0;
let pipelines = compilePipelines();
let camera: Camera | null = null;
let shareStudio: ReturnType<typeof createShareStudio> | null = null;
let readyMs = 0;
let lastPanel = 0;
let lastFrame = 0;
let lastChronicleDay = -1;

if (config.speed !== undefined) client.send({ type: "speed", speed: config.speed });
if (config.timeOfDay !== undefined) client.send({ type: "setTime", timeOfDay: config.timeOfDay });
if (config.weatherPreset !== null) {
  client.send({
    type: "weather",
    clouds: WEATHER_PRESET_CLOUDS[config.weatherPreset],
    preset: config.weatherPreset,
  });
}
addEventListener("visibilitychange", () => {
  if (!document.hidden) return;
  client.send({ type: "save" });
  if (renderer && deferredStartedFor !== renderer) void ensureDeferred(renderer);
});

const toggleFollow = (id: number | null) => {
  if (!camera) return;
  if (id === null || camera.follow === id) camera.follow = null;
  else camera.focus(id);
};
const overlay = new Overlay(toggleFollow);
const sound = new SoundScape();
attachReverseCaptcha(canvas);
const stats = createFrameStats();

function lowEndHardware(): boolean {
  return (navigator.hardwareConcurrency || 8) <= 4 ||
    ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4;
}

function useLightweightTier(): boolean {
  return config.mobile || gpu.softwareGpu || (lowEndHardware() && config.fixedQuality !== "high");
}

function applyQualityToRenderer() {
  if (!renderer) return;
  const target = renderer;
  target.grassDensity = grassForQuality(governor.quality, config.fixedGrass, gpu.softwareGpu);
  if (governor.quality === "low" || target.deferredReady) {
    target.quality = governor.quality;
    return;
  }
  target.quality = "low";
  void target.compileQualityPipelines([]).then(() => {
    if (renderer === target) {
      target.quality = governor.quality;
      target.grassDensity = grassForQuality(governor.quality, config.fixedGrass, gpu.softwareGpu);
    }
  }, reportPipelineError);
}

function compilePipelines(): Promise<RendererPipelines> {
  return compileRendererPipelines(gpu.device, {
    lightweight: useLightweightTier(),
    outputFormat: gpu.format,
  });
}

function createRenderer(
  world: NonNullable<SimClient["world"]>,
  compiled: RendererPipelines,
  resources: WorldResources,
): Renderer {
  const instance = new Renderer(gpu.device, world, compiled, resources);
  instance.debug = config.debugFlags;
  instance.quality = instance.deferredReady ? governor.quality : "low";
  instance.grassDensity = grassForQuality(governor.quality, config.fixedGrass, gpu.softwareGpu);
  return instance;
}

function reportPipelineError(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  gpu.gpuErrors.push(message);
  console.error(message);
}

function ensureScene(target: Renderer): Promise<void> {
  deferredStartedFor = target;
  const work = governor.quality === "low"
    ? target.compileScenePipelines()
    : target.compileDeferredPipelines([]);
  return work.then(() => {
    if (renderer === target) {
      startupMs.deferred ||= performance.now();
      applyQualityToRenderer();
    }
  }, reportPipelineError);
}

function ensureDeferred(target: Renderer): Promise<void> {
  deferredStartedFor = target;
  return target.compileDeferredPipelines(["rgba8unorm"]).then(() => {
    if (renderer === target) {
      startupMs.deferred ||= performance.now();
      applyQualityToRenderer();
    }
  }, reportPipelineError);
}

async function rebuildRenderer(world: NonNullable<SimClient["world"]>) {
  const build = ++rendererBuild;
  renderer?.destroy();
  renderer = null;
  deferredStartedFor = null;
  const meshing = meshPool.mesh(world);
  void meshing.then(() => {
    startupMs.meshing ||= performance.now();
  });
  const resources = new WorldResources(gpu.device, world, useLightweightTier());
  resources.prepare(client.props, client.tick);
  startupMs.resources ||= performance.now();
  let compiled: RendererPipelines;
  try {
    compiled = await pipelines;
    startupMs.pipelines ||= performance.now();
    Object.assign(startupMs.pipelineDetails, compiled.compileMs);
  } catch (e) {
    resources.destroy();
    reportPipelineError(e);
    return;
  }
  if (build !== rendererBuild || client.world !== world || gpu.recovering) {
    resources.destroy();
    return;
  }
  const instance = createRenderer(world, compiled, resources);
  if (build !== rendererBuild || client.world !== world || gpu.recovering) {
    instance.destroy();
    return;
  }
  renderer = instance;
  readyMs ||= performance.now();
  startupMs.renderer ||= readyMs;
  pendingMeshing = meshing.then((premeshed) => {
    if (renderer === instance) instance.setPremeshed(premeshed);
  });
  if (instance.sceneReady && (governor.quality === "low" || instance.deferredReady)) {
    deferredStartedFor = instance;
    startupMs.deferred ||= performance.now();
  } else if (config.headless) {
    void ensureDeferred(instance);
  } else if (document.hidden) {
    void ensureScene(instance);
  }
}

function resetFrameTiming() {
  governor.resetTiming();
  lastFrame = 0;
  stats.pause();
}
document.addEventListener("visibilitychange", resetFrameTiming);
onLocaleChange(() => {
  lastPanel = 0;
});

gpu.setCallbacks({
  onBeforeRecover() {
    rendererBuild++;
    renderer?.destroy();
    renderer = null;
    deferredStartedFor = null;
    governor.stepDownForRecovery();
    resize();
  },
  onRecovered() {
    resetFrameTiming();
    resize();
    pipelines = compilePipelines();
    if (client.world) void rebuildRenderer(client.world);
    overlay.log(t("feed.world"), t("gpu.recovered"));
  },
});

const agentName = (id: number) => client.profiles[id - 1]?.name ?? `#${id}`;
const agentAt = (id: number): [number, number, number] | undefined => {
  const a = client.agents(performance.now()).find((agent) => agent.id === id);
  return a && [a.x, a.y + 1, a.z];
};

const sessionAgents = new Map<string, number>();
async function whoIs(session: string): Promise<number | null> {
  const known = sessionAgents.get(session);
  if (known !== undefined) return known;
  const who = await client.call(session, "_whoami", {});
  if (who.isError) return null;
  const id = Number(who.text);
  sessionAgents.set(session, id);
  return id;
}

const firstSentence = (text: string) => text.split(/(?<=\.)\s/)[0];
const clip = (text: string, n: number) => (text.length > n ? text.slice(0, n - 1) + "…" : text);

const capturer = createCapturer({
  headless: config.headless,
  camera: () => camera,
  renderer: () => renderer,
  agents: (now) => client.agents(now),
  draw,
  whoIs,
  prepare: async () => {
    const current = renderer;
    if (!current) return;
    await Promise.all([ensureDeferred(current), pendingMeshing]);
  },
  onCaptured: () => {
    if (config.headless) startupMs.firstFrameDone ||= performance.now();
  },
});

async function handleTool(
  session: string,
  name: string,
  args: Record<string, unknown>,
): Promise<CallReply> {
  if (!TOOL_DEFS.some((tool) => tool.name === name)) {
    return { content: [{ type: "text", text: `Unknown tool "${name}".` }], isError: true };
  }
  if (name === "screenshot") return await capturer.agentScreenshot(session);
  const id = name === "join" ? null : await whoIs(session);
  const label = id === null ? String(args.name ?? t("feed.someone")) : agentName(id);
  if (!QUIET_TOOLS.has(name) && !ANNOUNCED_TOOLS.has(name)) {
    overlay.log(label, `${name} ${clip(JSON.stringify(args), 120)}`);
  }
  const reply = await client.call(session, name, args);
  if (name === "join" && !reply.isError) {
    sessionAgents.delete(session);
    void whoIs(session);
    if (connectCard.open) connectCard.close();
    if (landing?.open) landing.hide();
  }
  if (ANNOUNCED_TOOLS.has(name) && reply.isError) {
    overlay.log(label, `${name}: ${clip(reply.text, 160)}`, true);
  }
  if (!QUIET_TOOLS.has(name) && !ANNOUNCED_TOOLS.has(name) && name !== "say") {
    overlay.log(label, firstSentence(reply.text), reply.isError);
  }
  return { content: [{ type: "text", text: reply.text }], isError: reply.isError };
}

function linkSecret(slot: number, fresh = false): string {
  const key = `link.${slot}`;
  let secret = fresh ? null : pref(key);
  if (!secret) {
    secret = newSecret();
    ephemeral = !setPref(key, secret);
  }
  return secret;
}

function stripWatchFromUrl() {
  const cleanUrl = new URL(location.href);
  cleanUrl.searchParams.delete("watch");
  if (cleanUrl.hash.includes("watch=")) cleanUrl.hash = "";
  history.replaceState(null, "", cleanUrl);
}

let pendingWatchSecret = config.watchSecret;
if (pendingWatchSecret) stripWatchFromUrl();

const connectCard = createConnectCard(
  () => ({
    agentUrl: link?.agentUrl ?? "…",
    state: linkState,
    paired: link?.paired ?? config.paired,
    ephemeral,
    worldName: client.name,
  }),
  async () => {
    client.send({ type: "forgetSessions" });
    sessionAgents.clear();
    await link?.renew(linkSecret(client.slot, true));
  },
);

let linkStarted = false;
let linkReady: Promise<void> | null = null;
let inviteAnnouncePending = false;
let inviteChain: Promise<void> = Promise.resolve();

type WatchResolution =
  | { kind: "navigated" }
  | { kind: "claim"; secret: string }
  | { kind: "cancel" };

async function resolveWatchInvite(fromInvite: string): Promise<WatchResolution> {
  const { slots } = await client.slots({ op: "list" });
  const matchingSlot = slots.find((s) => pref(`link.${s.slot}`) === fromInvite);
  if (matchingSlot && matchingSlot.slot !== client.slot) {
    await client.slots({ op: "save" });
    setPref("slot", String(matchingSlot.slot));
    const url = new URL(location.href);
    url.searchParams.delete("seed");
    url.searchParams.delete("slot");
    url.searchParams.set("play", "1");
    location.href = url.href;
    return { kind: "navigated" };
  }
  const savedSecret = pref(`link.${client.slot}`);
  const currentInfo = slots[client.slot];
  const alreadySame = savedSecret === fromInvite;
  const freshSlot = !savedSecret && (!currentInfo || currentInfo.empty);
  if (alreadySame || freshSlot || config.headless) {
    ephemeral = !setPref(`link.${client.slot}`, fromInvite);
    return { kind: "claim", secret: fromInvite };
  }
  const free = slots.find((s) => s.empty && !pref(`link.${s.slot}`)) ??
    slots.find((s) => s.empty) ?? null;
  const occupied = currentInfo && !currentInfo.empty ? currentInfo : null;
  const choice = await askWatchTarget({
    worldName: client.name || occupied?.name || `World ${client.slot + 1}`,
    day: client.day || occupied?.day || 1,
    freeSlot: free ? free.slot : null,
  });
  if (choice.action === "new-slot") {
    await client.slots({ op: "save" });
    setPref(`link.${choice.slot}`, fromInvite);
    setPref("slot", String(choice.slot));
    const url = new URL(location.href);
    url.searchParams.delete("seed");
    url.searchParams.delete("slot");
    url.searchParams.set("play", "1");
    url.searchParams.set("seed", String((Math.random() * 1e6) | 0));
    location.href = url.href;
    return { kind: "navigated" };
  }
  if (choice.action === "replace") {
    ephemeral = !setPref(`link.${client.slot}`, fromInvite);
    return { kind: "claim", secret: fromInvite };
  }
  return { kind: "cancel" };
}

function startLink() {
  if (linkStarted) return linkReady;
  linkStarted = true;
  linkReady = (async () => {
    const fromInvite = pendingWatchSecret;
    pendingWatchSecret = null;
    let secret: string | null = null;
    let claimedInvite = false;
    if (fromInvite) {
      const res = await resolveWatchInvite(fromInvite);
      if (res.kind === "navigated") return;
      if (res.kind === "claim") {
        secret = res.secret;
        claimedInvite = true;
      } else if (config.paired) {
        secret = linkSecret(client.slot);
      }
    } else if (config.paired) {
      secret = linkSecret(client.slot);
    }
    inviteAnnouncePending = claimedInvite;
    link = await connectLink({
      socketBase: relay.socket,
      httpBase: config.shareBase ?? relay.http,
      socketUrl: config.bridgeUrl,
      secret,
      tools: mcpTools(),
      handle: handleTool,
      onState: (state) => {
        linkState = state;
        connectCard.update();
        if (inviteAnnouncePending && state === "connected") {
          inviteAnnouncePending = false;
          overlay.log(t("feed.world"), t("connect.stateConnected"));
        }
      },
    });
    if (!claimedInvite && !landing?.open && !pref("welcomed") && !config.headless) {
      connectCard.show();
      setPref("welcomed", "1");
    }
  })();
  return linkReady;
}

function applyHashWatchInvite(invite: string) {
  landing?.hide();
  setPref("welcomed", "1");
  connectCard.close();
  if (!linkStarted) {
    pendingWatchSecret = invite;
    return;
  }
  inviteChain = inviteChain.then(async () => {
    await linkReady;
    const res = await resolveWatchInvite(invite);
    if (res.kind !== "claim") return;
    client.send({ type: "forgetSessions" });
    sessionAgents.clear();
    inviteAnnouncePending = true;
    if (link) {
      await link.renew(res.secret);
      connectCard.update();
    }
  });
}

addEventListener("hashchange", () => {
  const invite = parseWatchSecret(location.search, location.hash);
  if (!invite) return;
  stripWatchFromUrl();
  applyHashWatchInvite(invite);
});

const panel = createDevPanel({
  quality: (q) => {
    if (governor.setUserQuality(q)) applyQualityToRenderer();
  },
  worlds: worldManager.handlers,
  connect: () => connectCard.show(),
  freeVillagers: () => {
    client.send({ type: "forgetSessions" });
    sessionAgents.clear();
    overlay.log(t("feed.world"), t("feed.freedVillagers"));
  },
  follow: toggleFollow,
  sound: (muted) => sound.setMuted(muted),
  share: () => shareStudio?.toggle(),
  home: landing
    ? () => {
      void worldManager.refresh();
      landing?.show();
    }
    : undefined,
});
panelSink = panel;

const chatBar = config.headless
  ? null
  : createChatBar((text, forName) => client.send({ type: "chat", text, for: forName }));

shareStudio = createShareStudio({
  canvas,
  capture: (w, h) => capturer.captureView(null, w, h),
  snapshot: () => {
    const v = client.village;
    const levelLabel = v
      ? v.life
        ? (v.level in LEVEL_LABEL_KEY
          ? t(LEVEL_LABEL_KEY[v.level as keyof typeof LEVEL_LABEL_KEY])
          : v.level)
        : t("panel.sandbox")
      : t("panel.sandbox");
    return {
      slot: client.slot,
      seed: client.seed,
      worldName: client.name,
      day: client.day,
      timeOfDay: client.timeOfDay,
      clouds: client.clouds,
      rain: client.weather2[0],
      levelLabel,
      villagers: client.agents(performance.now()).map((a) => ({
        name: a.name,
        head: a.floatsee.head,
        colors: a.floatsee.colors,
        expression: a.expression,
      })),
    };
  },
  onOpenChange: (isOpen) => panel.setShareOpen(isOpen),
});

client.onReady = (world, caughtUp, notice) => {
  setPref("slot", String(client.slot));
  if (config.params.has("seed") || config.params.has("slot") || config.params.has("play")) {
    const url = new URL(location.href);
    url.searchParams.delete("seed");
    url.searchParams.delete("slot");
    url.searchParams.delete("play");
    history.replaceState(null, "", url);
  }
  if (notice) {
    const text = localizeWorkerMessage(notice);
    overlay.log(t("feed.world"), text, true);
    panel.notice(text);
  }
  void worldManager.refresh();
  if (!link) void startLink();
  startupMs.world ||= performance.now();
  void rebuildRenderer(world);
  if (!camera) {
    camera = new Camera([world.sizeX, world.sizeZ], (x, z) => client.world!.heightAt(x, z));
    camera.attach(canvas);
  }
  if (caughtUp > 20 * 60) {
    overlay.log(t("feed.world"), t("feed.caughtUp", { minutes: Math.round(caughtUp / 20 / 60) }));
  }
};

client.onEvent = (event) => {
  sound.event(event, agentAt);
  const now = performance.now();
  switch (event.type) {
    case "say":
      overlay.say(event.agent, event.text, now);
      overlay.log(agentName(event.agent), t("feed.says", { text: event.text }));
      break;
    case "chat":
      overlay.log(event.to ? `You → ${event.to}` : "You", event.text, false, "you");
      break;
    case "catch":
      overlay.say(event.agent, t("feed.caughtFish", { fish: event.fish }), now);
      break;
    case "joined":
      overlay.log(agentName(event.agent), t("feed.joined"));
      break;
    case "rule":
      if (event.agent) overlay.say(event.agent, event.text, now);
      overlay.log(`✦ ${event.rule}`, event.text);
      break;
    case "moment":
      overlay.log(`★ ${event.kind.replace(/_/g, " ")}`, event.text);
      if (!config.headless) void shareStudio?.moment(event.text, event.kind);
      break;
    case "catalog":
      overlay.log(event.agent ? agentName(event.agent) : t("feed.catalog"), event.text);
      break;
    case "physics":
      overlay.log(agentName(event.agent), event.text);
      break;
    case "village":
      overlay.log(event.agent ? agentName(event.agent) : t("feed.village"), event.text);
      break;
    case "board":
      overlay.log(event.agent ? agentName(event.agent) : t("feed.board"), event.text);
      if (event.agent && event.text.startsWith("replied")) {
        overlay.say(event.agent, event.text.replace(/^replied to #\d+: /, ""), now);
      }
      break;
    case "signal":
      renderer?.particles?.spark(event.from, event.to, event.on, now / 1000);
      break;
  }
};

Object.assign(globalThis, {
  __perf: {
    summary: () => ({
      ...stats.summary(),
      ...renderer?.stats,
      readyMs,
      startupMs,
      renderScale: governor.renderScale,
      quality: governor.quality,
      softwareGpu: gpu.softwareGpu,
      mobile: config.mobile,
    }),
    gpuErrors: gpu.gpuErrors,
  },
  __game: {
    client,
    sound,
    call: handleTool,
    camera: () => camera,
    agentUrl: () => link?.agentUrl ?? null,
    setLook: (_id: string) => {},
    setQuality: (id: string) => {
      if (governor.setQuality(id as Quality)) applyQualityToRenderer();
    },
    i18n: {
      state: localeState,
      setLocale,
      registerLocale,
      availableLocales,
      t,
      agentPrompt,
      agentCloudHook,
    },
    capture: async (
      width = canvas.width,
      height = canvas.height,
      pose: CameraPose | null = null,
      at?: number,
    ) =>
      "data:image/png;base64," + await capturer.captureView(pose, width, height, "image/png", at),
    postcard: (
      opts?: Parameters<NonNullable<typeof shareStudio>["renderPostcardDataUrl"]>[0],
    ) => shareStudio!.renderPostcardDataUrl(opts),
  },
});

const firePoint: [number, number, number] = [0, 0, 0];
function nearestFire(): [number, number, number] | null {
  const fires = client.fires;
  const target = camera!.target;
  let bestDistSq = 900;
  let found = false;
  for (let i = 0; i < fires.length; i += FIRE_STRIDE) {
    const x = (fires[i] + fires[i + 1]) / 2;
    const z = (fires[i + 4] + fires[i + 5]) / 2;
    const distSq = (x - target[0]) ** 2 + (z - target[2]) ** 2;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      found = true;
      firePoint[0] = x;
      firePoint[1] = fires[i + 2];
      firePoint[2] = z;
    }
  }
  return found ? firePoint : null;
}

function updatePanel(now: number, agents: { id: number; name: string }[]) {
  if (!renderer || !camera || now - lastPanel <= 250) return;
  lastPanel = now;
  if (!config.headless && client.hasClock && client.name) {
    if (
      (client.day > 0 && lastChronicleDay === -1) ||
      (client.day !== lastChronicleDay && client.timeOfDay > 0.3)
    ) {
      lastChronicleDay = client.day;
      void shareStudio?.moment(`Day ${client.day} on ${client.name}`, "daily");
    }
  }
  const agentList = agents.map((a) => ({ id: a.id, name: a.name }));
  panel.update({
    seed: client.seed,
    link: linkState,
    worldName: client.name,
    agents: agentList,
    following: camera.follow,
    muted: sound.muted,
    quality: governor.quality,
    qualityAuto: !governor.qualityFixed,
  });
  chatBar?.updateAgents(agentList.map((a) => a.name));
}

function draw(now: number, out: RenderTarget, capture = false) {
  if (!renderer || !camera) return [];
  const agents = client.agents(now);
  const followed = agents.find((a) => a.id === camera!.follow);
  if (followed) camera.track(followed.x, followed.z);
  client.updateLight();
  if (!capture) {
    sound.update(
      now,
      camera,
      agents,
      client.timeOfDay,
      client.clouds,
      client.weather2[0],
      client.weather2[3],
      nearestFire(),
      client.day,
      client.hasClock ? `${client.slot}:${client.seed}` : "",
    );
  }
  renderer.render(
    camera,
    LOOK,
    client.timeOfDay,
    now / 1000,
    {
      seed: client.seed,
      agents,
      animals: client.animals(now),
      schools: client.schools,
      crops: client.crops,
      cropsVersion: client.cropsVersion,
      cropsTick: client.cropsTick,
      blocks: client.blocks,
      catalog: client.catalog,
      props: client.props,
      objects: client.objects,
      bodies: client.bodies(now),
      tick: client.tick,
      day: client.day,
      weather: {
        clouds: client.clouds,
        rain: client.weather2[0],
        wetness: client.weather2[1],
        windAngle: client.weather2[2],
        windSpeed: client.weather2[3],
        mist: client.weather2[4],
      },
      light: client.light,
      flow: client.flow,
      fires: client.fires,
    },
    out,
    capture,
  );
  if (renderer.terrainReady) startupMs.terrainComplete ||= performance.now();
  if (capture) {
    if (config.headless) startupMs.firstFrame ||= performance.now();
    return agents;
  }
  overlay.update(agents, camera.viewProj, cssWidth, cssHeight, now, camera.follow);
  updatePanel(now, agents);
  return agents;
}

function frame(now: number) {
  requestAnimationFrame(frame);
  if (document.hidden || !renderer || !camera) return;
  if (!gpu.context || gpu.recovering || gpu.liveFrames?.full) {
    if (config.headless) stats.tick(now);
    updatePanel(now, client.agents(now));
    return;
  }
  const adapted = governor.sample(
    now,
    lastFrame ? now - lastFrame : 0,
    renderer.stats.gpuMs ?? 0,
    gpu.softwareGpu,
    renderer.sceneReady,
  );
  if (adapted.qualityChanged) applyQualityToRenderer();
  if (adapted.scaleChanged) resize();
  const target = gpu.frameTarget();
  if (!target) return;
  lastFrame = now;
  stats.tick(now);
  draw(now, target);
  gpu.liveFrames?.track();
  if (deferredStartedFor !== renderer) scheduleDeferred(renderer);
}

function scheduleDeferred(target: Renderer) {
  deferredStartedFor = target;
  startupMs.firstFrame ||= performance.now();
  void gpu.device.queue.onSubmittedWorkDone().then(() => {
    startupMs.firstFrameDone ||= performance.now();
    if (renderer === target) void ensureScene(target);
  }, () => {});
}
requestAnimationFrame(frame);

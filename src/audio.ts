import { createSynthBuffers, type LoopId, type SoundId } from "./audio_synth.ts";
import { dayNightMix, loopCrossfadeGains } from "./music.ts";
import { Anim, type SimEvent } from "./sim/sim_types.ts";

export type { SoundId };

export interface SoundManifest {
  music?: string[];
  sounds?: Partial<Record<SoundId | LoopId, string>>;
  voices?: string[];
  dayMusic?: string;
  nightMusic?: string;
}

export interface Listener {
  eye: ArrayLike<number>;
  target: ArrayLike<number>;
}

export interface AgentSound {
  id: number;
  x: number;
  y: number;
  z: number;
  anim: number;
  stride: number;
}

interface AmbientLoop {
  gain: GainNode;
  source: AudioBufferSourceNode;
  panner?: PannerNode;
}

interface StreamDeck {
  el: HTMLAudioElement;
  source: MediaElementAudioSourceNode;
  gain: GainNode;
  starting: boolean;
}

interface MusicLayer {
  url: string | null;
  gain: GainNode;
  decks: [StreamDeck | null, StreamDeck | null];
  active: 0 | 1;
  playing: boolean;
  crossfading: boolean;
  silentSince: number;
  lastTarget: number;
}

const WORK_SOUNDS: Partial<Record<number, [SoundId, number]>> = {
  [Anim.Till]: ["dig", 0.7],
  [Anim.Plant]: ["plant", 0.8],
  [Anim.Harvest]: ["rustle", 0.6],
  [Anim.Build]: ["thunk", 0.55],
  [Anim.Eat]: ["munch", 0.5],
};
const STEP_STRIDE_BLOCKS = 0.8;
const MAX_HEARING_DISTANCE = 70;
const MAX_CONCURRENT_VOICES = 20;
const MUTE_STORAGE_KEY = "ai-sound";
const MUSIC_GAIN = 0.32;
const MUSIC_FADE_TAU_S = 1.6;
const MUSIC_STOP_SILENCE_S = 10;
const AMBIENCE_UNDER_MUSIC = 0.88;
const AMBIENT_NON_POSITIONAL_LOOPS: readonly LoopId[] = [
  "birds",
  "crickets",
  "wind",
  "rain",
  "frogs",
  "thunder",
];

export class SoundScape {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private ambience: GainNode | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private voiceClips: AudioBuffer[] = [];
  private loops = new Map<LoopId, AmbientLoop>();
  private playing = 0;
  private agents = new Map<number, { anim: number; stride: number; next: number }>();
  private ear: [number, number, number] = [0, 0, 0];
  private at: [number, number, number] = [0, 0, 0];
  private dayTrack: MusicLayer | null = null;
  private nightTrack: MusicLayer | null = null;
  private lastTimeOfDay = 0.35;
  muted: boolean;

  constructor() {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(MUTE_STORAGE_KEY);
    } catch {
      stored = null;
    }
    this.muted = stored === "off";
    const unlock = () => {
      if (!this.ctx) this.start();
      else {
        if (this.ctx.state === "suspended") this.applyMute();
        if (!this.muted && !document.hidden) this.updateMusic(this.lastTimeOfDay);
      }
    };
    addEventListener("pointerdown", unlock);
    addEventListener("keydown", unlock);
    addEventListener("visibilitychange", () => this.applyMute());
  }

  get started(): boolean {
    return this.ctx !== null;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    try {
      localStorage.setItem(MUTE_STORAGE_KEY, muted ? "off" : "on");
    } catch {
      void 0;
    }
    if (!muted && !this.ctx) this.start();
    this.applyMute();
  }

  private applyMute() {
    const ctx = this.ctx;
    if (!ctx) return;
    if (this.muted || document.hidden) {
      this.pauseMusicDecks();
      void ctx.suspend();
    } else {
      void ctx.resume();
      this.updateMusic(this.lastTimeOfDay);
    }
  }

  private pauseMusicDecks() {
    for (const layer of [this.dayTrack, this.nightTrack]) {
      if (!layer) continue;
      for (const deck of layer.decks) {
        if (deck && !deck.el.paused) deck.el.pause();
      }
    }
  }

  private start() {
    if (this.ctx || typeof AudioContext === "undefined") return;
    const ctx = this.ctx = new AudioContext();
    const compressor = new DynamicsCompressorNode(ctx, { threshold: -14, ratio: 4 });
    compressor.connect(ctx.destination);
    this.master = new GainNode(ctx, { gain: 0.8 });
    this.master.connect(compressor);
    this.ambience = new GainNode(ctx, { gain: 1 });
    this.ambience.connect(this.master);
    this.dayTrack = this.createMusicLayer();
    this.nightTrack = this.createMusicLayer();
    this.buffers = createSynthBuffers(ctx);
    for (const id of AMBIENT_NON_POSITIONAL_LOOPS) this.startLoop(id, false);
    this.startLoop("crackle", true);
    this.applyMute();
    void this.loadManifestRecordings();
  }

  private createMusicLayer(): MusicLayer {
    const gain = new GainNode(this.ctx!, { gain: 0 });
    gain.connect(this.master!);
    return {
      url: null,
      gain,
      decks: [null, null],
      active: 0,
      playing: false,
      crossfading: false,
      silentSince: -1,
      lastTarget: 0,
    };
  }

  private startLoop(id: LoopId, positional: boolean) {
    const ctx = this.ctx!;
    const gain = new GainNode(ctx, { gain: 0 });
    let panner: PannerNode | undefined;
    const bus = this.ambience!;
    if (positional) {
      panner = this.createPanner(0, -100, 0);
      gain.connect(panner).connect(bus);
    } else {
      gain.connect(bus);
    }
    const source = new AudioBufferSourceNode(ctx, { buffer: this.buffers.get(id)!, loop: true });
    source.connect(gain);
    source.start();
    this.loops.set(id, { gain, source, panner });
  }

  private replaceLoopBuffer(id: LoopId, buffer: AudioBuffer) {
    const ctx = this.ctx;
    const loop = this.loops.get(id);
    if (!ctx || !loop) return;
    try {
      loop.source.stop();
      loop.source.disconnect();
    } catch {
      void 0;
    }
    const next = new AudioBufferSourceNode(ctx, { buffer, loop: true });
    next.connect(loop.gain);
    next.start();
    loop.source = next;
  }

  private createPanner(x: number, y: number, z: number) {
    return new PannerNode(this.ctx!, {
      panningModel: "equalpower",
      distanceModel: "inverse",
      refDistance: 5,
      maxDistance: 150,
      rolloffFactor: 1.4,
      positionX: x,
      positionY: y,
      positionZ: z,
    });
  }

  private async loadManifestRecordings() {
    const ctx = this.ctx!;
    let manifest: SoundManifest;
    try {
      const res = await fetch("audio/manifest.json");
      if (!res.ok) return;
      manifest = await res.json();
    } catch {
      return;
    }
    const decode = async (file: string) =>
      await ctx.decodeAudioData(await (await fetch(`audio/${file}`)).arrayBuffer());
    for (const [id, file] of Object.entries(manifest.sounds ?? {})) {
      if (!file) continue;
      try {
        const decoded = await decode(file);
        this.buffers.set(id, decoded);
        if (this.loops.has(id as LoopId)) this.replaceLoopBuffer(id as LoopId, decoded);
      } catch {
        continue;
      }
    }
    for (const file of manifest.voices ?? []) {
      try {
        this.voiceClips.push(await decode(file));
      } catch {
        continue;
      }
    }
    const music: AudioBuffer[] = [];
    for (const file of manifest.music ?? []) {
      try {
        music.push(await decode(file));
      } catch {
        continue;
      }
    }
    if (music.length) this.playMusicTrack(music, 0);

    // Stream day/night soundtracks via HTMLAudioElement rather than decoding full PCM buffers
    // into RAM (~116 MiB saved on low-end/mobile devices). Decks attach their URL lazily when first
    // played and crossfade seamlessly across loop boundaries.
    if (manifest.dayMusic && this.dayTrack) this.dayTrack.url = `audio/${manifest.dayMusic}`;
    if (manifest.nightMusic && this.nightTrack) {
      this.nightTrack.url = `audio/${manifest.nightMusic}`;
    }
    if (!this.muted && !document.hidden) this.updateMusic(this.lastTimeOfDay);
  }

  private playMusicTrack(tracks: AudioBuffer[], index: number) {
    const ctx = this.ctx!;
    const source = new AudioBufferSourceNode(ctx, { buffer: tracks[index % tracks.length] });
    source.connect(new GainNode(ctx, { gain: 0.35 })).connect(this.master!);
    source.onended = () => this.playMusicTrack(tracks, index + 1);
    source.start();
  }

  play(id: SoundId, at?: [number, number, number], volume = 1, buffer?: AudioBuffer) {
    const ctx = this.ctx;
    if (!ctx || this.muted || document.hidden || this.playing >= MAX_CONCURRENT_VOICES) return;
    if (at && Math.hypot(at[0] - this.ear[0], at[2] - this.ear[2]) > MAX_HEARING_DISTANCE) return;
    const source = new AudioBufferSourceNode(ctx, {
      buffer: buffer ?? this.buffers.get(id)!,
      playbackRate: 0.92 + Math.random() * 0.16,
    });
    const gain = new GainNode(ctx, { gain: volume });
    source.connect(gain);
    if (at) gain.connect(this.createPanner(at[0], at[1], at[2])).connect(this.master!);
    else gain.connect(this.master!);
    this.playing++;
    source.onended = () => this.playing--;
    source.start();
  }

  event(e: SimEvent, where: (agent: number) => [number, number, number] | undefined) {
    if (!this.ctx) return;
    const at = "agent" in e && e.agent ? where(e.agent) : undefined;
    switch (e.type) {
      case "say": {
        const clips = this.voiceClips;
        const clip = clips.length ? clips[e.agent % clips.length] : undefined;
        return this.play("voice", at, 0.6, clip);
      }
      case "catch":
        return this.play("splash", at);
      case "joined":
        return this.play("chime", undefined, 0.4);
      case "village":
        if (/grown into|finished an errand/.test(e.text)) this.play("chime", undefined, 0.6);
        return;
      case "board":
      case "chat":
        return this.play("pin", e.agent ? at : undefined, 0.7);
      case "physics":
        return this.play("knock", at);
      case "signal":
        return this.play("click", e.from, 0.6);
    }
  }

  update(
    now: number,
    listener: Listener,
    agents: AgentSound[],
    timeOfDay: number,
    clouds: number,
    rain: number,
    windSpeed: number,
    nearestFire: [number, number, number] | null,
    _day?: number,
    _world?: string,
  ) {
    this.lastTimeOfDay = timeOfDay;
    const ctx = this.ctx;
    if (!ctx || this.muted || document.hidden) return;
    this.updateMusic(timeOfDay);

    const audioListener = ctx.listener;
    const eye = listener.eye;
    const target = listener.target;
    this.ear[0] = eye[0];
    this.ear[1] = eye[1];
    this.ear[2] = eye[2];
    const fx = target[0] - eye[0];
    const fy = target[1] - eye[1];
    const fz = target[2] - eye[2];
    const fl = Math.hypot(fx, fy, fz) || 1;
    if (audioListener.positionX) {
      audioListener.positionX.value = eye[0];
      audioListener.positionY.value = eye[1];
      audioListener.positionZ.value = eye[2];
      audioListener.forwardX.value = fx / fl;
      audioListener.forwardY.value = fy / fl;
      audioListener.forwardZ.value = fz / fl;
      audioListener.upX.value = 0;
      audioListener.upY.value = 1;
      audioListener.upZ.value = 0;
    }

    const secs = now / 1000;
    for (const a of agents) {
      let state = this.agents.get(a.id);
      if (!state) this.agents.set(a.id, state = { anim: a.anim, stride: a.stride, next: secs });
      const at = this.at;
      at[0] = a.x;
      at[1] = a.y;
      at[2] = a.z;
      if (
        a.anim === Anim.Walk &&
        Math.floor(a.stride / STEP_STRIDE_BLOCKS) !== Math.floor(state.stride / STEP_STRIDE_BLOCKS)
      ) {
        this.play("step", at, 0.5);
      }
      const work = WORK_SOUNDS[a.anim];
      if (work && (state.anim !== a.anim || secs >= state.next)) {
        this.play(work[0], at, 0.7);
        state.next = secs + work[1] * (0.85 + Math.random() * 0.3);
      }
      const enteredWater = (a.anim === Anim.Fish && state.anim !== Anim.Fish) ||
        ((a.anim === Anim.Wade || a.anim === Anim.Swim) &&
          state.anim !== Anim.Wade && state.anim !== Anim.Swim);
      if (enteredWater) this.play("splash", at, 0.5);
      state.anim = a.anim;
      state.stride = a.stride;
    }

    const daylight = Math.max(
      0,
      Math.min(1, (Math.sin((timeOfDay - 0.25) * Math.PI * 2) + 0.15) * 2),
    );
    const height = Math.max(0, Math.min(1, (eye[1] - 20) / 80));
    this.fadeLoop("birds", daylight * (1 - clouds * 0.6) * (1 - height) * 0.35);
    this.fadeLoop("crickets", (1 - daylight) * (1 - height) * 0.22);
    this.fadeLoop("wind", 0.05 + clouds * 0.18 + height * 0.2 + windSpeed * 0.08);
    this.fadeLoop("rain", rain * (1 - height * 0.35) * 0.42);
    const evening = Math.max(0, Math.min(1, (timeOfDay - 0.68) * 5)) *
      Math.max(0, Math.min(1, (0.98 - timeOfDay) * 5));
    this.fadeLoop("frogs", evening * (0.45 + rain * 0.55) * (1 - height) * 0.2);
    this.fadeLoop("thunder", Math.max(0, rain - 0.72) * 2.2 * (1 - height * 0.25) * 0.55);
    const crackle = this.loops.get("crackle")!;
    if (nearestFire) {
      crackle.panner!.positionX.value = nearestFire[0];
      crackle.panner!.positionY.value = nearestFire[1];
      crackle.panner!.positionZ.value = nearestFire[2];
    }
    this.fadeLoop("crackle", nearestFire ? 0.8 : 0);
  }

  private fadeLoop(id: LoopId, gain: number) {
    this.loops.get(id)!.gain.gain.setTargetAtTime(gain, this.ctx!.currentTime, 0.8);
  }

  private updateMusic(timeOfDay: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const mix = dayNightMix(timeOfDay);
    const now = ctx.currentTime;
    const dayActive = this.steerMusicLayer(this.dayTrack, mix.day * MUSIC_GAIN, now);
    const nightActive = this.steerMusicLayer(this.nightTrack, mix.night * MUSIC_GAIN, now);
    if (this.ambience) {
      this.ambience.gain.setTargetAtTime(
        dayActive || nightActive ? AMBIENCE_UNDER_MUSIC : 1,
        now,
        1.5,
      );
    }
  }

  private ensureDeck(layer: MusicLayer, index: 0 | 1): StreamDeck | null {
    const existing = layer.decks[index];
    if (existing) return existing;
    const ctx = this.ctx;
    if (!ctx || !layer.url || typeof Audio === "undefined") return null;
    const el = new Audio();
    el.preload = "auto";
    el.loop = false;
    el.src = layer.url;
    const tickMusic = () => {
      if (!this.muted && !document.hidden) this.updateMusic(this.lastTimeOfDay);
    };
    el.addEventListener("timeupdate", tickMusic);
    el.addEventListener("ended", tickMusic);
    const source = ctx.createMediaElementSource(el);
    const gain = new GainNode(ctx, { gain: 0 });
    source.connect(gain).connect(layer.gain);
    const deck: StreamDeck = { el, source, gain, starting: false };
    layer.decks[index] = deck;
    return deck;
  }

  private playDeck(deck: StreamDeck, onFail?: () => void) {
    if (!deck.el.paused || deck.starting) return;
    deck.starting = true;
    const p = deck.el.play();
    if (!p || typeof p.then !== "function") {
      deck.starting = false;
      return;
    }
    p.then(
      () => {
        deck.starting = false;
      },
      () => {
        deck.starting = false;
        onFail?.();
      },
    );
  }

  private steerMusicLayer(layer: MusicLayer | null, targetGain: number, now: number): boolean {
    const ctx = this.ctx;
    if (!ctx || !layer || !layer.url) return false;
    if (targetGain > 0.002) {
      layer.silentSince = -1;
      const activeIdx = layer.active;
      const standbyIdx = (1 - activeIdx) as 0 | 1;
      const active = this.ensureDeck(layer, activeIdx);
      if (!active) return false;

      if (!layer.playing) {
        active.el.loop = false;
        active.gain.gain.cancelScheduledValues(now);
        active.gain.gain.setValueAtTime(1, now);
        const other = layer.decks[standbyIdx];
        if (other) {
          other.el.pause();
          other.el.currentTime = 0;
          other.gain.gain.cancelScheduledValues(now);
          other.gain.gain.setValueAtTime(0, now);
        }
        layer.gain.gain.cancelScheduledValues(now);
        layer.gain.gain.setValueAtTime(0, now);
        this.playDeck(active);
        layer.playing = true;
        layer.crossfading = false;
        layer.lastTarget = -1;
      } else {
        if (active.el.paused && !active.el.ended) this.playDeck(active);
        const xf = loopCrossfadeGains(active.el.currentTime, active.el.duration);
        if (xf.active && !layer.crossfading && !active.el.loop) {
          const standby = this.ensureDeck(layer, standbyIdx);
          if (standby) {
            standby.el.loop = false;
            try {
              standby.el.currentTime = 0;
            } catch {
              void 0;
            }
            standby.gain.gain.cancelScheduledValues(now);
            standby.gain.gain.setValueAtTime(0, now);
            layer.crossfading = true;
            this.playDeck(standby, () => {
              // Autoplay fallback if the browser blocks starting a second media element.
              layer.crossfading = false;
              active.el.loop = true;
              active.gain.gain.setTargetAtTime(1, ctx.currentTime, 0.08);
            });
          } else {
            active.el.loop = true;
          }
        }
        if (layer.crossfading) {
          const standby = layer.decks[standbyIdx];
          if (standby) {
            if (standby.el.paused) this.playDeck(standby);
            if (xf.done || active.el.ended) {
              active.el.pause();
              try {
                active.el.currentTime = 0;
              } catch {
                void 0;
              }
              active.gain.gain.cancelScheduledValues(now);
              active.gain.gain.setValueAtTime(0, now);
              standby.gain.gain.cancelScheduledValues(now);
              standby.gain.gain.setValueAtTime(1, now);
              layer.active = standbyIdx;
              layer.crossfading = false;
            } else {
              active.gain.gain.setTargetAtTime(xf.out, now, 0.08);
              standby.gain.gain.setTargetAtTime(xf.inc, now, 0.08);
            }
          } else {
            layer.crossfading = false;
          }
        } else if (active.el.ended) {
          // Safety net if a frame stall skipped past the crossfade window.
          try {
            active.el.currentTime = 0;
          } catch {
            void 0;
          }
          active.gain.gain.cancelScheduledValues(now);
          active.gain.gain.setValueAtTime(1, now);
          this.playDeck(active);
        }
      }

      if (Math.abs(targetGain - layer.lastTarget) > 0.0005) {
        layer.gain.gain.setTargetAtTime(targetGain, now, MUSIC_FADE_TAU_S);
        layer.lastTarget = targetGain;
      }
      return true;
    }

    if (!layer.playing) return false;
    if (layer.lastTarget !== 0) {
      layer.gain.gain.setTargetAtTime(0, now, MUSIC_FADE_TAU_S);
      layer.lastTarget = 0;
    }
    if (layer.silentSince < 0) layer.silentSince = now;
    if (now - layer.silentSince >= MUSIC_STOP_SILENCE_S) {
      for (const deck of layer.decks) {
        if (!deck) continue;
        deck.el.pause();
        try {
          deck.el.currentTime = 0;
        } catch {
          void 0;
        }
        deck.gain.gain.cancelScheduledValues(now);
        deck.gain.gain.setValueAtTime(0, now);
      }
      layer.playing = false;
      layer.crossfading = false;
      layer.silentSince = -1;
      layer.lastTarget = 0;
      layer.gain.gain.cancelScheduledValues(now);
      layer.gain.gain.setValueAtTime(0, now);
      return false;
    }
    return true;
  }
}

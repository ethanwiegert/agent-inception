export type SoundId =
  | "step"
  | "dig"
  | "plant"
  | "rustle"
  | "thunk"
  | "splash"
  | "munch"
  | "chime"
  | "pin"
  | "voice"
  | "knock"
  | "click";

export type LoopId = "birds" | "crickets" | "wind" | "rain" | "frogs" | "thunder" | "crackle";

function seededNoise(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) / 4294967296) * 2 - 1;
  };
}

function renderBuffer(
  ctx: BaseAudioContext,
  seconds: number,
  sample: (t: number, i: number) => number,
): AudioBuffer {
  const rate = ctx.sampleRate;
  const count = Math.floor(seconds * rate);
  const buffer = ctx.createBuffer(1, count, rate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < count; i++) data[i] = sample(i / rate, i);
  return buffer;
}

function lowPassNoise(seed: number, brightness: number) {
  const random = seededNoise(seed);
  let value = 0;
  return () => (value += (random() - value) * brightness);
}

const envelope = (t: number, attack: number, decay: number) =>
  t < attack ? t / attack : Math.exp(-(t - attack) / decay);

const sineTone = (t: number, hz: number) => Math.sin(t * hz * Math.PI * 2);

const SYNTH_BUILDERS: Record<SoundId | LoopId, (ctx: BaseAudioContext) => AudioBuffer> = {
  step: (ctx) => {
    const n = lowPassNoise(1, 0.15);
    return renderBuffer(ctx, 0.12, (t) => n() * envelope(t, 0.004, 0.03) * 1.4);
  },
  dig: (ctx) => {
    const n = lowPassNoise(2, 0.35);
    return renderBuffer(
      ctx,
      0.25,
      (t) => n() * envelope(t, 0.01, 0.07) * (1 + 0.5 * sineTone(t, 23)),
    );
  },
  plant: (ctx) => {
    const n = lowPassNoise(3, 0.5);
    return renderBuffer(ctx, 0.3, (t) => n() * envelope(t, 0.05, 0.08) * 0.6);
  },
  rustle: (ctx) => {
    const n = lowPassNoise(4, 0.7);
    return renderBuffer(
      ctx,
      0.35,
      (t) => n() * envelope(t, 0.03, 0.1) * (0.6 + 0.4 * sineTone(t, 31)) * 0.6,
    );
  },
  thunk: (ctx) => {
    const n = lowPassNoise(5, 0.6);
    return renderBuffer(
      ctx,
      0.3,
      (t) =>
        (sineTone(t, 150 - t * 200) * 0.9 + n() * 0.5 * envelope(t, 0.001, 0.01)) *
        envelope(t, 0.002, 0.06),
    );
  },
  splash: (ctx) => {
    const n = lowPassNoise(6, 0.6);
    return renderBuffer(
      ctx,
      0.6,
      (t) => n() * envelope(t, 0.01, 0.15) * (0.7 + 0.3 * sineTone(t, 9)),
    );
  },
  munch: (ctx) => {
    const n = lowPassNoise(7, 0.8);
    return renderBuffer(
      ctx,
      0.18,
      (t) => n() * envelope(t, 0.003, 0.025) * (t % 0.06 < 0.03 ? 1 : 0.3),
    );
  },
  chime: (ctx) =>
    renderBuffer(ctx, 1.4, (t) =>
      [523.25, 659.25, 783.99].reduce(
        (sum, hz, i) =>
          sum + (t > i * 0.12 ? sineTone(t, hz) * envelope(t - i * 0.12, 0.005, 0.4) * 0.3 : 0),
        0,
      )),
  pin: (ctx) => {
    const n = lowPassNoise(8, 0.9);
    return renderBuffer(
      ctx,
      0.25,
      (t) =>
        n() * envelope(t, 0.001, 0.015) * 0.5 +
        sineTone(t, 1320) * envelope(t, 0.002, 0.06) * 0.25,
    );
  },
  voice: (ctx) =>
    renderBuffer(ctx, 0.4, (t) => {
      const hz = t < 0.18 ? 220 : 262;
      return (sineTone(t, hz) * 0.6 + sineTone(t, hz * 2) * 0.2) *
        envelope(t % 0.2, 0.02, 0.07) * 0.5;
    }),
  knock: (ctx) => {
    const n = lowPassNoise(9, 0.25);
    return renderBuffer(ctx, 0.4, (t) => (sineTone(t, 70) + n() * 0.6) * envelope(t, 0.002, 0.09));
  },
  click: (ctx) =>
    renderBuffer(ctx, 0.05, (t) => sineTone(t, 2200) * envelope(t, 0.0005, 0.006) * 0.5),
  birds: (ctx) => {
    const r = seededNoise(10);
    const chirps = Array.from({ length: 14 }, () => ({
      at: (r() + 1) * 2.9,
      hz: 2600 + r() * 1400,
      sweep: r() * 1800,
      len: 0.05 + (r() + 1) * 0.05,
    }));
    return renderBuffer(ctx, 6, (t) => {
      let sum = 0;
      for (const c of chirps) {
        const u = t - c.at;
        if (u > 0 && u < c.len) {
          sum += Math.sin((c.hz + c.sweep * u / c.len) * u * Math.PI * 2) *
            Math.sin(u / c.len * Math.PI);
        }
      }
      return sum * 0.25;
    });
  },
  crickets: (ctx) =>
    renderBuffer(ctx, 4, (t) => {
      const pulse = (t * 3.1) % 1 < 0.35 ? Math.max(0, sineTone(t, 45)) : 0;
      return sineTone(t, 4400) * pulse * 0.12;
    }),
  wind: (ctx) => {
    const n = lowPassNoise(11, 0.02);
    return renderBuffer(ctx, 8, (t) => n() * 3 * (0.6 + 0.4 * Math.sin(t * Math.PI / 4)));
  },
  rain: (ctx) => {
    const hiss = seededNoise(14);
    const patter = lowPassNoise(15, 0.65);
    return renderBuffer(
      ctx,
      4,
      (t) => hiss() * 0.16 + patter() * 0.18 * (0.75 + 0.25 * Math.sin(t * 19.0)),
    );
  },
  frogs: (ctx) => {
    const r = seededNoise(16);
    const croaks = Array.from({ length: 9 }, () => ({
      at: (r() + 1) * 2.8,
      hz: 150 + r() * 90,
      len: 0.12 + r() * 0.1,
    }));
    return renderBuffer(ctx, 6, (t) => {
      let sum = 0;
      for (const c of croaks) {
        const u = t - c.at;
        if (u > 0 && u < c.len) {
          const wobble = 1 + Math.sin(u * 95) * 0.08;
          sum += sineTone(u, c.hz * wobble) * Math.sin(u / c.len * Math.PI) * 0.55;
        }
      }
      return sum;
    });
  },
  thunder: (ctx) => {
    const roll = lowPassNoise(17, 0.06);
    return renderBuffer(ctx, 12, (t) => {
      const first = Math.max(0, 1 - Math.abs(t - 2.2) / 1.7);
      const second = Math.max(0, 1 - Math.abs(t - 8.4) / 2.1);
      const env = first * first + second * second * 0.75;
      return roll() * env * 4.5 + sineTone(t, 42) * env * 0.35;
    });
  },
  crackle: (ctx) => {
    const r = seededNoise(12);
    const hiss = lowPassNoise(13, 0.3);
    let pop = 0;
    return renderBuffer(ctx, 3, () => {
      if (r() > 0.9993) pop = 1;
      pop *= 0.992;
      return hiss() * 0.15 + r() * pop * 0.6;
    });
  },
};

export function createSynthBuffers(ctx: BaseAudioContext): Map<string, AudioBuffer> {
  const buffers = new Map<string, AudioBuffer>();
  for (const [id, build] of Object.entries(SYNTH_BUILDERS)) buffers.set(id, build(ctx));
  return buffers;
}

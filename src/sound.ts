// Bildirim melodileri: nusa.exe FUN_140015523'un birebir karsiligi (22050 Hz, kisa arpejler).
// Her nota: sin(x) + 0.25 sin(2x) + 0.08 sin(3x), 8 ms giris rampasi, exp(-5.5 t/sure), 0.4 duzey.

export type Note = readonly [start: number, freq: number, dur: number];

export const RATE = 22050;

export const TUNES = {
  water: [[0, 880, 0.35], [0.16, 1318.51, 0.65]],
  task: [[0, 587.33, 0.5], [0.2, 739.99, 0.5], [0.4, 880, 0.8]],
  focusDone: [[0, 659.25, 0.4], [0.17, 987.77, 0.55]],
  breakDone: [[0, 783.99, 0.55], [0.3, 659.25, 0.7]],
  longDone: [[0, 523.25, 0.55], [0.24, 659.25, 0.55], [0.48, 783.99, 0.8]],
} as const satisfies Record<string, readonly Note[]>;

export type Tune = keyof typeof TUNES;

export function synth(notes: readonly Note[]): Float32Array {
  const end = notes.reduce((m, [s, , d]) => Math.max(m, s + d), 0);
  const out = new Float32Array(Math.floor((0.1 + end + 0.05) * RATE));
  for (const [start, f, dur] of notes) {
    const i0 = Math.floor((start + 0.1) * RATE);
    const n = Math.floor(dur * RATE);
    for (let i = 0; i < n && i0 + i < out.length; i++) {
      const t = i / RATE;
      const x = 2 * Math.PI * f * t;
      const wave = Math.sin(x) + 0.25 * Math.sin(2 * x) + 0.08 * Math.sin(3 * x);
      out[i0 + i] += Math.min(t / 0.008, 1) * Math.exp((-5.5 * t) / dur) * wave * 0.4;
    }
  }
  return out;
}

let ctx: AudioContext | null = null;
const cache = new Map<Tune, AudioBuffer>();

export function play(tune: Tune): void {
  try {
    ctx ??= new AudioContext({ sampleRate: RATE });
    let buf = cache.get(tune);
    if (!buf) {
      const pcm = synth(TUNES[tune]);
      buf = ctx.createBuffer(1, pcm.length, RATE);
      buf.getChannelData(0).set(pcm);
      cache.set(tune, buf);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    if (ctx.state === "suspended") void ctx.resume();
    src.start();
  } catch (e) {
    console.warn("ses calinamadi", e);
  }
}

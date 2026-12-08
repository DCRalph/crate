/**
 * What the visualisers hear in the audio itself, beside what the grid says:
 * drum hits as they happen and how loud and bright the sound is now. These
 * follow the music when it strays from the grid (a breakdown with no kick, a
 * fill, a snare roll), and read the same on a quiet master as a loud one.
 */

/** How far to move toward a target this frame, for a change that takes about `seconds`. */
export const ease = (dt: number, seconds: number) => 1 - Math.exp(-dt / Math.max(1e-3, seconds));

const clamp = (value: number) => Math.min(1, Math.max(0, value));

/**
 * Reads a value against its own recent range, 0 to 1: the range widens at
 * once and narrows over about `seconds`. A range under `least` is read as
 * that wide, so a steady value stays steady instead of swinging on noise.
 */
export function ranger(seconds: number, least: number) {
  let low = Infinity;
  let high = -Infinity;
  return (value: number, dt: number) => {
    const k = ease(dt, seconds);
    high = value > high ? value : high + (value - high) * k;
    low = value < low ? value : low + (value - low) * k;
    return clamp((value - low) / Math.max(least, high - low));
  };
}

/** A two-pole filter (the Audio EQ Cookbook's), run a sample at a time. */
function biquad(kind: "lowpass" | "highpass", hz: number, rate: number) {
  const w = (2 * Math.PI * hz) / rate;
  const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const cos = Math.cos(w);
  const a0 = 1 + alpha;
  const edge = kind === "lowpass" ? (1 - cos) / 2 : (1 + cos) / 2;
  const [b0, b1, b2] = [edge / a0, ((kind === "lowpass" ? 2 : -2) * edge) / a0, edge / a0];
  const [a1, a2] = [(-2 * cos) / a0, (1 - alpha) / a0];
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  // Runs for every sample, so plain assignments rather than array shuffles.
  return (x: number) => {
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    return y;
  };
}

/**
 * Where each drum lives: the filters that pull it out, and how far (in
 * decibels) it must swell above its own last tenth of a second to read 0 and
 * to read 1. A kick swells the low end 6 to 10 dB for a moment; a bassline
 * coming back up after it, 2 to 4.
 */
const drumKit = {
  kick: { filters: [["highpass", 50], ["lowpass", 160], ["lowpass", 160]], floor: 3, full: 8, decay: 0.12 },
  snare: { filters: [["highpass", 900], ["lowpass", 4500]], floor: 3, full: 11, decay: 0.1 },
  hat: { filters: [["highpass", 7000], ["highpass", 7000]], floor: 3, full: 11, decay: 0.06 },
} as const;
type Drum = keyof typeof drumKit;

/** 64 samples, under 2 ms: fine enough that a hit lands on time. */
const block = 64;

/**
 * Hears one drum in the raw sound: filters it out and follows its level two
 * ways, over a few milliseconds and over a tenth of a second. How far the
 * first stands above the second is the hit: 0 to 1, jumping as it lands and
 * falling away over `decay` seconds.
 */
function drum({ filters, floor, full, decay }: (typeof drumKit)[Drum], rate: number) {
  const chain = filters.map(([kind, hz]) => biquad(kind, hz, rate));
  const step = block / rate;
  const [quick, slow, fall] = [1 - Math.exp(-step / 0.006), 1 - Math.exp(-step / 0.1), Math.exp(-step / decay)];
  let [energy, filled] = [0, 0];
  let [now, before] = [-100, -100];
  let envelope = 0;
  return (samples: Float32Array) => {
    for (let i = 0; i < samples.length; i++) {
      let y = samples[i]!;
      for (const filter of chain) y = filter(y);
      energy += y * y;
      if (++filled < block) continue;
      const level = 10 * Math.log10(energy / block + 1e-10);
      [energy, filled] = [0, 0];
      now += (level - now) * quick;
      before += (level - before) * slow;
      const swell = level < -70 ? 0 : clamp((now - before - floor) / (full - floor));
      envelope = Math.max(envelope * fall, swell);
    }
    return envelope;
  };
}

/** Hears kicks, snares and hats in a stream of raw samples at `rate`: feed it each frame's new samples. */
export function drums(rate: number) {
  const kick = drum(drumKit.kick, rate);
  const snare = drum(drumKit.snare, rate);
  const hat = drum(drumKit.hat, rate);
  return (samples: Float32Array) => ({ kick: kick(samples), snare: snare(samples), hat: hat(samples) });
}

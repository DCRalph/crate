import type { Swing } from "~/lib/swing";

/** What is listened to, in Hz, each on its own so that a quiet hat counts beside a loud snare. The bass is left out: it takes too long to rise to say when it was hit. */
const bands = [
  [200, 1500],
  [1500, 5000],
  [6000, null],
] as const;
/** How finely time is looked at, in seconds, to the nearest sample. */
const step = 0.002;
/** A hit is a rise in level over this many steps. */
const rise = 3;
/** Fewer beats than this are too few to tell a habit from chance. */
const fewest = 64;
/** How far from the grid's beat the main hit is looked for, as a share of the beat. */
const reach = 0.1;
/** Softer than this against the main hit isn't a hit. */
const softest = 0.06;
/** Hits closer than this, in seconds, are one. */
const closest = 0.03;
const nothing: Swing = { offset: null, hits: [] };

/** Runs a second-order Butterworth filter over samples: what is above `hz`, or below it. */
function filtered(samples: Float32Array, kind: "above" | "below", hz: number, sampleRate: number) {
  const turn = (2 * Math.PI * hz) / sampleRate;
  const [cos, alpha] = [Math.cos(turn), Math.sin(turn) * Math.SQRT1_2];
  const edge = (kind === "below" ? 1 - cos : 1 + cos) / 2 / (1 + alpha);
  const middle = kind === "below" ? 2 * edge : -2 * edge;
  const [a1, a2] = [(-2 * cos) / (1 + alpha), (1 - alpha) / (1 + alpha)];
  const out = new Float32Array(samples.length);
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i]!;
    const y = edge * (x + x2) + middle * x1 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    out[i] = y;
  }
  return out;
}

/** How loud a band is in every `size` samples, as power. */
function levels(samples: Float32Array, sampleRate: number, size: number, [from, to]: (typeof bands)[number]) {
  const above = filtered(samples, "above", from, sampleRate);
  const band = to === null ? above : filtered(above, "below", to, sampleRate);
  return Float64Array.from({ length: Math.floor(band.length / size) }, (_, i) => {
    let power = 0;
    for (let at = i * size; at < (i + 1) * size; at++) power += band[at]! ** 2;
    return power / size;
  });
}

/** How much the level rises at each step, in dB. Anything 40 dB under the loud parts is silence, so noise doesn't rise. */
function rises(power: Float64Array) {
  const loud = Float64Array.from(power).sort()[Math.floor(power.length * 0.99)] ?? 0;
  const floor = loud * 1e-4 + 1e-12;
  const level = power.map((value) => 10 * Math.log10(value + floor));
  const smooth = level.map((value, i) => ((level[i - 1] ?? value) + value + (level[i + 1] ?? value)) / 3);
  return smooth.map((value, i) => Math.max(0, value - (smooth[i - rise] ?? value)));
}

/**
 * A track's swing profile, from mono samples and its beats in seconds. Every
 * beat is laid over every other, so what is played in most of them stands up
 * and the rest averages out: the hit on the beat, and those between. With too
 * few beats, or nothing hit on them, the profile is empty.
 */
export function swingOf(samples: Float32Array, sampleRate: number, beats: readonly number[]): Swing {
  if (beats.length < fewest) return nothing;
  const lengths = beats.slice(1).map((time, i) => time - beats[i]!).sort((a, b) => a - b);
  const beat = lengths[lengths.length >> 1]!;
  const bins = Math.round(beat / step);
  const size = Math.round(sampleRate * step);
  const [sums, counts] = [new Float64Array(bins), new Float64Array(bins)];
  for (const band of bands) {
    let at = 0;
    rises(levels(samples, sampleRate, size, band)).forEach((value, i) => {
      const time = ((i + 0.5) * size) / sampleRate;
      while (at < beats.length && beats[at + 1]! <= time) at++;
      const [from, to] = [beats[at], beats[at + 1]];
      if (from === undefined || to === undefined || time < from) return;
      const bin = Math.floor(((time - from) / (to - from)) * bins);
      sums[bin]! += value;
      counts[bin]! += 1;
    });
  }
  const average = sums.map((sum, bin) => sum / Math.max(1, counts[bin]!));
  /** A beat's end is the next one's start. */
  const wrap = (bin: number) => ((bin % bins) + bins) % bins;
  const heard = average.map((value, bin) => (average[wrap(bin - 1)]! + 2 * value + average[wrap(bin + 1)]!) / 4);
  const quiet = Float64Array.from(heard).sort()[bins >> 1]!;
  const height = (bin: number) => Math.max(0, heard[wrap(bin)]! - quiet);

  /** A top's place between bins, as a share of the beat: the middle of what stands above half of it. */
  const placeOf = (top: number) => {
    let [weight, sum] = [0, 0];
    for (let bin = top - 4; bin <= top + 4; bin++) {
      const above = Math.max(0, height(bin) - height(top) / 2);
      weight += above;
      sum += above * (bin + 0.5);
    }
    return sum / weight / bins;
  };

  const apart = Math.round(closest / step);
  const isTop = (bin: number) => Array.from({ length: apart }, (_, i) => i + 1).every((by) => height(bin) > height(bin - by) && height(bin) >= height(bin + by));
  const near = Math.round(reach * bins);
  const main = Array.from({ length: 2 * near + 1 }, (_, i) => i - near).reduce((best, bin) => (height(bin) > height(best) ? bin : best));
  // The side of a hit further off isn't one on the beat.
  if (!isTop(main)) return nothing;
  const offset = placeOf(main);
  const hits = Array.from({ length: bins - 2 * apart }, (_, i) => main + apart + i)
    .filter((bin) => height(bin) >= softest * height(main) && isTop(bin))
    .map((bin) => ({ at: round(placeOf(bin) - offset, 4), weight: round(height(bin) / height(main), 2) }));
  return { offset: round(offset * beat, 4), hits };
}

const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

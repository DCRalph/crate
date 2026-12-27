import { lift } from "~/lib/bands";

/**
 * Slices a waveform is stored in. The deck draws a bar every pixel and a
 * half, so this is enough for one about 1,500 pixels wide; a narrower one
 * makes each bar as loud as the loudest slice under it.
 */
export const waveformSlices = 1000;

/** The sample rate the audio is read at. Loudness doesn't need more, and less to decode is quicker. */
export const waveformSampleRate = 4000;

/** Samples measured together: 20 ms. */
const windowSamples = waveformSampleRate / 50;

/** Gives `take` every sample of 16-bit mono audio that arrives in chunks. A chunk can end halfway through a sample; the odd byte waits for the next. */
export function eachSample(take: (sample: number) => void) {
  let carry: number | null = null;
  return (chunk: Uint8Array) => {
    let at = 0;
    if (carry !== null && chunk.length) {
      take(((chunk[0]! << 8) | carry) << 16 >> 16);
      carry = null;
      at = 1;
    }
    for (; at + 1 < chunk.length; at += 2) take(((chunk[at + 1]! << 8) | chunk[at]!) << 16 >> 16);
    if (at < chunk.length) carry = chunk[at]!;
  };
}

/** Measures how loud 16-bit mono audio is, window by window, as it arrives in chunks. */
export function loudnessMeter() {
  const windows: number[] = [];
  let sum = 0;
  let counted = 0;
  return {
    windows,
    add: eachSample((sample) => {
      sum += sample * sample;
      if (++counted < windowSamples) return;
      windows.push(Math.sqrt(sum / counted));
      sum = 0;
      counted = 0;
    }),
  };
}

/** Buckets in a track's small waveform, the one drawn on its row. */
export const thumbBuckets = 64;

/**
 * Fits `values` into `buckets`, each the largest value under it; fewer values
 * than buckets are stretched. Shrinks a track's windows to its waveform, and
 * its waveform to the small one on its row.
 */
export function downsample(values: ArrayLike<number>, buckets: number) {
  return Array.from({ length: buckets }, (_, bucket) => {
    const from = Math.floor((bucket * values.length) / buckets);
    const to = Math.max(from + 1, Math.floor(((bucket + 1) * values.length) / buckets));
    let largest = 0;
    for (let i = from; i < to && i < values.length; i++) largest = Math.max(largest, values[i]!);
    return largest;
  });
}

/**
 * Fits a track's windows into `slices` bytes, each the loudest window under
 * it, scaled so the loudest part of the track is 255. A gentle curve lifts
 * the quiet parts, which would otherwise read as nothing at all.
 */
export function toPeaks(windows: readonly number[], slices = waveformSlices) {
  // Not Math.max(...windows): a long mix has more windows than a call takes arguments.
  const loudest = windows.reduce((max, window) => Math.max(max, window), 1);
  return Uint8Array.from(downsample(windows, slices), (peak) => Math.round(255 * (peak / loudest) ** 0.7));
}

/** The sample rate the bands are measured at: high enough for hats, and with a whole number of samples to 20 ms. */
const bandSampleRate = 22_050;

/** Has ffmpeg split a file into three channels: its bass, its mids and its highs, about where a mixer's EQ knobs turn them. */
export const bandFilter = [
  "-filter_complex",
  `[0:a:0]aresample=${bandSampleRate},aformat=channel_layouts=mono,asplit=3[a][b][c];` +
    "[a]lowpass=f=160,lowpass=f=160[low];[b]highpass=f=220,lowpass=f=2200[mid];[c]highpass=f=3500,highpass=f=3500[high];" +
    "[low][mid][high]amerge=inputs=3[bands]",
  "-map",
  "[bands]",
];

/** Measures how loud each of `bandFilter`'s three channels is, 50 times a second. */
export function bandMeter() {
  const windows: [number[], number[], number[]] = [[], [], []];
  const sums = [0, 0, 0];
  const windowed = bandSampleRate / 50;
  let band = 0;
  let counted = 0;
  return {
    windows,
    add: eachSample((sample) => {
      sums[band]! += sample * sample;
      band = (band + 1) % 3;
      if (band || ++counted < windowed) return;
      windows.forEach((into, i) => into.push(Math.sqrt(sums[i]! / windowed)));
      sums.fill(0);
      counted = 0;
    }),
  };
}

/** The most slices a band is sent in: 50 a second for twenty minutes. A set hours long is drawn coarser instead of taking megabytes. */
const bandSlices = 20 * 60 * 50;
/** Mids and highs hold less than the bass does, and are lifted a little to be seen beside it. */
const bandWeights = [1, 1.15, 1.25] as const;

/** One band after the other, as `readBands` takes them. They share a scale, whose top is a little under the loudest so that one stray thump doesn't shrink the rest. */
export function toBands(windows: ReturnType<typeof bandMeter>["windows"]) {
  const slices = Math.min(windows[0].length, bandSlices);
  const top = Math.max(1, ...windows.map((band) => Float64Array.from(band).sort()[Math.floor(band.length * 0.997)] ?? 0));
  return Uint8Array.from(windows.flatMap((band, i) => downsample(band, slices).map((level) => Math.round(255 * Math.min(1, (level / top) * bandWeights[i]!) ** lift))));
}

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

/**
 * Reads how loud a track is as a whole, in LUFS, from what ffmpeg's `ebur128`
 * filter prints while it listens: each figure is of everything so far, so the
 * last one is of all of it. Null for silence, and for too little to measure.
 */
export function lufsReader() {
  const decoder = new TextDecoder();
  let said = "";
  return {
    add: (chunk: Uint8Array) => void (said = (said + decoder.decode(chunk, { stream: true })).slice(-400)),
    get lufs() {
      const last = [...said.matchAll(/lavfi\.r128\.I=(-?\d+(?:\.\d+)?)/g)].at(-1);
      // The filter's floor: it has heard nothing louder than that.
      return last && Number(last[1]) > -70 ? Number(last[1]) : null;
    },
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

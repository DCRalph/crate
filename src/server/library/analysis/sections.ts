import { sectionTypes, type Section, type SectionType } from "~/lib/structure";
import type { MelFrames } from "./mel";

/**
 * The per-beat section model's inputs and outputs, ported from music-model
 * (`sections/features.py` `beat_features` and `sections/scoring.py` `decode`)
 * by way of Prolink Lights' `model/beats.ts`, which pins both against the
 * Python. The model reads one vector per beat of the track's grid and says,
 * for each beat, whether a section starts there, which kind it is, how much
 * energy it has and whether it is a stop.
 */

/** Numbers per beat besides the mel slices: tempo, level and spread around the beat. */
const extraFeatures = 3;
/** Divides the level and spread so they sit near the slices' range. */
const levelScale = 4;
/** Beats either side whose gaps set the tempo around a beat. */
const tempoReach = 8;

export type BeatFeatureConfig = {
  /** Mel slices per beat. */
  stepsPerBeat: number;
  /** Beats around each beat its level and spread are measured over. */
  window: number;
};

export const beatFeatureCount = (cfg: BeatFeatureConfig, mels: number) => cfg.stepsPerBeat * mels + extraFeatures;

/** For each beat, the median gap between the beats within `tempoReach` of it, edges repeated. */
function localTempo(beats: number[]) {
  const n = beats.length;
  const gaps = Float64Array.from({ length: n }, (_, i) => (i < n - 1 ? beats[i + 1]! - beats[i]! : n > 1 ? beats[n - 1]! - beats[n - 2]! : 0.5));
  const window = new Float64Array(2 * tempoReach + 1);
  return Float64Array.from({ length: n }, (_, i) => {
    for (let k = 0; k < window.length; k++) window[k] = gaps[Math.min(n - 1, Math.max(0, i + k - tempoReach))]!;
    return window.sort()[tempoReach]!;
  });
}

/**
 * `[beats, stepsPerBeat * mels + 3]`, row-major: each beat's mel in
 * `stepsPerBeat` slices, standardised by the level and spread of the `window`
 * beats around it, then the tempo around the beat (BPM / 200) and that level and spread.
 */
export function beatFeatures({ data, frames, mels }: MelFrames, beats: number[], fps: number, cfg: BeatFeatureConfig) {
  const n = beats.length;
  const steps = cfg.stepsPerBeat;
  const width = steps * mels;
  // Running sums per band, so a slice's mean is two lookups.
  const sums = new Float64Array((frames + 1) * mels);
  for (let f = 0; f < frames; f++) for (let m = 0; m < mels; m++) sums[(f + 1) * mels + m] = sums[f * mels + m]! + data[f * mels + m]!;
  const pooled = new Float64Array(n * width);
  for (let b = 0; b < n; b++) {
    const edge = beats[b]! * fps;
    // The last beat is as long as the one before it.
    const end = (b + 1 < n ? beats[b + 1]! : n > 1 ? 2 * beats[n - 1]! - beats[n - 2]! : beats[b]! + 0.5) * fps;
    const span = end - edge;
    for (let s = 0; s < steps; s++) {
      const low = Math.min(Math.max(Math.floor(edge + span * (s / steps)), 0), frames - 1);
      const high = Math.min(Math.max(Math.floor(edge + span * ((s + 1) / steps)), low + 1), frames);
      const row = b * width + s * mels;
      for (let m = 0; m < mels; m++) pooled[row + m] = (sums[high * mels + m]! - sums[low * mels + m]!) / (high - low);
    }
  }
  // Each beat's mean and mean square, then their running sums for the window around each beat.
  const first = new Float64Array(n + 1);
  const second = new Float64Array(n + 1);
  for (let b = 0; b < n; b++) {
    let sum = 0;
    let squares = 0;
    for (let k = 0; k < width; k++) {
      const value = pooled[b * width + k]!;
      sum += value;
      squares += value * value;
    }
    first[b + 1] = first[b]! + sum / width;
    second[b + 1] = second[b]! + squares / width;
  }
  const half = Math.floor(cfg.window / 2);
  const tempo = localTempo(beats);
  const out = new Float32Array(n * (width + extraFeatures));
  for (let b = 0; b < n; b++) {
    const low = Math.max(b - half, 0);
    const high = Math.min(b + half + 1, n);
    const level = (first[high]! - first[low]!) / (high - low);
    const spread = Math.sqrt(Math.max((second[high]! - second[low]!) / (high - low) - level * level, 1e-12));
    const row = b * (width + extraFeatures);
    for (let k = 0; k < width; k++) out[row + k] = (pooled[b * width + k]! - level) / (spread + 1e-6);
    out[row + width] = 60 / tempo[b]! / 200;
    out[row + width + 1] = level / levelScale;
    out[row + width + 2] = spread / levelScale;
  }
  return out;
}

export type SectionDecodeConfig = {
  /** Columns of the section-start logit, the first label, the energy and the stop logit. */
  outputs: { start: number; labels: number; energy: number; stop: number };
  /** The labels that name a stop or fill. */
  stopLabels: readonly SectionType[];
  startThreshold: number;
  stopThreshold: number;
};

/** A stop reaches over the beats beside it at least this sure (music-model's `STOP_REACH`). */
const stopReach = 0.3;

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/**
 * `[beats, outputs]` logits, row-major, to sections. A stop is a section of
 * its own with a stop label, and the section it cuts into starts again after
 * it. A start called inside a stop moves to the stop's end. A section's kind
 * and energy are read over its whole span.
 */
export function decodeSections(logits: Float32Array, outputs: number, cfg: SectionDecodeConfig): Section[] {
  const n = Math.floor(logits.length / outputs);
  const at = (beat: number, column: number) => logits[beat * outputs + column]!;
  const starts = new Set<number>();
  for (let b = 0; b < n; b++) if (sigmoid(at(b, cfg.outputs.start)) >= cfg.startThreshold) starts.add(b);

  // Runs of beats at least `reach` sure of a stop, with one at least `stopThreshold` sure.
  const reach = Math.min(stopReach, cfg.stopThreshold);
  const stops = new Set<number>();
  for (let b = 0; b < n; ) {
    if (sigmoid(at(b, cfg.outputs.stop)) < reach) {
      b++;
      continue;
    }
    let end = b;
    let sure = 0;
    for (; end < n && sigmoid(at(end, cfg.outputs.stop)) >= reach; end++) sure = Math.max(sure, sigmoid(at(end, cfg.outputs.stop)));
    if (sure >= cfg.stopThreshold) {
      for (let k = b; k < end; k++) starts.delete(k);
      starts.add(b);
      stops.add(b);
      if (end < n) starts.add(end);
    }
    b = end;
  }

  const ordered = [...starts].sort((a, b) => a - b);
  const stopColumns = cfg.stopLabels.map((label) => sectionTypes.indexOf(label));
  return ordered.map((beat, k) => {
    const end = ordered[k + 1] ?? n;
    const means = sectionTypes.map((_, l) => {
      let sum = 0;
      for (let b = beat; b < end; b++) sum += at(b, cfg.outputs.labels + l);
      return sum / (end - beat);
    });
    let energy = 0;
    for (let b = beat; b < end; b++) energy += sigmoid(at(b, cfg.outputs.energy));
    const top = Math.max(...means);
    const soft = means.map((value) => Math.exp(value - top));
    const stop = stops.has(beat);
    const among = stop ? stopColumns : sectionTypes.map((_, l) => l);
    const best = among.reduce((a, b) => (soft[b]! > soft[a]! ? b : a), among[0]!);
    const confidence = soft[best]! / among.reduce((sum, column) => sum + soft[column]!, 0);
    return { beat, type: sectionTypes[best]!, confidence, energy: energy / (end - beat), stop };
  });
}

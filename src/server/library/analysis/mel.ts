import { Fft, periodicHann } from "./fft";

/**
 * The log-mel spectrogram the beat grid model reads: a centred STFT with
 * reflect padding and a periodic Hann window, the power spectrum, a Slaney
 * mel filterbank and log10 with a floor. Ported from the model's own front
 * end (music-model `sections/mel.py`, by way of Prolink Lights' `mel.ts`);
 * its constants come from the model's manifest, so they always match it.
 */
export type MelConfig = { sampleRate: number; nFft: number; hopLength: number; nMels: number; fMin: number; fMax: number; logFloor: number };

const linearStep = 200 / 3;
const logStart = 1000;
const logStartMel = logStart / linearStep;
const logStep = Math.log(6.4) / 27;

const hzToMel = (hz: number) => (hz >= logStart ? logStartMel + Math.log(hz / logStart) / logStep : hz / linearStep);
const melToHz = (mel: number) => (mel >= logStartMel ? logStart * Math.exp(logStep * (mel - logStartMel)) : linearStep * mel);

/** One triangular filter, kept only where it isn't zero. */
type Filter = { start: number; weights: Float64Array };

/** librosa.filters.mel(htk=False, norm="slaney"), bin by bin. */
function slaneyFilters(cfg: MelConfig): Filter[] {
  const bins = cfg.nFft / 2 + 1;
  const binHz = (bin: number) => (bin * (cfg.sampleRate / 2)) / (bins - 1);
  const low = hzToMel(cfg.fMin);
  const high = hzToMel(cfg.fMax);
  const edges = Array.from({ length: cfg.nMels + 2 }, (_, i) => melToHz(low + ((high - low) * i) / (cfg.nMels + 1)));
  return Array.from({ length: cfg.nMels }, (_, m) => {
    const [left, centre, right] = [edges[m]!, edges[m + 1]!, edges[m + 2]!];
    const area = 2 / (right - left);
    const dense = Float64Array.from({ length: bins }, (_, bin) => {
      const hz = binHz(bin);
      return Math.max(0, Math.min((hz - left) / (centre - left), (right - hz) / (right - centre))) * area;
    });
    const start = dense.findIndex((weight) => weight > 0);
    const end = dense.findLastIndex((weight) => weight > 0);
    return start < 0 ? { start: 0, weights: new Float64Array(0) } : { start, weights: dense.slice(start, end + 1) };
  });
}

/** `[frames, nMels]`, time-major. */
export type MelFrames = { data: Float32Array; frames: number; mels: number };

/** Mono samples at the config's rate to their log-mel frames, `sampleRate / hopLength` a second. */
export function melSpectrogram(samples: Float32Array, cfg: MelConfig): MelFrames {
  const { nFft, hopLength, nMels, logFloor } = cfg;
  const window = periodicHann(nFft);
  const filters = slaneyFilters(cfg);
  const fft = new Fft(nFft);
  const n = samples.length;
  const pad = nFft / 2;
  const padded = n + 2 * pad;
  const frames = 1 + Math.floor((Math.max(padded, nFft) - nFft) / hopLength);
  // numpy's "reflect" padding, read through an index rather than copied.
  const at = (i: number) => {
    if (i >= padded) return 0;
    const j = i - pad;
    if (n < 2) return samples[0] ?? 0;
    if (j < 0) return samples[-j] ?? 0;
    if (j >= n) return samples[2 * n - 2 - j] ?? 0;
    return samples[j]!;
  };

  const data = new Float32Array(frames * nMels);
  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);
  const power = new Float64Array(nFft / 2 + 1);
  for (let frame = 0; frame < frames; frame++) {
    const start = frame * hopLength;
    for (let k = 0; k < nFft; k++) {
      re[k] = at(start + k) * window[k]!;
      im[k] = 0;
    }
    fft.transform(re, im);
    for (let bin = 0; bin <= nFft / 2; bin++) power[bin] = re[bin]! * re[bin]! + im[bin]! * im[bin]!;
    for (let m = 0; m < nMels; m++) {
      const { start: first, weights } = filters[m]!;
      let sum = 0;
      for (let k = 0; k < weights.length; k++) sum += power[first + k]! * weights[k]!;
      data[frame * nMels + m] = Math.log10(Math.max(sum, logFloor));
    }
  }
  return { data, frames, mels: nMels };
}

/**
 * What the grid network reads, `[frames, 2 * mels]`: the log-mel standardised
 * over the whole stretch, then how much each band rose since the frame before
 * (music-model `sections/gridfeatures.py`).
 */
export function gridFeatures({ data, frames, mels }: MelFrames) {
  let mean = 0;
  for (const value of data) mean += value;
  mean /= data.length || 1;
  let variance = 0;
  for (const value of data) variance += (value - mean) ** 2;
  const spread = Math.sqrt(variance / (data.length || 1)) + 1e-6;

  const width = 2 * mels;
  const out = new Float32Array(frames * width);
  for (let frame = 0; frame < frames; frame++) {
    for (let m = 0; m < mels; m++) {
      const scaled = (data[frame * mels + m]! - mean) / spread;
      const before = frame ? (data[(frame - 1) * mels + m]! - mean) / spread : scaled;
      out[frame * width + m] = scaled;
      out[frame * width + mels + m] = Math.max(scaled - before, 0);
    }
  }
  return out;
}

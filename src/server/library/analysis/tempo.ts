/**
 * From the beat grid model's beat likelihood to a track's tempo. Ported from
 * the steady-grid path of music-model's `sections/griddecode.py` (`own_grid`):
 * the likelihood's peaks, the one period and phase that put the most of them
 * on a steady grid (the slowest of those nearly as good, since its multiples
 * fit too), a least-squares line through the peaks on it, and halving above
 * `fastBpm`. The settings come from the model's manifest (`grid.json`).
 */
export type TempoConfig = {
  minBpm: number;
  maxBpm: number;
  peak: number;
  strong: number;
  merge: number;
  reach: number;
  reachFloor: number;
  windowBeats: number;
  windowPeaks: number;
  windowShare: number;
  steadyShare: number;
  badWindows: number;
  slowestWithin: number;
  minPeaks: number;
  fastBpm: number;
};

/** A track's tempo, how many of the network's sure beats sit on it (0 to 1), and whether the beat holds one tempo throughout. */
export type Tempo = { bpm: number; confidence: number; steady: boolean };

/** Local peaks of a likelihood curve: their times in seconds, placed between frames, and their heights. Two within `merge` are one. */
export function peaksOf(curve: Float64Array, fps: number, cfg: Pick<TempoConfig, "peak" | "merge">) {
  const times: number[] = [];
  const heights: number[] = [];
  for (let i = 1; i < curve.length - 1; i++) {
    const [left, mid, right] = [curve[i - 1]!, curve[i]!, curve[i + 1]!];
    if (mid < cfg.peak || mid < left || mid <= right) continue;
    const bend = left - 2 * mid + right;
    const time = (i + (bend < 0 ? (0.5 * (left - right)) / bend : 0)) / fps;
    const last = times.length - 1;
    if (last >= 0 && time - times[last]! < cfg.merge) {
      if (mid > heights[last]!) [times[last], heights[last]] = [time, mid];
    } else {
      times.push(time);
      heights.push(mid);
    }
  }
  return { times, heights };
}

/** For a period in seconds: how far the peaks agree on one phase (0 to 1), and that phase. */
function periodicity(times: number[], heights: number[], total: number, period: number) {
  let re = 0;
  let im = 0;
  for (let i = 0; i < times.length; i++) {
    const angle = (2 * Math.PI * times[i]!) / period;
    re += Math.cos(angle) * heights[i]!;
    im += Math.sin(angle) * heights[i]!;
  }
  return { strength: Math.hypot(re, im) / total, phase: (Math.atan2(im, re) / (2 * Math.PI)) * period };
}

const reachOf = (period: number, cfg: TempoConfig) => Math.max(cfg.reach * period, cfg.reachFloor);

/** The one period and phase, in seconds, that put the most peaks on a steady grid. */
function steadyGrid(times: number[], heights: number[], cfg: TempoConfig) {
  const total = heights.reduce((sum, height) => sum + height, 0);
  const coarse: number[] = [];
  for (let log = Math.log(60 / cfg.maxBpm); log < Math.log(60 / cfg.minBpm); log += 2e-4) coarse.push(Math.exp(log));
  const strengths = coarse.map((period) => periodicity(times, heights, total, period).strength);
  const strongest = Math.max(...strengths);
  // Of the local tops nearly as strong as the best, the slowest.
  let pick = strengths.indexOf(strongest);
  for (let i = 1; i < strengths.length - 1; i++) {
    const s = strengths[i]!;
    if (s >= strengths[i - 1]! && s > strengths[i + 1]! && s >= cfg.slowestWithin * strongest) pick = Math.max(pick, i);
  }
  let best = { period: coarse[pick]!, strength: -1, phase: 0 };
  for (let log = -3e-3; log < 3e-3; log += 1e-5) {
    const period = coarse[pick]! * Math.exp(log);
    const { strength, phase } = periodicity(times, heights, total, period);
    if (strength > best.strength) best = { period, strength, phase };
  }
  let { period, phase } = best;
  // A line through the peaks the grid already explains: least squares beats the search's step.
  for (let round = 0; round < 4; round++) {
    const kept = times.flatMap((time, i) => {
      const beat = Math.round((time - phase) / period);
      return Math.abs(time - (phase + beat * period)) <= reachOf(period, cfg) ? [{ beat, time, weight: heights[i]! ** 2 }] : [];
    });
    const beats = kept.map((point) => point.beat);
    if (kept.length < 8 || Math.min(...beats) === Math.max(...beats)) break;
    const sum = (value: (point: (typeof kept)[number]) => number) => kept.reduce((acc, point) => acc + point.weight * value(point), 0);
    const w = sum(() => 1);
    const x = sum((p) => p.beat);
    const y = sum((p) => p.time);
    const xx = sum((p) => p.beat * p.beat);
    const xy = sum((p) => p.beat * p.time);
    period = (w * xy - x * y) / (w * xx - x * x);
    phase = (y - period * x) / w;
  }
  return { period, phase: ((phase % period) + period) % period };
}

/** How well a steady grid explains the sure peaks: the share on a beat, and the share of judged stretches that fail. */
function fitOf(times: number[], heights: number[], period: number, phase: number, cfg: TempoConfig) {
  const windows = new Map<number, { count: number; hits: number }>();
  let sure = 0;
  let on = 0;
  for (let i = 0; i < times.length; i++) {
    if (heights[i]! < cfg.strong) continue;
    const beat = Math.round((times[i]! - phase) / period);
    const hit = Math.abs(times[i]! - (phase + beat * period)) <= reachOf(period, cfg);
    sure++;
    if (hit) on++;
    const window = windows.get(Math.floor(beat / cfg.windowBeats)) ?? { count: 0, hits: 0 };
    window.count++;
    if (hit) window.hits++;
    windows.set(Math.floor(beat / cfg.windowBeats), window);
  }
  const judged = [...windows.values()].filter((window) => window.count >= cfg.windowPeaks);
  const bad = judged.length ? judged.filter((window) => window.hits / window.count < cfg.windowShare).length / judged.length : 0;
  return { share: sure ? on / sure : 0, bad };
}

/**
 * The tempo in a beat likelihood curve (`fps` frames a second), or null when
 * there are too few sure beats to tell: music without a beat.
 */
export function tempoOf(beat: Float64Array, fps: number, cfg: TempoConfig): Tempo | null {
  const { times, heights } = peaksOf(beat, fps, cfg);
  if (heights.filter((height) => height >= cfg.strong).length < cfg.minPeaks) return null;
  const { period, phase } = steadyGrid(times, heights, cfg);
  const fit = fitOf(times, heights, period, phase, cfg);
  const bpm = 60 / period;
  return {
    // Faster than this is a slower song counted at double speed.
    bpm: bpm > cfg.fastBpm ? bpm / 2 : bpm,
    confidence: fit.share,
    steady: fit.share >= cfg.steadyShare && fit.bad <= cfg.badWindows,
  };
}

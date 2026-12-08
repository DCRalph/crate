/**
 * From the beat grid model's per-frame likelihoods to a track's beat grid.
 * Ported from music-model's `sections/griddecode.py` (`own_grid`, the path
 * without a hint): the beat likelihood's peaks, the one period and phase that
 * put the most of them on a steady grid, and when the music doesn't hold one
 * tempo, beats followed one by one through the likelihood instead. Bar lines
 * are the likeliest count of four through the bar-line likelihood. The
 * settings come from the model's manifest (`grid.json`).
 */
export type GridConfig = {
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
  tightness: number;
  minPeaks: number;
  sameBeats: number;
  fastBpm: number;
  tempoWindow: number;
  tempoReach: number;
  barSwitch: number;
};

/**
 * A track's beats in seconds, the indices of those that start a bar, its
 * tempo, whether it holds one tempo, and the share of the network's sure
 * beats that sit on it (0 to 1).
 */
export type Grid = { beats: number[]; bars: number[]; bpm: number; steady: boolean; confidence: number };

const beatsPerBar = 4;

/** numpy's `arange(start, stop, step)`, counted rather than summed so it has numpy's length. */
const range = (start: number, stop: number, step: number) => Array.from({ length: Math.max(0, Math.ceil((stop - start) / step)) }, (_, i) => start + i * step);

function median(values: ArrayLike<number>) {
  const sorted = Array.from(values).sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** Local peaks of a likelihood curve: their times in seconds, placed between frames, and their heights. Two within `merge` are one, the higher. */
export function peaksOf(curve: Float64Array, fps: number, cfg: Pick<GridConfig, "peak" | "merge">) {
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

type Peaks = ReturnType<typeof peaksOf>;

const reachOf = (gap: number, cfg: GridConfig) => Math.max(cfg.reach * gap, cfg.reachFloor);

/** For a period in seconds: how far the peaks agree on one phase (0 to 1), and that phase. */
function periodicity({ times, heights }: Peaks, total: number, period: number) {
  let re = 0;
  let im = 0;
  for (let i = 0; i < times.length; i++) {
    const angle = (2 * Math.PI * times[i]!) / period;
    re += Math.cos(angle) * heights[i]!;
    im += Math.sin(angle) * heights[i]!;
  }
  return { strength: Math.hypot(re, im) / total, phase: (Math.atan2(im, re) / (2 * Math.PI)) * period };
}

/** Of the periods, the slowest whose strength is a local top nearly as strong as the best, else the strongest. */
function slowestStrong(peaks: Peaks, periods: number[], cfg: GridConfig) {
  const total = peaks.heights.reduce((sum, height) => sum + height, 0);
  const strengths = periods.map((period) => periodicity(peaks, total, period).strength);
  const strongest = Math.max(...strengths);
  let top = -1;
  for (let i = 1; i < strengths.length - 1; i++) {
    const s = strengths[i]!;
    if (s >= strengths[i - 1]! && s > strengths[i + 1]! && s >= cfg.slowestWithin * strongest) top = i;
  }
  return periods[top >= 0 ? top : strengths.indexOf(strongest)]!;
}

/** The one period and phase, in seconds, that put the most peaks on a steady grid. */
function steadyGrid(peaks: Peaks, cfg: GridConfig) {
  const { times, heights } = peaks;
  const total = heights.reduce((sum, height) => sum + height, 0);
  const coarse = slowestStrong(peaks, range(Math.log(60 / cfg.maxBpm), Math.log(60 / cfg.minBpm), 2e-4).map(Math.exp), cfg);
  let best = { period: coarse, strength: -1, phase: 0 };
  for (const log of range(-3e-3, 3e-3, 1e-5)) {
    const period = coarse * Math.exp(log);
    const { strength, phase } = periodicity(peaks, total, period);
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

/** The index of the beat nearest `time`, with numpy's searchsorted and a tie going to the earlier beat. */
function nearestBeat(beats: number[], time: number) {
  let low = 0;
  let high = beats.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (beats[mid]! < time) low = mid + 1;
    else high = mid;
  }
  const right = Math.min(Math.max(low, 1), beats.length - 1);
  return time - beats[right - 1]! <= beats[right]! - time ? right - 1 : right;
}

/** How well `beats` explain the peaks: the share of sure peaks inside the grid that sit on a beat, and the share of judged stretches that fail. */
function fitOf(beats: number[], { times, heights }: Peaks, cfg: GridConfig) {
  if (beats.length < 2 || !heights.some((height) => height >= cfg.strong)) return { share: 0, bad: 1 };
  const windows = new Map<number, { count: number; hits: number }>();
  let judged = 0;
  let on = 0;
  for (let i = 0; i < times.length; i++) {
    const time = times[i]!;
    const nearest = nearestBeat(beats, time);
    const gap = beats[Math.min(nearest, beats.length - 2) + 1]! - beats[Math.min(nearest, beats.length - 2)]!;
    const inside = time >= beats[0]! - 0.5 * gap && time <= beats.at(-1)! + 0.5 * gap;
    if (!inside || heights[i]! < cfg.strong) continue;
    const hit = Math.abs(time - beats[nearest]!) <= reachOf(gap, cfg);
    judged++;
    if (hit) on++;
    const key = Math.floor(nearest / cfg.windowBeats);
    const window = windows.get(key) ?? { count: 0, hits: 0 };
    window.count++;
    if (hit) window.hits++;
    windows.set(key, window);
  }
  if (!judged) return { share: 0, bad: 1 };
  const active = [...windows.values()].filter((window) => window.count >= cfg.windowPeaks);
  const bad = active.length ? active.filter((window) => window.hits / window.count < cfg.windowShare).length / active.length : 0;
  return { share: on / judged, bad };
}

/** The share of `beats`, where `other` covers them, that have one of `other`'s beats on them. */
function sameBeats(beats: number[], other: number[], cfg: GridConfig) {
  if (beats.length < 2 || other.length < 2) return 0;
  const gap = median(other.slice(1).map((time, i) => time - other[i]!));
  const inside = beats.filter((time) => time >= other[0]! - 0.5 * gap && time <= other.at(-1)! + 0.5 * gap);
  if (!inside.length) return 0;
  return inside.filter((time) => Math.abs(time - other[nearestBeat(other, time)]!) <= cfg.reachFloor).length / inside.length;
}

/**
 * The beat's length in seconds for each stretch of `tempoWindow / 2` seconds,
 * read from the peaks around it. A stretch with too few peaks, or one that
 * reads far from the stretches around it, takes their usual tempo.
 */
function localPeriods(peaks: Peaks, duration: number, usual: number, cfg: GridConfig) {
  const hop = cfg.tempoWindow / 2;
  const count = Math.max(1, Math.ceil(duration / hop));
  const coarse = range(Math.log(60 / cfg.maxBpm), Math.log(60 / cfg.minBpm), 1e-3).map(Math.exp);
  const periods: (number | null)[] = Array.from({ length: count }, (_, index) => {
    const inside = peaks.times.flatMap((time, i) => (time >= index * hop - hop && time < index * hop + hop ? [i] : []));
    const near = { times: inside.map((i) => peaks.times[i]!), heights: inside.map((i) => peaks.heights[i]!) };
    if (near.heights.filter((height) => height >= cfg.strong).length < cfg.windowPeaks) return null;
    return slowestStrong(near, coarse, cfg);
  });
  const known = periods.flatMap((period, index) => (period === null ? [] : [index]));
  if (!known.length) return periods.map(() => usual);
  // numpy's interp over the stretches that read a tempo, held flat past the ends.
  const filled = periods.map((period, index) => {
    if (period !== null) return period;
    const after = known.findIndex((k) => k > index);
    if (after <= 0) return periods[known[after < 0 ? known.length - 1 : 0]!]!;
    const [a, b] = [known[after - 1]!, known[after]!];
    return periods[a]! + ((periods[b]! - periods[a]!) * (index - a)) / (b - a);
  });
  const reach = Math.max(1, Math.round(cfg.tempoReach / hop));
  return periods.map((period, index) => {
    const around = median(Array.from({ length: 2 * reach + 1 }, (_, k) => filled[Math.min(count - 1, Math.max(0, index + k - reach))]!));
    return period === null || Math.abs(Math.log(period / around)) > Math.log(1.25) ? around : period;
  });
}

/** Beats followed one by one through the likelihood curve, holding near each stretch's own tempo. */
function follow(curve: Float64Array, fps: number, periods: number[], cfg: GridConfig) {
  const n = curve.length;
  const hop = (cfg.tempoWindow / 2) * fps;
  const stretches = periods.map((period) => {
    const usual = period * fps;
    const lags = range(Math.max(1, Math.round(0.5 * usual)), Math.round(2 * usual) + 1, 1);
    return { lags, penalties: lags.map((lag) => -cfg.tightness * Math.log(lag / usual) ** 2) };
  });
  const score = Float64Array.from(curve);
  const back = new Int32Array(n).fill(-1);
  for (let frame = 0; frame < n; frame++) {
    const { lags, penalties } = stretches[Math.min(periods.length - 1, Math.floor(frame / hop))]!;
    let best = -Infinity;
    let from = -1;
    for (let k = 0; k < lags.length && lags[k]! <= frame; k++) {
      const candidate = score[frame - lags[k]!]! + penalties[k]!;
      if (candidate > best) [best, from] = [candidate, frame - lags[k]!];
    }
    if (from >= 0 && best > 0) {
      score[frame] = score[frame]! + best;
      back[frame] = from;
    }
  }
  const last = stretches.at(-1)!.lags.at(-1)!;
  let frame = Math.max(0, n - last);
  for (let i = frame; i < n; i++) if (score[i]! > score[frame]!) frame = i;
  const frames: number[] = [];
  for (; frame >= 0; frame = back[frame]!) frames.push(frame);
  return frames.reverse().map((at) => {
    if (at <= 0 || at >= n - 1) return at / fps;
    const [left, mid, right] = [curve[at - 1]!, curve[at]!, curve[at + 1]!];
    const bend = left - 2 * mid + right;
    return (at + (bend < 0 && mid >= left && mid >= right ? (0.5 * (left - right)) / bend : 0)) / fps;
  });
}

/** The curve's height at each time: the highest of the frame it falls in and its two neighbours. */
function sample(curve: Float64Array, times: number[], fps: number) {
  return times.map((time) => {
    const frame = Math.min(Math.max(Math.round(time * fps), 1), curve.length - 2);
    return Math.max(curve[frame]!, curve[frame - 1]!, curve[frame + 1]!);
  });
}

/**
 * Which beats are beat 1 of a bar, as indices. Each beat has a place in its
 * bar, 0 to 3, one on from the beat before. The places are the likeliest run
 * through the bar-line likelihood, where breaking the count costs
 * `barSwitch`: one count for a track, and a new one at each change of track in a set.
 */
function barLines(beats: number[], bar: Float64Array, fps: number, cfg: GridConfig) {
  if (!beats.length) return [];
  const heights = sample(bar, beats, fps).map((height) => Math.min(Math.max(height, 0.02), 0.98));
  const gain = (index: number, place: number) => Math.log(place === 0 ? heights[index]! : 1 - heights[index]!);
  let score = Array.from({ length: beatsPerBar }, (_, place) => gain(0, place));
  const cameFrom: number[][] = [[]];
  for (let index = 1; index < beats.length; index++) {
    const best = score.indexOf(Math.max(...score));
    const switched = score[best]! - cfg.barSwitch;
    const from: number[] = [];
    score = score.map((_, place) => {
      const counted = score[(place + beatsPerBar - 1) % beatsPerBar]!;
      from.push(counted >= switched ? (place + beatsPerBar - 1) % beatsPerBar : best);
      return Math.max(counted, switched) + gain(index, place);
    });
    cameFrom.push(from);
  }
  const places = new Array<number>(beats.length);
  places[beats.length - 1] = score.indexOf(Math.max(...score));
  for (let index = beats.length - 1; index > 0; index--) places[index - 1] = cameFrom[index]![places[index]!]!;
  return places.flatMap((place, index) => (place === 0 ? [index] : []));
}

/** The tempo beats hold: the mean of their gaps near the usual one. */
function bpmOf(beats: number[]) {
  const gaps = beats.slice(1).map((time, i) => time - beats[i]!);
  if (!gaps.length) return 0;
  const usual = median(gaps);
  const near = gaps.filter((gap) => Math.abs(gap / usual - 1) < 0.15);
  return 60 / (near.length ? mean(near) : usual);
}

/** Half of a double-speed grid's beats: the half the bar lines and the stronger beats fall on. */
function everyOther(beats: number[], beat: Float64Array, bar: Float64Array, fps: number) {
  const bars = sample(bar, beats, fps);
  const weight = sample(beat, beats, fps).map((height, i) => height + bars[i]!);
  const parity = (first: number) => mean(weight.filter((_, i) => i % 2 === first));
  const first = parity(0) >= parity(1) ? 0 : 1;
  return beats.filter((_, i) => i % 2 === first);
}

/**
 * The grid in a track's beat and bar-line likelihoods (`fps` frames a second,
 * `duration` seconds of them), or null when there are too few sure beats to
 * tell: music without a beat.
 */
export function gridOf(beat: Float64Array, bar: Float64Array, fps: number, duration: number, cfg: GridConfig): Grid | null {
  const peaks = peaksOf(beat, fps, cfg);
  if (peaks.heights.filter((height) => height >= cfg.strong).length < cfg.minPeaks) return null;
  const { period, phase } = steadyGrid(peaks, cfg);
  const steadyBeats = range(0, Math.ceil(Math.max(0, duration - phase) / period), 1).map((i) => phase + period * i);
  const fit = fitOf(steadyBeats, peaks, cfg);
  let steady = fit.share >= cfg.steadyShare && fit.bad <= cfg.badWindows;
  let beats = steadyBeats;
  if (!steady) {
    const followed = follow(beat, fps, localPeriods(peaks, duration, period, cfg), cfg);
    // When following the beats lands on the steady grid anyway, the steady grid is the cleaner answer.
    steady = sameBeats(followed, steadyBeats, cfg) >= cfg.sameBeats;
    if (!steady) beats = followed;
  }
  // Faster than this is a slower song counted at double speed.
  if (bpmOf(beats) > cfg.fastBpm) beats = everyOther(beats, beat, bar, fps);
  return { beats, bars: barLines(beats, bar, fps, cfg), bpm: bpmOf(beats), steady, confidence: fitOf(beats, peaks, cfg).share };
}

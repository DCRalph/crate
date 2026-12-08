import { describe, expect, test } from "bun:test";

import { gridOf, type GridConfig } from "./grid";

// The decode settings the grid model ships with (its grid.json).
const cfg: GridConfig = {
  minBpm: 60,
  maxBpm: 220,
  peak: 0.3,
  strong: 0.5,
  merge: 0.06,
  reach: 0.08,
  reachFloor: 0.035,
  windowBeats: 32,
  windowPeaks: 8,
  windowShare: 0.6,
  steadyShare: 0.9,
  badWindows: 0.05,
  slowestWithin: 0.85,
  tightness: 25,
  minPeaks: 16,
  sameBeats: 0.9,
  fastBpm: 183,
  tempoWindow: 20,
  tempoReach: 120,
  barSwitch: 40,
};
const fps = 75;

/** Beat times from 0.2 s, at `bpm` for each stretch of `seconds`. */
function times(...stretches: { bpm: number; seconds: number }[]) {
  const out: number[] = [];
  let t = 0.2;
  let end = 0;
  for (const { bpm, seconds } of stretches) {
    end += seconds;
    for (; t < end; t += 60 / bpm) out.push(t);
  }
  return { out, seconds: end };
}

/** A likelihood with a soft peak of `height` at each time. */
function curve(at: number[], seconds: number, height = 0.9) {
  const values = new Float64Array(Math.round(seconds * fps));
  for (const t of at) {
    const frame = t * fps;
    for (let i = Math.floor(frame) - 3; i <= Math.ceil(frame) + 3; i++) {
      if (i >= 0 && i < values.length) values[i] = Math.max(values[i]!, height * Math.exp(-((i - frame) ** 2) / 2));
    }
  }
  return values;
}

/** A track's beat and bar-line likelihoods, with bar lines on every fourth beat from beat `barOn`. */
function track(stretches: { bpm: number; seconds: number }[], { height = 0.9, barOn = 0 } = {}) {
  const { out, seconds } = times(...stretches);
  return { beat: curve(out, seconds, height), bar: curve(out.filter((_, i) => i % 4 === barOn), seconds), seconds, beats: out };
}

describe("gridOf", () => {
  test("reads a steady beat to within a hundredth of a BPM", () => {
    for (const bpm of [128, 140, 174.5]) {
      const { beat, bar, seconds } = track([{ bpm, seconds: 60 }]);
      const grid = gridOf(beat, bar, fps, seconds, cfg);
      expect(grid?.bpm).toBeCloseTo(bpm, 1);
      expect(grid?.steady).toBe(true);
    }
  });

  test("counts a very fast pulse at half time", () => {
    const { beat, bar, seconds } = track([{ bpm: 200, seconds: 60 }]);
    expect(gridOf(beat, bar, fps, seconds, cfg)?.bpm).toBeCloseTo(100, 1);
  });

  test("hears no grid in music with too few sure beats", () => {
    const { beat, bar, seconds } = track([{ bpm: 120, seconds: 60 }], { height: 0.4 });
    expect(gridOf(beat, bar, fps, seconds, cfg)).toBeNull();
  });

  test("starts bars where the bar-line likelihood says", () => {
    const { beat, bar, seconds } = track([{ bpm: 128, seconds: 60 }], { barOn: 2 });
    const grid = gridOf(beat, bar, fps, seconds, cfg)!;
    expect(grid.bars.slice(0, 3)).toEqual([2, 6, 10]);
    expect(grid.bars.every((index, i) => i === 0 || index - grid.bars[i - 1]! === 4)).toBe(true);
  });

  test("follows a change of tempo instead of holding one", () => {
    const { beat, bar, seconds, beats } = track([
      { bpm: 122, seconds: 90 },
      { bpm: 132, seconds: 90 },
    ]);
    const grid = gridOf(beat, bar, fps, seconds, cfg)!;
    expect(grid.steady).toBe(false);
    // Nearly every true beat has a beat of the grid within 20 ms.
    const near = beats.filter((t) => grid.beats.some((b) => Math.abs(b - t) < 0.02)).length;
    expect(near / beats.length).toBeGreaterThan(0.95);
  });
});

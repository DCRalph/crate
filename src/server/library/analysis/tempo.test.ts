import { describe, expect, test } from "bun:test";

import { tempoOf, type TempoConfig } from "./tempo";

// The decode settings the grid model ships with (its grid.json).
const cfg: TempoConfig = {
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
  minPeaks: 16,
  fastBpm: 183,
};
const fps = 75;

/** A beat likelihood with a soft peak on every beat of `bpm` for `seconds`. */
function beats(bpm: number, seconds: number, height = 0.9) {
  const curve = new Float64Array(Math.round(seconds * fps));
  for (let t = 0.2; t < seconds; t += 60 / bpm) {
    const frame = t * fps;
    for (let i = Math.floor(frame) - 3; i <= Math.ceil(frame) + 3; i++) {
      if (i >= 0 && i < curve.length) curve[i] = Math.max(curve[i]!, height * Math.exp(-((i - frame) ** 2) / 2));
    }
  }
  return curve;
}

describe("tempoOf", () => {
  test("reads a steady beat to within a hundredth of a BPM", () => {
    for (const bpm of [128, 140, 174.5]) {
      const tempo = tempoOf(beats(bpm, 60), fps, cfg);
      expect(tempo?.bpm).toBeCloseTo(bpm, 1);
      expect(tempo?.steady).toBe(true);
    }
  });

  test("counts a very fast pulse at half time", () => {
    expect(tempoOf(beats(200, 60), fps, cfg)?.bpm).toBeCloseTo(100, 1);
  });

  test("hears no tempo in music with too few sure beats", () => {
    expect(tempoOf(beats(120, 60, 0.4), fps, cfg)).toBeNull();
  });
});

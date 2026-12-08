import { describe, expect, test } from "bun:test";

import type { Structure } from "~/lib/structure";
import { director, vary } from "./engine";

test("vary picks the same each time, differs by salt, and reaches every choice", () => {
  expect(vary(3, 5, 1)).toBe(vary(3, 5, 1));
  const picks = Array.from({ length: 40 }, (_, seed) => vary(seed, 5, 1));
  expect(new Set(picks).size).toBe(5);
  expect(Array.from({ length: 40 }, (_, seed) => vary(seed, 5, 2))).not.toEqual(picks);
});

/** 64 beats at 120 BPM from 0 s: a drive, a breakdown from beat 16 (8 s) and a drop from beat 32 (16 s). */
const structure: Structure = {
  runs: { grid: "test", sections: "test" },
  bpm: 120,
  steady: true,
  confidence: 1,
  beats: Array.from({ length: 64 }, (_, i) => i * 0.5),
  bars: Array.from({ length: 16 }, (_, i) => i * 4),
  sections: [
    { beat: 0, type: "drive", confidence: 0.9, energy: 0.3, stop: false },
    { beat: 16, type: "breakdown", confidence: 0.9, energy: 0.1, stop: false },
    { beat: 32, type: "drop", confidence: 0.9, energy: 0.7, stop: false },
  ],
};

describe("changes of section", () => {
  const lab = director(structure, 32);
  const at = (time: number) => lab.frame(time, 1 / 60, null);

  test("lead in over two bars and land on the next section's first beat", () => {
    expect(at(3.9).change.p).toBe(0);
    expect(at(6).change.p).toBeCloseTo(0.5);
    const arriving = at(7.999);
    expect(arriving.change.p).toBeCloseTo(1, 2);
    expect(arriving.energy).toBeCloseTo(0.1, 2);
    const settled = at(8.5).palette[0];
    arriving.palette[0].forEach((value, i) => expect(value).toBeCloseTo(settled[i]!, 0));
  });

  test("into a drop, hold the old look until its last beat so the drop lands, with tension building over the two bars before", () => {
    expect(at(15.4).change.p).toBe(0);
    expect(at(15.75).change.p).toBeCloseTo(0.5);
    expect(at(12.1).rise).toBeGreaterThan(0);
    expect(at(15.9).rise).toBeGreaterThan(0.9);
  });
});

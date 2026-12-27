import { expect, test } from "bun:test";

import type { MixPlan } from "~/lib/automix/plan";
import type { SectionType, Structure } from "~/lib/structure";
import { director, hearing, palettes } from "./engine";
import { withMix } from "./mixing";

/** 64 beats at 120 BPM in two halves. */
const track = (first: SectionType, second: SectionType): Structure => ({
  runs: { grid: "test", sections: "test" },
  bpm: 120,
  steady: true,
  confidence: 1,
  beats: Array.from({ length: 64 }, (_, i) => i * 0.5),
  bars: Array.from({ length: 16 }, (_, i) => i * 4),
  sections: [
    { beat: 0, type: first, confidence: 0.9, energy: 0.3, stop: false },
    { beat: 32, type: second, confidence: 0.9, energy: 0.8, stop: false },
  ],
});
/** The bass changes hands 24 s into the first track, on the second one's drop at 16 s. */
const plan: MixPlan = { kind: "blend", start: 8, swap: 24, end: 28, cue: 16, entry: 0, rate: 1, speed: 1, glide: 8, beat: 0.5, harmonic: true, inStep: true, drums: true };

test("the picture turns to the next track before the swap and carries straight on after it", () => {
  const ear = hearing();
  const leaving = director(track("drop", "outro"), 32, ear);
  const arriving = director(track("drive", "drop"), 32, ear);
  const before = (time: number) => withMix(leaving.frame(time, 0, null), { plan, swapped: false }, arriving.timeline);

  expect(before(7).palette).toEqual(leaving.frame(7, 0, null).palette);
  // Coming up: its colour is in, but the picture is still the first track's.
  expect(before(19).change.p).toBe(0);
  expect(before(19).palette[1]).not.toEqual(leaving.frame(19, 0, null).palette[1]);

  const last = before(23.999);
  const first = withMix(arriving.frame(16.001, 0, null), { plan, swapped: true }, leaving.timeline);
  expect(last.change.to).toBe(first.change.from);
  expect(last.energy).toBeCloseTo(first.energy, 2);
  expect(last.rise).toBeGreaterThan(0.99);
  last.palette.forEach((colour, i) => colour.forEach((value, k) => expect(value).toBeCloseTo(palettes.drop[i]![k]!, 1)));
  expect(first.impact).toBeGreaterThan(0.95);
});

test("the clock and what is heard carry over from one track to the next", () => {
  const ear = hearing();
  director(track("drive", "drop"), 32, ear).frame(1, 0.5, null);
  expect(director(track("drive", "drop"), 32, ear).frame(0, 0.25, null).clock).toBe(0.75);
});

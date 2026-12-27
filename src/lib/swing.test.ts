import { describe, expect, test } from "bun:test";

import { inStep, swingClash, swingPercent, type Swing } from "./swing";

/** Hats on every sixteenth, the ones between the half beats `late` by so much of a beat. */
const sixteenths = (late: number, weight = 0.4): Swing => ({ offset: 0, hits: [{ at: 0.25 + late, weight }, { at: 0.5, weight: 1 }, { at: 0.75 + late, weight }] });
const at = (bpm: number, swing: Swing | null) => ({ bpm, swing });

describe("swingPercent", () => {
  test("reads as a drum machine's knob does", () => {
    expect(swingPercent(sixteenths(0))).toBeCloseTo(50);
    expect(swingPercent(sixteenths(0.06))).toBeCloseTo(62);
    // Triplets: the first of the two falls where a full shuffle's would.
    expect(swingPercent({ offset: 0, hits: [{ at: 1 / 3, weight: 0.3 }, { at: 2 / 3, weight: 0.3 }] })).toBeCloseTo(66.7, 1);
  });

  test("has nothing to say of a track with no hits there, or hardly any", () => {
    expect(swingPercent({ offset: 0, hits: [{ at: 0.5, weight: 1 }] })).toBeNull();
    expect(swingPercent(sixteenths(0.05, 0.05))).toBeNull();
  });
});

describe("swingClash", () => {
  test("is nothing for tracks that swing alike, and grows with how far apart and how loud they are", () => {
    expect(swingClash(at(130, sixteenths(0.06)), at(132, sixteenths(0.065)))).toBe(0);
    const [near, far] = [0.03, 0.06].map((late) => swingClash(at(130, sixteenths(0)), at(130, sixteenths(late))));
    expect(far).toBeGreaterThan(near!);
    expect(far).toBeGreaterThan(swingClash(at(130, sixteenths(0, 0.1)), at(130, sixteenths(0.06, 0.1))));
    expect(inStep(at(130, sixteenths(0)), at(130, sixteenths(0.06)))).toBe(false);
  });

  test("doesn't mind notes one track plays and the other leaves out", () => {
    expect(swingClash(at(130, sixteenths(0.06)), at(130, { offset: 0, hits: [{ at: 0.5, weight: 1 }] }))).toBe(0);
  });

  test("lays a track out at half or double time as it would be mixed", () => {
    // The off-beats of the fast one fall on the slow one's sixteenths.
    const [slow, fast] = [at(87, sixteenths(0.06)), at(174, { offset: 0, hits: [{ at: 0.5, weight: 0.5 }] })];
    expect(swingClash(slow, fast)).toBeGreaterThan(0.2);
    expect(swingClash(fast, slow)).toBeCloseTo(swingClash(slow, fast));
    expect(swingClash(at(87, sixteenths(0)), fast)).toBe(0);
  });

  test("assumes the best of a track that wasn't measured", () => {
    expect(inStep(at(130, null), at(130, sixteenths(0.06)))).toBe(true);
    expect(inStep({ bpm: 130 }, at(130, sixteenths(0.06)))).toBe(true);
  });
});

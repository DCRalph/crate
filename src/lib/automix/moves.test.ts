import { describe, expect, test } from "bun:test";

import { flat, kill, movesAt } from "./moves";
import type { MixPlan } from "./plan";

const blend: MixPlan = { kind: "blend", start: 100, swap: 116, end: 124, cue: 16, entry: 0, rate: 1, speed: 1, glide: 90, beat: 0.5, harmonic: true, inStep: true, drums: true };
const cut: MixPlan = { ...blend, kind: "cut", start: 112, end: 116.5, cue: 0 };

describe("movesAt", () => {
  test("starts and ends with one track, untouched", () => {
    expect(movesAt(blend, 90).out).toEqual(flat);
    expect(movesAt(blend, 90).into.fader).toBe(0);
    expect(movesAt(blend, 124).into).toEqual(flat);
    expect(movesAt(blend, 124).out.fader).toBe(0);
    // The outgoing track ran out early.
    expect(movesAt(blend, Infinity).into).toEqual(flat);
  });

  test("only ever has one bassline in full", () => {
    for (let t = 90; t < 130; t += 0.05) {
      const { out, into } = movesAt(blend, t);
      expect(Math.min(out.low, into.low)).toBeLessThanOrEqual(kill / 2);
    }
    expect(movesAt(blend, blend.swap)).toMatchObject({ out: { low: kill }, into: { low: 0 } });
  });

  test("holds the incoming melody down until the swap when the keys may clash", () => {
    expect(movesAt({ ...blend, harmonic: false }, 112).into.mid).toBe(-20);
    expect(movesAt(blend, 112).into.mid).toBeGreaterThan(-5);
  });

  test("never has both tracks' hats up when they would stumble", () => {
    for (let t = 90; t < 130; t += 0.05) {
      const { out, into } = movesAt({ ...blend, inStep: false }, t);
      expect(Math.min(out.high, into.high)).toBeLessThanOrEqual(kill / 2);
    }
    expect(movesAt({ ...blend, inStep: false }, blend.swap)).toMatchObject({ out: { high: kill }, into: { high: 0 } });
  });

  test("a cut filters the old track away and leaves the new one alone", () => {
    expect(movesAt(cut, 115).out.filter).toBeGreaterThan(0.4);
    expect(movesAt({ ...cut, drums: false }, 115).out.filter).toBeLessThan(-0.4);
    expect(movesAt(cut, 116.5)).toEqual({ out: expect.objectContaining({ fader: 0 }), into: flat });
  });
});

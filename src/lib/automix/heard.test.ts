import { expect, test } from "bun:test";

import { heardAlong } from "./heard";
import type { MixPlan } from "./plan";

// The next track runs at half the speed, so its 12 to 28 seconds are the mix's 200 to 232.
const plan: MixPlan = { kind: "blend", start: 200, swap: 216, end: 232, cue: 20, entry: 11, rate: 0.5, speed: 1, glide: 190, beat: 0.5, harmonic: true, inStep: true, drums: true };

test("the bass is drawn on one track until the swap, and on the other from there", () => {
  const [out, into] = [heardAlong(plan, "out"), heardAlong(plan, "into")];
  expect([out(215)[0] > 0.8, out(216)[0]]).toEqual([true, 0]);
  // Both are up at once there, so each is turned down a little.
  expect([into(19.5)[0], into(20)[0] > 0.7]).toEqual([0, true]);
});

test("a track is heard whole away from the mix, and not at all where the other plays alone", () => {
  const [out, into] = [heardAlong(plan, "out"), heardAlong(plan, "into")];
  expect([out(10), out(240)]).toEqual([[1, 1, 1], [0, 0, 0]]);
  expect([into(5), into(30)]).toEqual([[0, 0, 0], [1, 1, 1]]);
  expect(heardAlong(undefined, "into")(5)).toEqual([1, 1, 1]);
});

test("a knob turned by hand is drawn from where it was turned", () => {
  const out = heardAlong(plan, "out", { since: 100, knobs: { low: -36 } });
  expect([out(99)[0], out(100)[0], out(205)[0]]).toEqual([1, 0, 0]);
  expect(out(205)[1]).toBeGreaterThan(0);
});

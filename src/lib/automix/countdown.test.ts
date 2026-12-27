import { expect, test } from "bun:test";

import { countdown } from "./countdown";
import type { MixPlan } from "./plan";

const plan: MixPlan = { kind: "blend", start: 100, swap: 116, end: 124, cue: 16, entry: 0, rate: 1, speed: 1, glide: 90, beat: 0.5, harmonic: true, inStep: true, drums: true };

test("counts the beats to the start, the swap and the end in turn", () => {
  expect(countdown(plan, 90)).toEqual({ until: "start", beats: 20, light: 12 });
  expect(countdown(plan, 100)).toEqual({ until: "swap", beats: 32, light: 0 });
  expect(countdown(plan, 115.6)).toEqual({ until: "swap", beats: 1, light: 15 });
  expect(countdown(plan, 116)).toEqual({ until: "end", beats: 16, light: 0 });
  expect(countdown(plan, 130)).toEqual({ until: "end", beats: 0, light: 16 });
});

import { expect, test } from "bun:test";

import { deskReader } from "./desk";
import type { MixPlan } from "./plan";

const plan: MixPlan = { kind: "blend", start: 200, swap: 216, end: 232, cue: 20, rate: 1, speed: 1, glide: 190, beat: 0.5, harmonic: true, drums: true };
const at = (now: number, mix: MixPlan | null) =>
  deskReader()({ mix: mix && { plan: mix, swapped: false }, cues: [], out: 0, heard: { now, next: null, duration: 240, speed: 1, channels: null, playing: true }, time: 0 });

test("with no mix, the next track waits for the end of this one", () => {
  expect(at(60, null).into).toEqual({ at: -180, speed: 1 });
  expect(at(60, null).waiting).toBe("3:00 until it plays");
  // It runs up to its start together with the current one, rather than standing at its start and being pulled back there.
  expect(at(61, null).into.at).toBe(-179);
});

test("with a mix, it says how long until it is heard, and nothing after", () => {
  expect(at(80, plan)).toMatchObject({ into: { at: -116 }, waiting: "2:00 until it comes in" });
  expect(at(204, plan).waiting).toBeNull();
});

import { expect, test } from "bun:test";

import { deskReader } from "./desk";
import type { Channel } from "./moves";
import type { MixPlan } from "./plan";

const plan: MixPlan = { kind: "blend", start: 200, swap: 216, end: 232, cue: 20, entry: 4, rate: 1, speed: 1, glide: 190, beat: 0.5, harmonic: true, inStep: true, drums: true };
const at = (now: number, mix: MixPlan | null) =>
  deskReader()({ mix: mix && { plan: mix, swapped: false }, cues: [], out: 0, heard: { now, isMixing: false, duration: 240, speed: 1, channels: null, playing: true }, time: 0 });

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

test("a knob in someone's hand stays where they put it, and the rest are the mix's", () => {
  const read = deskReader();
  const heard = { now: 216, isMixing: false, duration: 240, speed: 1, channels: null, hands: [{ filter: 0.4 }, {}] as const, playing: true };
  const { shown } = read({ mix: { plan, swapped: false }, cues: [], out: 0, heard, time: 0 });
  expect(shown.strips[0].filter).toEqual({ value: 0.4, lit: false, held: true, next: null });
  expect(shown.strips[0].low.held).toBe(false);
  // The bass has swapped, as planned.
  expect(shown.strips[1].low.value).toBe(0);
});

test("a turned knob is remembered from where it was turned, until it is given back", () => {
  const read = deskReader();
  const turned = (now: number, hand: Partial<Channel>) => read({ mix: null, cues: [], out: 0, heard: { now, isMixing: false, duration: 240, speed: 1, channels: null, hands: [hand, {}], playing: true }, time: 0 }).turned[0];
  expect(turned(60, { low: -12 })).toEqual({ since: 60, knobs: { low: -12 } });
  expect(turned(70, { low: -12 })?.since).toBe(60);
  expect(turned(80, { low: -20 })?.since).toBe(80);
  // Taken back to before that, it is still in the hand.
  expect(turned(30, { low: -20 })?.since).toBe(30);
  expect(turned(40, {})).toBeNull();
});

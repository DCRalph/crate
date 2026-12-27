import { expect, test } from "bun:test";

import { overviewOf } from "./overview";
import type { MixPlan } from "./plan";

const plan: MixPlan = { kind: "blend", start: 160, swap: 180, end: 200, cue: 30, entry: 8, rate: 1, speed: 1, glide: 150, beat: 0.5, harmonic: true, inStep: true, drums: true };
const [first, next] = [{ peaks: [200, 100], duration: 240 }, { peaks: null, duration: 250 }];
const played = (row: ReturnType<typeof overviewOf>["rows"][number]) => row?.map((piece) => piece.isPlayed);

test("a mix lays the next track over the last, with what neither plays left out", () => {
  // The next track's own start is at 150, so the two end at 400.
  const { rows, mix, at } = overviewOf(plan, 0, [first, next]);
  expect(mix).toEqual({ from: 0.4, to: 0.5 });
  expect(at(100)).toBe(0.25);
  expect(rows.map(played)).toEqual([[true, false], [false, true]]);
});

test("the last track can be on either deck, and with no mix the two follow each other whole", () => {
  expect(overviewOf(plan, 1, [next, first]).rows.map(played)).toEqual([[false, true], [true, false]]);
  const { rows, mix, at } = overviewOf(undefined, 0, [first, next]);
  expect([mix, at(245)]).toEqual([null, 0.5]);
  expect(rows.map(played)).toEqual([[true], [true]]);
  expect(overviewOf(undefined, 1, [null, first]).at(120)).toBe(0.5);
});

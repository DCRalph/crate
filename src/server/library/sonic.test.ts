import { expect, test } from "bun:test";

import { likeness, mostAlike, sonicPath, type Sound } from "./sonic";

const sound = (id: number, more: Partial<Sound> = {}): Sound => ({ id, bpm: 128, key: "8A", energy: 0.5, genre: "House", ...more });
const seed = sound(1);

test("only the same track is 1, and tracks further from it score less", () => {
  expect(likeness(seed, seed)).toBe(1);
  const scores = [sound(2), sound(3, { key: "9A" }), sound(4, { key: "2B" }), sound(5, { key: "2B", bpm: 150 }), sound(6, { key: "2B", bpm: 150, genre: "Folk" })].map((other) => likeness(seed, other));
  expect(scores[0]).toBe(0.99);
  expect(scores).toEqual([...scores].sort((a, b) => b - a));
  expect(new Set(scores).size).toBe(scores.length);
});

test("half time is the same tempo, the wheel wraps, and genre spellings are one genre", () => {
  expect(likeness(seed, sound(2, { bpm: 64 }))).toBe(0.99);
  expect(likeness(sound(1, { key: "12A" }), sound(2, { key: "1A" }))).toBe(likeness(seed, sound(2, { key: "9A" })));
  expect(likeness(sound(1, { genre: "Hip-Hop" }), sound(2, { genre: "hip hop" }))).toBe(0.99);
});

test("what isn't known counts for nothing", () => {
  const unknown = { bpm: null, key: null, energy: null, genre: null };
  expect(likeness(seed, sound(2, unknown))).toBe(0);
  expect(mostAlike(seed, [seed, sound(2, unknown), sound(3, { bpm: 130 }), sound(4)], 10).map((match) => match.id)).toEqual([4, 3]);
});

test("a path runs from one track to the other, moving over as it goes", () => {
  const end = sound(9, { bpm: 150 });
  const between = [148, 132, 144, 136, 140].map((bpm, i) => sound(i + 2, { bpm }));
  const path = sonicPath(seed, end, [seed, end, ...between], 7);
  const tempos = path.map(({ id }) => [seed, end, ...between].find((one) => one.id === id)!.bpm);
  expect(tempos).toEqual([128, 132, 136, 140, 144, 148, 150]);
  expect(path[0]!.similarity).toBe(1);
  // No more than asked for, no track twice, and both ends always there.
  expect(sonicPath(seed, end, [seed, end, ...between], 3).map(({ id }) => id)).toHaveLength(3);
  expect(sonicPath(seed, end, [], 25).map(({ id }) => id)).toEqual([1, 9]);
  expect(sonicPath(seed, seed, between, 25)).toEqual([{ id: 1, similarity: 1 }]);
});

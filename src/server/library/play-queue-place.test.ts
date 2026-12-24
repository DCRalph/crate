import { expect, test } from "bun:test";

import { placeInQueue } from "./play-queue-place";

const saved = (trackIds: number[], more: { currentId?: number; currentIndex?: number } = {}) => ({ trackIds, currentId: null, currentIndex: null, positionMs: 5000, ...more });
const all = new Set([1, 2, 3]);

test("a queue saved by index knows which of a track's two places is playing; one saved by track takes the first", () => {
  expect(placeInQueue(saved([1, 2, 1], { currentId: 1, currentIndex: 2 }), all)).toEqual({ trackIds: [1, 2, 1], currentIndex: 2, positionMs: 5000 });
  expect(placeInQueue(saved([2, 1, 1], { currentId: 1 }), all).currentIndex).toBe(1);
  expect(placeInQueue(saved([1, 2]), all).currentIndex).toBeNull();
});

test("tracks that have gone move the place back with them", () => {
  expect(placeInQueue(saved([1, 9, 2, 3], { currentIndex: 3 }), all)).toEqual({ trackIds: [1, 2, 3], currentIndex: 2, positionMs: 5000 });
  // The one playing has gone: the next one, from its start, or the last there is.
  expect(placeInQueue(saved([1, 9, 2], { currentIndex: 1 }), all)).toEqual({ trackIds: [1, 2], currentIndex: 1, positionMs: 0 });
  expect(placeInQueue(saved([1, 9], { currentIndex: 1 }), all)).toEqual({ trackIds: [1], currentIndex: 0, positionMs: 0 });
  expect(placeInQueue(saved([9], { currentIndex: 0 }), all)).toEqual({ trackIds: [], currentIndex: null, positionMs: 0 });
});

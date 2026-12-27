import { describe, expect, test } from "bun:test";

import type { Camelot } from "~/lib/musical-key";
import { shuffled, suits } from "./shuffle";

const track = (bpm: number | null, key: Camelot | null = null) => ({ bpm, key });
/** Half of them at one tempo and half at one that can't be mixed with it. */
const tracks = Array.from({ length: 40 }, (_, i) => ({ id: i, ...track(i % 2 ? 128 : 174) }));

describe("suits", () => {
  test("prefers close tempos, half and double time included, and keys that go together", () => {
    const from = track(128, "8A");
    expect(suits(from, track(128))).toBeGreaterThan(suits(from, track(140)));
    expect(suits(from, track(140))).toBeGreaterThan(suits(from, track(174)));
    expect(suits(track(87), track(174))).toBe(suits(track(128), track(128)));
    expect(suits(from, track(128, "9A"))).toBeGreaterThan(suits(from, track(128, "3B")));
  });

  test("prefers a track that swings alike, but only where the two can be mixed", () => {
    const swings = (bpm: number, late: number) => ({ ...track(bpm), swing: { offset: 0, hits: [0.25 + late, 0.75 + late].map((at) => ({ at, weight: 0.4 })) } });
    expect(suits(swings(128, 0), swings(128, 0))).toBeGreaterThan(suits(swings(128, 0), swings(128, 0.07)));
    expect(suits(swings(128, 0.07), track(128))).toBe(suits(track(128), track(128)));
    expect(suits(swings(128, 0), swings(174, 0.07))).toBe(suits(track(128), track(174)));
  });

  test("rules nothing out", () => {
    for (const other of [track(null), track(174, "3B"), track(0)]) expect(suits(track(128, "8A"), other)).toBeGreaterThan(0);
  });
});

describe("shuffled", () => {
  const changes = (order: typeof tracks) => order.filter((one, i) => i > 0 && one.bpm !== order[i - 1]!.bpm).length;
  const average = (after?: (typeof tracks)[number]) => Array.from({ length: 200 }, () => changes(shuffled(tracks, after))).reduce((sum, value) => sum + value, 0) / 200;

  test("holds every track once, either way", () => {
    for (const after of [undefined, tracks[0]]) expect(shuffled(tracks, after).map(({ id }) => id).toSorted((a, b) => a - b)).toEqual(tracks.map(({ id }) => id));
    expect(shuffled([], tracks[0])).toEqual([]);
  });

  test("keeps to tempos that mix more often than chance does, for Automix alone", () => {
    expect(average()).toBeGreaterThan(17);
    expect(average(tracks[0])).toBeLessThan(15);
  });

  test("still lets any track come first", () => {
    const firsts = new Set(Array.from({ length: 2000 }, () => shuffled(tracks, tracks[0])[0]!.id));
    expect(firsts.size).toBe(tracks.length);
  });
});

import { expect, test } from "bun:test";

import { camelotOf, compatibleKeys, formatBpm, keyInName, keyName, parseKey, tempoMixes } from "./musical-key";

test("the wheel: C major is 8B, A minor 8A, and a fifth up is one step round", () => {
  expect(camelotOf(0, false)).toBe("8B");
  expect(camelotOf(9, true)).toBe("8A");
  expect(camelotOf(7, false)).toBe("9B");
  expect(camelotOf(11, false)).toBe("1B");
  expect(camelotOf(8, true)).toBe("1A");
  expect(keyName("6A")).toBe("G minor");
  expect(keyName("3B")).toBe("Db major");
});

test("keys are read however tags write them", () => {
  expect(parseKey("8A")).toBe("8A");
  expect(parseKey("08a")).toBe("8A");
  expect(parseKey("12B")).toBe("12B");
  expect(parseKey("1m")).toBe("8A");
  expect(parseKey("1d")).toBe("8B");
  expect(parseKey("Am")).toBe("8A");
  expect(parseKey("F#m")).toBe("11A");
  expect(parseKey("Bbmin")).toBe("3A");
  expect(parseKey("Bb")).toBe("6B");
  expect(parseKey("bm")).toBe("10A");
  expect(parseKey("Eb major")).toBe("5B");
  expect(parseKey("C")).toBe("8B");
  expect(parseKey("o")).toBeNull();
  expect(parseKey("")).toBeNull();
  expect(parseKey("13A")).toBeNull();
});

test("a Camelot code in a file name, and not one that is part of a word", () => {
  expect(keyInName("052 Youngstar - Pulse X (Clean) 6A 135")).toBe("6A");
  expect(keyInName("Track 10B")).toBe("10B");
  expect(keyInName("Artist - 4AM Anthem")).toBeNull();
  expect(keyInName("B2B Session")).toBeNull();
});

test("neighbours on the wheel and the relative key mix; the wheel wraps", () => {
  expect(compatibleKeys("8A")).toEqual(["8A", "7A", "9A", "8B"]);
  expect(compatibleKeys("12B")).toEqual(["12B", "11B", "1B", "12A"]);
  expect(compatibleKeys("1A")).toEqual(["1A", "12A", "2A", "1B"]);
});

test("tempos mix within six percent, and at half or double time", () => {
  expect(tempoMixes(128, 125)).toBe(true);
  expect(tempoMixes(128, 140)).toBe(false);
  expect(tempoMixes(87, 174)).toBe(true);
  expect(tempoMixes(174, 87)).toBe(true);
  expect(formatBpm(127.98)).toBe("128");
  expect(formatBpm(127.5)).toBe("127.5");
});

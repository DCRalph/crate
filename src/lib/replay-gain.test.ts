import { describe, expect, test } from "bun:test";

import { levelFor } from "./replay-gain";

describe("levelFor", () => {
  const loud = { trackGain: -6, albumGain: -9 };

  test("turns a loud track down by its own gain, or its album's when asked", () => {
    expect(levelFor(loud, "track")).toBeCloseTo(10 ** (-6 / 20));
    expect(levelFor(loud, "album")).toBeCloseTo(10 ** (-9 / 20));
  });

  test("falls back to the other gain when the one asked for is missing", () => {
    expect(levelFor({ trackGain: null, albumGain: -9 }, "track")).toBeCloseTo(10 ** (-9 / 20));
    expect(levelFor({ trackGain: -6, albumGain: null }, "album")).toBeCloseTo(10 ** (-6 / 20));
  });

  test("never turns a track up, and leaves every track alone when off", () => {
    expect(levelFor({ trackGain: 4, albumGain: 4 }, "track")).toBe(1);
    expect(levelFor(loud, "off")).toBe(1);
  });

  test("a track nobody has measured is turned down about as far as most are, not left to blare", () => {
    const level = levelFor({ trackGain: null, albumGain: null }, "track");
    expect(level).toBeLessThan(0.5);
    expect(level).toBeGreaterThan(0.3);
  });

  test("a track already at the level the rest are brought to is left alone", () => {
    expect(levelFor({ trackGain: 0, albumGain: -9 }, "track")).toBe(1);
  });
});

import { describe, expect, test } from "bun:test";

import { strongest } from "./halo";

/** A picture of the given colours, each as many pixels as it says. */
const picture = (...parts: [pixels: number, r: number, g: number, b: number][]) =>
  new Uint8ClampedArray(parts.flatMap(([pixels, r, g, b]) => Array.from({ length: pixels }, () => [r, g, b, 255]).flat()));

describe("the strongest colour in a cover", () => {
  test("a vivid patch beats a larger dull ground", () => {
    const [r, g, b] = strongest(picture([80, 90, 84, 80], [20, 230, 40, 30]))!.split(", ").map(Number);
    expect(r).toBeGreaterThan(200);
    expect(Math.max(g!, b!)).toBeLessThan(80);
  });

  test("a dark colour is made bright enough to be a light", () => {
    const [r, g, b] = strongest(picture([100, 10, 20, 60]))!.split(", ").map(Number);
    expect(b).toBeGreaterThan(150);
    expect(b).toBeGreaterThan(Math.max(r!, g!));
  });

  test("black, white and grey have none", () => {
    expect(strongest(picture([50, 0, 0, 0], [50, 255, 255, 255], [50, 128, 128, 128]))).toBeNull();
  });
});

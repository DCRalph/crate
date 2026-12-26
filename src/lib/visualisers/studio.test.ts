import { describe, expect, test } from "bun:test";

import { pacer } from "./studio";

/** Runs a pacer for some frames, each taking what `cost` says for the share of pixels it has, and gives the share it ends with. */
function run(cost: (share: number, frame: number) => number, frames = 600) {
  const pace = pacer();
  let [now, share] = [0, 1];
  for (let i = 0; i < frames; i++) share = pace((now += cost(share, i)));
  return share;
}

describe("pacer", () => {
  test("a device that keeps up has every pixel, whatever the odd hitch or pause", () => {
    expect(run((_, i) => (i % 50 === 9 ? 240 : i === 100 ? 60_000 : 16.7))).toBe(1);
  });

  test("a TV showing 50 a second is keeping up", () => {
    expect(run(() => 20)).toBe(1);
  });

  test("a slow device has fewer until it keeps up", () => {
    const cost = (share: number) => Math.max(16.7, 45 * share);
    expect(cost(run(cost))).toBeLessThan(20.5);
    expect(run(cost)).toBeGreaterThan(0.2);
  });

  test("a very slow one is given few within a few seconds", () => {
    expect(run((share) => 700 * share, 20)).toBeLessThan(0.35);
  });

  test("one held to 30 a second by something else has its pixels back", () => {
    expect(run(() => 33.3)).toBe(1);
  });
});

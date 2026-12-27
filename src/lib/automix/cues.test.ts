import { describe, expect, test } from "bun:test";

import { cuesFrom, cuesOf, headedFor } from "./cues";
import { kill, movesAt, type Channel } from "./moves";
import type { MixPlan } from "./plan";

const blend: MixPlan = { kind: "blend", start: 100, swap: 116, end: 124, cue: 16, entry: 0, rate: 1.1, speed: 0.95, glide: 90, beat: 0.5, harmonic: true, inStep: true, drums: true };
const plans: Record<string, MixPlan> = {
  blend,
  "blend of clashing keys": { ...blend, harmonic: false },
  "blend of tracks that swing apart": { ...blend, inStep: false },
  cut: { ...blend, kind: "cut", start: 112, end: 116.5, cue: 0, rate: 1, speed: 1 },
  "cut into a quiet start": { ...blend, kind: "cut", start: 112, end: 116.5, cue: 0, rate: 1, speed: 1, drums: false },
};
const knobs = ["fader", "low", "mid", "high", "filter"] as const satisfies (keyof Channel)[];

describe("cuesOf", () => {
  for (const [name, plan] of Object.entries(plans)) {
    test(`${name}: no EQ or filter knob moves without a cue for it`, () => {
      const cues = cuesOf(plan);
      const step = 0.05;
      for (let t = plan.start - 2; t < plan.end + 2; t += step) {
        const [now, next] = [movesAt(plan, t), movesAt(plan, t + step)];
        for (const deck of ["out", "into"] as const) {
          for (const knob of knobs) {
            // The last track's mids and highs go on down under its fade, and faders give way to each other: not worth a cue each.
            if (knob === "fader" || (deck === "out" && t >= plan.swap - step)) continue;
            if (Math.abs(now[deck][knob] - next[deck][knob]) < 1e-9) continue;
            expect(cues.some((cue) => cue.deck === deck && cue.knob === knob && cue.from <= t + step + 1e-9 && cue.to >= t - 1e-9)).toBe(true);
          }
        }
      }
    });
  }

  test("tells of the tempo moving before the mix and back after it", () => {
    expect(cuesOf(blend).filter((cue) => cue.knob === "tempo")).toMatchObject([
      { deck: "out", from: 90, label: "Slows down" },
      { deck: "into", from: 124 },
    ]);
    expect(cuesOf(plans.cut!).some((cue) => cue.knob === "tempo")).toBe(false);
  });

  test("counts down to what is next, and says where a knob will end up", () => {
    const cues = cuesOf(blend);
    expect(cuesFrom(cues, blend, 100)[0]).toMatchObject({ beats: 0, cue: { deck: "out", knob: "tempo" } });
    expect(headedFor(cues, blend, 110, "out", "low")).toEqual({ beats: 12, value: kill });
    expect(headedFor(cues, blend, 116, "out", "low")).toBeNull();
  });
});

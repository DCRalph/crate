import { describe, expect, test } from "bun:test";

import type { Camelot } from "~/lib/musical-key";
import type { Section, SectionType, Structure } from "~/lib/structure";
import { entersAt, planMix, type MixTrack } from "./plan";

/** A track of these sections, each so many beats long, at an even tempo. `silence` is how many seconds of it at the end can't be heard. */
function made(bpm: number, parts: [SectionType, number][], { key = null, silence = 0, wobble = 0 }: { key?: Camelot | null; silence?: number; wobble?: number } = {}): MixTrack {
  const beat = 60 / bpm;
  const sections: Section[] = [];
  let count = 0;
  for (const [type, beats] of parts) {
    sections.push({ beat: count, type, confidence: 1, energy: 0.5, stop: false });
    count += beats;
  }
  const structure: Structure = {
    runs: { grid: "test", sections: "test" },
    bpm,
    steady: !wobble,
    confidence: 1,
    beats: Array.from({ length: count }, (_, i) => i * beat + (i % 2) * wobble),
    bars: Array.from({ length: count / 4 }, (_, i) => i * 4),
    sections,
  };
  const duration = count * beat;
  return { structure, key, duration, peaks: Array.from({ length: 1000 }, (_, i) => (i / 1000 < 1 - silence / duration ? 200 : 0)) };
}

const house: [SectionType, number][] = [["drive", 64], ["build", 28], ["pre-drop", 4], ["drop", 64], ["breakdown", 32], ["drop", 64], ["outro", 32]];
/** The outgoing track's beat at a time, for a track from `made`. */
const beatAt = (seconds: number, bpm: number) => (seconds * bpm) / 60;

describe("planMix", () => {
  test("matches the tempo and swaps where a phrase starts in both", () => {
    const plan = planMix(made(128, house), made(125, house))!;
    expect(plan.kind).toBe("blend");
    expect(plan.rate).toBeCloseTo(128 / 125, 5);
    // Each goes half the way.
    expect(128 * plan.speed).toBeCloseTo(Math.sqrt(128 * 125), 3);
    expect(125 * plan.rate * plan.speed).toBeCloseTo(Math.sqrt(128 * 125), 3);
    expect(beatAt(plan.swap, 128) % 16).toBeCloseTo(0, 5);
    expect(beatAt(plan.cue, 125) % 16).toBeCloseTo(0, 5);
    // It plays from its first beat, which lands on the outgoing track's.
    expect(beatAt(entersAt(plan), 128) % 4).toBeCloseTo(0, 5);
  });

  test("never leaves before the last drop is over, nor keeps the old track into the new one's drop", () => {
    const from = made(128, house);
    const to = made(128, [["breakdown", 32], ["drop", 64], ["outro", 16]]);
    const plan = planMix(from, to)!;
    expect(beatAt(plan.swap, 128)).toBeGreaterThanOrEqual(256);
    expect(plan.cue).toBeLessThanOrEqual((32 * 60) / 128 + 0.001);
  });

  test("brings the next track in under a last drop that ends the file", () => {
    const plan = planMix(made(174, [["breakdown", 64], ["drop", 256]]), made(174, house))!;
    expect(plan.kind).toBe("blend");
    expect(plan.start).toBeLessThan((320 * 60) / 174);
  });

  test("goes by where the music stops, not the file", () => {
    const from = made(128, house, { silence: 14 });
    expect(planMix(from, made(128, house))!.end).toBeLessThanOrEqual(from.duration - 14 + 1);
  });

  test("blends for half as long when the keys clash", () => {
    const beats = (key: Camelot) => {
      const plan = planMix(made(128, house, { key: "8A" }), made(128, house, { key }))!;
      return { lead: Math.round((plan.swap - plan.start) / plan.beat), harmonic: plan.harmonic };
    };
    expect(beats("9A")).toEqual({ lead: 32, harmonic: true });
    expect(beats("3B")).toEqual({ lead: 16, harmonic: false });
  });

  test("lines a track up with one that counts double its beats", () => {
    const plan = planMix(made(87, house), made(174, house))!;
    expect(plan.kind).toBe("blend");
    expect(plan.rate).toBeCloseTo(1, 5);
  });

  test("blends tempos a quarter apart by moving both, the first one well before the mix", () => {
    for (const [a, b] of [[140, 174], [174, 140], [100, 124]] as const) {
      const plan = planMix(made(a, house), made(b, house))!;
      expect(plan.kind).toBe("blend");
      for (const speed of [plan.speed, plan.rate * plan.speed]) expect(Math.max(speed, 1 / speed)).toBeLessThan(1.121);
      expect(entersAt(plan) - plan.glide).toBeGreaterThan(20);
    }
  });

  test("leaves the outgoing track alone when the tempos all but match", () => {
    expect(planMix(made(128, house), made(127.5, house))!.speed).toBe(1);
  });

  test("cuts on a phrase when the tempos are too far apart, a beat isn't even, or a seek can't be trusted", () => {
    const from = made(128, house);
    for (const plan of [planMix(from, made(174, house)), planMix(from, made(128, house, { wobble: 0.1 })), planMix(from, made(128, house), { exact: false })]) {
      expect(plan).toMatchObject({ kind: "cut", rate: 1, cue: 0 });
      expect(beatAt(plan!.swap, 128) % 16).toBeCloseTo(0, 5);
    }
  });

  test("plans nothing in the past, and nothing for music without a beat", () => {
    const from = made(128, house);
    const late = planMix(from, made(128, house), { after: 130 });
    if (late) expect(entersAt(late)).toBeGreaterThanOrEqual(130);
    expect(planMix(from, made(128, house), { after: from.duration })).toBeNull();
    const still = { ...from, structure: { ...from.structure, beats: [], bars: [], sections: [] } };
    expect(planMix(still, from)).toBeNull();
    expect(planMix(from, still)?.kind).toBe("cut");
  });
});

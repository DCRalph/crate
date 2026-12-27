import { describe, expect, test } from "bun:test";

import type { Camelot } from "~/lib/musical-key";
import type { Section, SectionType, Structure } from "~/lib/structure";
import type { Swing } from "~/lib/swing";
import { entersAt, planMix, type MixPlan, type MixTrack } from "./plan";

/** A track of these sections, each so many beats long, at an even tempo. `silence` is how many seconds of it at the end can't be heard. */
function made(bpm: number, parts: [SectionType, number][], { key = null, swing = null, silence = 0, wobble = 0 }: { key?: Camelot | null; swing?: Swing | null; silence?: number; wobble?: number } = {}): MixTrack {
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
  return { structure, key, swing, duration, peaks: Array.from({ length: 1000 }, (_, i) => (i / 1000 < 1 - silence / duration ? 200 : 0)) };
}

const house: [SectionType, number][] = [["drive", 64], ["build", 28], ["pre-drop", 4], ["drop", 64], ["breakdown", 32], ["drop", 64], ["outro", 32]];
/** The outgoing track's beat at a time, for a track from `made`. */
const beatAt = (seconds: number, bpm: number) => (seconds * bpm) / 60;
/** Seconds into the incoming track at which it is first heard. */
const broughtInAt = ({ cue, swap, start, rate }: MixPlan) => cue - (swap - start) * rate;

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
    // It is brought in on a bar line of both, having played unheard for a moment before.
    expect(beatAt(plan.start, 128) % 4).toBeCloseTo(0, 5);
    expect(beatAt(broughtInAt(plan), 125) % 4).toBeCloseTo(0, 5);
    expect(entersAt(plan)).toBeLessThan(plan.start);
  });

  test("lands on the next track's first drop, leaving out what comes too long before it", () => {
    const plan = planMix(made(128, house), made(128, house))!;
    expect(beatAt(plan.cue, 128)).toBeCloseTo(96, 5);
    expect(Math.round((plan.swap - plan.start) / plan.beat)).toBe(64);
    expect(beatAt(broughtInAt(plan), 128)).toBeCloseTo(32, 5);
    // Two minutes of intro is too much to leave out for it.
    const slow = planMix(made(128, house), made(128, [["drive", 288], ["drop", 64], ["outro", 32]]))!;
    expect(broughtInAt(slow)).toBeLessThan(20);
  });

  test("matches where the drums are heard, not the beat grid, once both are known", () => {
    const heard = (offset: number | null) => made(128, house, { swing: { offset, hits: [] } });
    const [on, off] = [planMix(heard(0), heard(0))!, planMix(heard(-0.002), heard(-0.009))!];
    expect(off.swap - on.swap).toBeCloseTo(-0.002, 5);
    expect(off.cue - on.cue).toBeCloseTo(-0.009, 5);
    for (const unknown of [made(128, house), heard(null)]) expect(planMix(unknown, heard(-0.009))!.cue).toBeCloseTo(on.cue, 5);
  });

  test("says whether the two swing alike", () => {
    const swung = (late: number) => made(128, house, { swing: { offset: 0, hits: [{ at: 0.25 + late, weight: 0.4 }, { at: 0.75 + late, weight: 0.4 }] } });
    expect(planMix(swung(0.07), swung(0.075))!.inStep).toBe(true);
    expect(planMix(swung(0), swung(0.07))!.inStep).toBe(false);
    expect(planMix(swung(0.07), made(128, house))!.inStep).toBe(true);
  });

  test("goes before the very end of a track that ends on its drop", () => {
    const from = made(128, [["drive", 64], ["drop", 256]]);
    const plan = planMix(from, made(128, house))!;
    expect(from.duration - plan.swap).toBeGreaterThan(7);
    expect(from.duration - plan.swap).toBeLessThan(40);
  });

  test("plays a track that can't be started part way in from its very start", () => {
    const plan = planMix(made(128, house), made(128, house), { seeks: false })!;
    expect(plan.entry).toBe(0);
    expect(entersAt(plan)).toBeCloseTo(plan.swap - plan.cue, 5);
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

  test("takes the last track out sooner when the keys clash", () => {
    // No drop, which would keep it short by itself.
    const into: [SectionType, number][] = [["drive", 64], ["drive", 64], ["drive", 64]];
    const mixed = (key: Camelot) => {
      const plan = planMix(made(128, house, { key: "8A" }), made(128, into, { key }))!;
      return { tail: Math.round((plan.end - plan.swap) / plan.beat), harmonic: plan.harmonic };
    };
    expect(mixed("9A")).toEqual({ tail: 32, harmonic: true });
    expect(mixed("3B")).toEqual({ tail: 16, harmonic: false });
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

  test("mixes out within seconds for a listener who skips, wherever the track is", () => {
    for (const after of [5, 47.3, 90, 120]) {
      const plan = planMix(made(128, house), made(130, house), { after, soon: true })!;
      expect(plan.kind).toBe("blend");
      expect(entersAt(plan)).toBeGreaterThanOrEqual(after);
      expect(plan.swap - after).toBeLessThan(16);
      expect(beatAt(plan.swap, 128) % 4).toBeCloseTo(0, 5);
      // The one that is going keeps its own speed: there is no time to change it.
      expect(plan.speed).toBe(1);
    }
    // Too far apart to blend: a cut, sooner still.
    const cut = planMix(made(128, house), made(174, house), { after: 47.3, soon: true })!;
    expect(cut.kind).toBe("cut");
    expect(cut.swap - 47.3).toBeLessThan(8);
    // No beat to leave on for a long while: no mix, and the player just moves on.
    const late = made(128, house);
    late.structure = { ...late.structure, sections: [{ beat: 128, type: "drop", confidence: 1, energy: 0.5, stop: false }] };
    expect(planMix(late, made(128, house), { after: 5, soon: true })).toBeNull();
  });

  test("goes by the bars alone when no sections are known", () => {
    const from = made(128, house);
    const plain = { ...from, structure: { ...from.structure, sections: null } };
    expect(planMix(plain, plain)?.kind).toBe("blend");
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

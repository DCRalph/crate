import { describe, expect, test } from "bun:test";

import { swingPercent } from "~/lib/swing";
import { swingOf } from "./swing";

/** Noise that is the same every time. */
function noise(seed: number) {
  let state = seed;
  return () => ((state = (state * 1_103_515_245 + 12_345) % 2_147_483_648) / 1_073_741_824 - 1);
}

/** A drum loop: a kick and a clap's worth of noise on the beat, a hat on the half beat, and softer ones `late` after each quarter. Everything lands `offset` seconds after the beats it is given. */
function drums(bpm: number, late: number, { offset = 0, beats = 200, rate = 24_000 } = {}) {
  const beat = 60 / bpm;
  const samples = new Float32Array(Math.ceil((beats + 1) * beat * rate));
  const random = noise(7);
  // A bed under it all, so silence isn't what gives the hits away.
  for (let i = 0; i < samples.length; i++) samples[i] = 0.01 * random();
  const hit = (time: number, level: number, seconds: number, tone: number) => {
    const from = Math.round(time * rate);
    for (let i = 0; i < seconds * 6 * rate && from + i < samples.length; i++) {
      const fade = Math.exp(-i / (seconds * rate));
      samples[from + i]! += level * fade * (tone ? Math.sin((2 * Math.PI * tone * i) / rate) : random());
    }
  };
  for (let n = 0; n < beats; n++) {
    const time = n * beat + offset;
    hit(time, 0.6, 0.08, 60);
    hit(time, 0.4, 0.02, 0);
    hit(time + beat / 2, 0.2, 0.01, 0);
    hit(time + (0.25 + late) * beat, 0.1, 0.008, 0);
    hit(time + (0.75 + late) * beat, 0.1, 0.008, 0);
  }
  return { samples, rate, beats: Array.from({ length: beats }, (_, n) => n * beat) };
}

describe("swingOf", () => {
  for (const [bpm, late, percent] of [[128, 0, 50], [132, 0.04, 58], [134, 0.0833, 66.7], [174, 0.03, 56], [87, 0.05, 60]] as const)
    test(`hears ${percent}% at ${bpm} BPM`, () => {
      const { samples, rate, beats } = drums(bpm, late);
      const swing = swingOf(samples, rate, beats);
      expect(swing.hits).toHaveLength(3);
      expect(Math.abs(swingPercent(swing)! - percent)).toBeLessThan(0.7);
    });

  test("finds how far off the grid the drums land, to a millisecond, and doesn't take it for swing", () => {
    const [on, late] = [0, 0.012].map((offset) => {
      const { samples, rate, beats } = drums(128, 0.04, { offset });
      return swingOf(samples, rate, beats);
    });
    expect(Math.abs(late!.offset! - on!.offset! - 0.012)).toBeLessThan(0.001);
    expect(Math.abs(swingPercent(late!)! - swingPercent(on!)!)).toBeLessThan(0.7);
  });

  test("keeps time at a sample rate its steps don't divide", () => {
    const { samples, rate, beats } = drums(128, 0.04, { rate: 44_100 });
    const swing = swingOf(samples, rate, beats);
    expect(Math.abs(swing.offset!)).toBeLessThan(0.003);
    expect(Math.abs(swingPercent(swing)! - 58)).toBeLessThan(0.7);
  });

  test("has an empty profile for silence, for too few beats, and when nothing is hit on them", () => {
    const { samples, rate, beats } = drums(128, 0);
    const nothing = { offset: null, hits: [] };
    expect(swingOf(new Float32Array(samples.length), rate, beats)).toEqual(nothing);
    expect(swingOf(samples, rate, beats.slice(0, 20))).toEqual(nothing);
    // A little further off than a main hit is looked for.
    expect(swingOf(samples, rate, beats.map((time) => time + 0.055))).toEqual(nothing);
  });
});

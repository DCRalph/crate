import { expect, test } from "bun:test";

import { keyMeter } from "./key";

/** `seconds` of notes held together, each with a few overtones, as 16-bit little-endian mono at 4 kHz. */
function chord(midi: number[], seconds: number) {
  const samples = Int16Array.from({ length: 4000 * seconds }, (_, i) =>
    midi.reduce((sum, note) => {
      const hz = 440 * 2 ** ((note - 69) / 12);
      return sum + [1, 2, 3].reduce((all, k) => all + (2000 / k) * Math.sin((2 * Math.PI * hz * k * i) / 4000), 0);
    }, 0),
  );
  return new Uint8Array(samples.buffer);
}
const heard = (...chunks: Uint8Array[]) => {
  const meter = keyMeter();
  chunks.forEach(meter.add);
  return meter.key();
};
// i, iv and v of A minor (8A), then I, IV and V of E flat major (5B).
const minor = [chord([45, 57, 60, 64], 6), chord([50, 57, 62, 65], 4), chord([52, 59, 62, 64], 4)];
const major = [chord([39, 58, 63, 67], 6), chord([44, 56, 60, 63], 4), chord([46, 58, 62, 65], 4)];

test("hears the key of a few chords, minor and major", () => {
  expect(heard(...minor)).toBe("8A");
  expect(heard(...major)).toBe("5B");
});

test("hears the same key however the audio is cut into chunks", () => {
  const audio = Buffer.concat(major);
  // An odd size, so every chunk ends halfway through a sample.
  expect(heard(...Array.from({ length: Math.ceil(audio.length / 3333) }, (_, i) => audio.subarray(i * 3333, (i + 1) * 3333)))).toBe("5B");
});

test("silence has no key, nor has less than it takes to hear one", () => {
  expect(heard(new Uint8Array(80_000))).toBeNull();
  expect(heard(chord([57], 1))).toBeNull();
});

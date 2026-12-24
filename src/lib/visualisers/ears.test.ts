import { expect, test } from "bun:test";

import { ears } from "./ears";

test("hears a tone where it is, as loud as an AnalyserNode does, however it is handed over", () => {
  const rate = 48000;
  const ear = ears();
  // 100 bins up, which is 1171.875 Hz, at half of full scale.
  const tone = Int16Array.from({ length: 9600 }, (_, i) => Math.round(16384 * Math.sin((2 * Math.PI * 100 * i) / 4096)));
  for (let at = 0; at < tone.length; at += 700) ear.hear(tone.subarray(at, at + 700), rate);
  expect(ear.context.currentTime).toBeCloseTo(0.2);

  const heard = new Float32Array(ear.frequencyBinCount);
  for (let i = 0; i < 20; i++) ear.getFloatFrequencyData(heard);
  expect(heard.indexOf(Math.max(...heard))).toBe(100);
  // Half scale is -6 dB, half of that is in the other half of the spectrum, and the window lets 0.42 through.
  expect(heard[100]).toBeCloseTo(20 * Math.log10(0.5 * 0.5 * 0.42), 1);
  expect(heard[300]).toBeLessThan(-90);

  const wave = new Float32Array(ear.fftSize);
  ear.getFloatTimeDomainData(wave);
  expect(wave.at(-1)).toBeCloseTo(tone.at(-1)! / 32768, 5);
});

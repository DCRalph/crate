import { describe, expect, test } from "bun:test";
import { drums, ranger } from "./listening";

const dt = 1 / 60;
const rate = 44100;

/** Eight seconds at 120 BPM: a kick on every beat over a bassline ducked by it and swelling back, as a club track sidechains it. */
function kicksOverBass() {
  const sound = new Float32Array(rate * 8);
  for (let i = 0; i < sound.length; i++) {
    const t = i / rate;
    const since = t % 0.5;
    // A kick: a thump falling from 150 Hz to 50 that dies away. The bass: 55 Hz, pushed down by the kick and recovering.
    const kick = Math.sin(2 * Math.PI * (50 * since + (100 / 30) * (1 - Math.exp(-since * 30)))) * Math.exp(-since * 12);
    const bass = Math.sin(2 * Math.PI * 55 * t) * (1 - 0.7 * Math.exp(-since * 8));
    sound[i] = 0.5 * kick + 0.22 * bass;
  }
  return sound;
}

describe("drums", () => {
  test("hears each kick on its beat, and not the bass swelling back between them", () => {
    const hear = drums(rate);
    const sound = kicksOverBass();
    const per = Math.round(rate * dt);
    const [onBeat, between] = [new Array(17).fill(0), new Array(17).fill(0)];
    for (let at = 0; at + per <= sound.length; at += per) {
      const { kick } = hear(sound.subarray(at, at + per));
      const time = (at + per) / rate;
      const beat = Math.floor(time * 2);
      const since = time - beat / 2;
      if (since < 0.06) onBeat[beat] = Math.max(onBeat[beat], kick);
      else if (since > 0.2) between[beat] = Math.max(between[beat], kick);
    }
    // From the second beat on, once it has heard how the track sits.
    expect(Math.min(...onBeat.slice(1, 16))).toBeGreaterThan(0.5);
    expect(Math.max(...between.slice(1, 16))).toBeLessThan(0.2);
  });

  test("hears nothing in silence", () => {
    const hear = drums(rate);
    let loudest = 0;
    for (let frame = 0; frame < 120; frame++) loudest = Math.max(loudest, ...Object.values(hear(new Float32Array(735))));
    expect(loudest).toBe(0);
  });
});

describe("ranger", () => {
  test("reads quiet and loud masters alike", () => {
    const [quiet, loud] = [ranger(4, 0.05), ranger(4, 0.05)];
    let [q, l] = [0, 0];
    for (let frame = 0; frame < 600; frame++) {
      const swing = Math.sin(frame * 0.05);
      q = quiet(0.2 + swing * 0.1, dt);
      l = loud(0.8 + swing * 0.1, dt);
    }
    expect(Math.abs(q - l)).toBeLessThan(0.01);
  });

  test("holds a steady value still", () => {
    const read = ranger(4, 0.1);
    const values = Array.from({ length: 300 }, (_, frame) => read(0.5 + Math.sin(frame) * 0.002, dt));
    expect(Math.max(...values.slice(100)) - Math.min(...values.slice(100))).toBeLessThan(0.05);
  });
});

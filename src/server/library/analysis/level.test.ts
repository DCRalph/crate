import { spawnSync } from "node:child_process";
import { expect, test } from "bun:test";

import { levelMeter, levelOutput } from "./level";

const frame = (lufs: number, peaks: number[]) =>
  [`frame:1 pts:4410 pts_time:0.1`, `lavfi.r128.M=-9.1`, `lavfi.r128.I=${lufs.toFixed(3)}`, `lavfi.r128.LRA=0.000`, ...peaks.map((peak, i) => `lavfi.r128.sample_peaks_ch${i}=${peak}`), ""].join("\n");

test("the last account is the track's, however the text is cut into chunks", () => {
  const text = Buffer.from(frame(-30, [0.1, 0.2]) + frame(-12.5, [0.4, 0.9]) + frame(-8.25, [0.97, 0.95]));
  const meter = levelMeter();
  for (let at = 0; at < text.length; at += 7) meter.add(text.subarray(at, at + 7));
  expect(meter.level).toEqual({ lufs: -8.25, peak: 0.97 });
});

test("silence has no loudness, and nothing said is not a measurement", () => {
  const meter = levelMeter();
  expect(meter.level).toBeNull();
  meter.add(Buffer.from(frame(-70, [0])));
  expect(meter.level).toEqual({ lufs: null, peak: 0 });
});

test.skipIf(!Bun.which("ffmpeg"))("ffmpeg takes the filter, and hears a tone turned down 12 dB as 12 LU quieter", () => {
  const measure = (volume: string) => {
    const { stdout } = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", `sine=f=1000:d=3,volume=${volume}`, ...levelOutput(1)]);
    const meter = levelMeter();
    meter.add(stdout);
    return meter.level!.lufs!;
  };
  expect(measure("0dB") - measure("-12dB")).toBeCloseTo(12, 1);
});

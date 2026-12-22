import { spawnSync } from "node:child_process";
import { describe, expect, test } from "bun:test";

import { findTraces, runKeeper } from "./encoder-trace";

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;

function ffmpeg(args: string[], input?: Buffer) {
  const { status, stdout, stderr } = spawnSync("ffmpeg", ["-v", "error", ...args, "pipe:1"], { input, maxBuffer: 1 << 27 });
  if (status !== 0) throw new Error(stderr.toString());
  return stdout;
}

/** Fifteen seconds of noise that falls away toward the top, as music does, as 16-bit WAV. */
const noise = () => ffmpeg(["-f", "lavfi", "-i", "anoisesrc=color=pink:amplitude=0.4:seed=7:sample_rate=44100:duration=15", "-c:a", "pcm_s16le", "-f", "wav"]);

/** Encodes and decodes it again to 16 bits, as a lossless file made from a lossy one is. */
const through = (...encoder: string[]) => ffmpeg(["-i", "pipe:0", "-c:a", "pcm_s16le", "-f", "wav"], ffmpeg(["-i", "pipe:0", ...encoder], noise()));

/** Feeds the keeper in awkward pieces, so runs are cut across them. */
function traces(wav: Buffer, seconds = 15) {
  const floats = new Float32Array(Uint8Array.from(ffmpeg(["-i", "pipe:0", "-ac", "1", "-t", String(seconds), "-f", "f32le"], wav)).buffer);
  const keeper = runKeeper();
  for (let at = 0; at < floats.length; at += 1001) keeper.add(floats.subarray(at, at + 1001));
  return findTraces([{ sampleRate: 44_100, runs: keeper.runs }]);
}

describe.skipIf(!hasFfmpeg)("an encoder's marks", () => {
  test("are found at the bitrates that leave no cutoff", () => {
    expect(traces(through("-c:a", "libmp3lame", "-q:a", "0", "-f", "mp3"))).toEqual(["mp3"]);
    expect(traces(through("-c:a", "aac", "-b:a", "256k", "-f", "adts"))).toEqual(["aac"]);
  });

  test("aren't found in audio that was never coded, cut off or not", () => {
    expect(traces(noise())).toEqual([]);
    expect(traces(ffmpeg(["-i", "pipe:0", "-af", "lowpass=f=16000:p=2,lowpass=f=16000:p=2", "-c:a", "pcm_s16le", "-f", "wav"], noise()))).toEqual([]);
  });

  test("aren't looked for in a few seconds", () => {
    expect(traces(through("-c:a", "libmp3lame", "-b:a", "128k", "-f", "mp3"), 5)).toEqual([]);
  });
});

import { describe, expect, test } from "bun:test";

import { qualityMeter, qualityVerdict, type Heard } from "./quality";

/** Float WAV as ffmpeg pipes it: a header, then interleaved 32-bit floats. */
function wav(channels: Float32Array[], sampleRate: number) {
  const frames = channels[0]!.length;
  const data = new Float32Array(frames * channels.length);
  for (let i = 0; i < frames; i++) for (let c = 0; c < channels.length; c++) data[i * channels.length + c] = channels[c]![i]!;
  const header = new DataView(new ArrayBuffer(44));
  const text = (at: number, value: string) => [...value].forEach((char, i) => header.setUint8(at + i, char.charCodeAt(0)));
  text(0, "RIFF");
  header.setUint32(4, 0xffffffff, true);
  text(8, "WAVE");
  text(12, "fmt ");
  header.setUint32(16, 16, true);
  header.setUint16(20, 3, true);
  header.setUint16(22, channels.length, true);
  header.setUint32(24, sampleRate, true);
  header.setUint32(28, sampleRate * 4 * channels.length, true);
  header.setUint16(32, 4 * channels.length, true);
  header.setUint16(34, 32, true);
  text(36, "data");
  header.setUint32(40, 0xffffffff, true);
  const bytes = new Uint8Array(44 + data.byteLength);
  bytes.set(new Uint8Array(header.buffer));
  bytes.set(new Uint8Array(data.buffer), 44);
  return bytes;
}

/** Three seconds of tones every 50 Hz up to `top`, softer as they rise, like music; rounded to `bits` when given. */
function music(sampleRate: number, top: number, bits?: number) {
  const samples = new Float32Array(sampleRate * 3);
  let phase = 1;
  for (let hz = 50; hz <= top; hz += 50) {
    phase = (phase * 7919) % 6.283;
    const level = 0.02 / Math.sqrt(hz / 50);
    const step = (2 * Math.PI * hz) / sampleRate;
    for (let i = 0; i < samples.length; i++) samples[i]! += level * Math.sin(phase + step * i);
  }
  if (bits) {
    const scale = 2 ** (bits - 1);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.round(samples[i]! * scale) / scale;
  }
  return samples;
}

/** Feeds the meter in awkward pieces, so headers and samples are cut across chunks. */
function hear(bytes: Uint8Array, piece = 1001) {
  const meter = qualityMeter();
  for (let at = 0; at < bytes.length; at += piece) meter.add(bytes.subarray(at, at + piece));
  return meter.heard;
}

describe("the meter", () => {
  test("hears where a lossy encoder cut the top off, and not where music just reaches the top", () => {
    const cut = hear(wav([music(44_100, 16_000, 16), music(44_100, 16_000, 16)], 44_100));
    expect(cut).toMatchObject({ sampleRate: 44_100, channels: 2, bits: 16 });
    expect(cut!.cutoff).toBeGreaterThanOrEqual(15_800);
    expect(cut!.cutoff).toBeLessThanOrEqual(16_300);
    expect(hear(wav([music(44_100, 22_000, 16)], 44_100))!.cutoff).toBeNull();
  });

  test("counts the bits that carry sound, whatever the file holds them in", () => {
    expect(hear(wav([music(44_100, 22_000, 24)], 44_100))!.bits).toBe(24);
    // Decoded lossy audio is floats: every bit.
    expect(hear(wav([music(44_100, 22_000)], 44_100))!.bits).toBe(32);
  });

  test("hears a 44.1 kHz recording resampled to 96 kHz", () => {
    const heard = hear(wav([music(96_000, 21_000, 24)], 96_000), 4096);
    expect(heard!.sampleRate).toBe(96_000);
    expect(heard!.cutoff).toBeGreaterThan(20_500);
    expect(heard!.cutoff).toBeLessThan(22_000);
  });

  test("has nothing to say before the header is whole", () => {
    expect(hear(wav([music(44_100, 1000)], 44_100).subarray(0, 30))).toBeNull();
  });
});

const heard = (over: Partial<Heard>): Heard => ({ sampleRate: 44_100, channels: 2, bits: 16, cutoff: null, ...over });

describe("the verdict", () => {
  test("a lossless file with an encoder's marks in it", () => {
    expect(qualityVerdict({ suffix: "flac", bitRate: 1000 }, heard({ cutoff: 16_100, traces: ["mp3"] }))).toMatchObject({ suspect: true, stamp: "Lossy", real: "Lossy, about 128 kbps" });
    // No cutoff at all, as LAME's V0 and AAC at 256 leave.
    expect(qualityVerdict({ suffix: "flac", bitRate: 1000 }, heard({ traces: ["mp3"] }))).toMatchObject({ suspect: true, stamp: "Lossy", real: "Lossy, from an MP3" });
    expect(qualityVerdict({ suffix: "aiff", bitRate: 1411 }, heard({ cutoff: 20_200, traces: ["aac"] }))).toMatchObject({ suspect: true, stamp: "Lossy", real: "Lossy, from an AAC" });
  });

  test("a cutoff with no marks proves nothing", () => {
    expect(qualityVerdict({ suffix: "flac", bitRate: 1000 }, heard({ cutoff: 16_100, traces: [] }))).toMatchObject({ suspect: false, stamp: "Unclear" });
    // A cliff above every MP3's is a resampler's, not an encoder's.
    expect(qualityVerdict({ suffix: "flac", bitRate: 1000 }, heard({ cutoff: 21_600, traces: [] }))).toMatchObject({ suspect: false, stamp: "Genuine", real: "Lossless, 16-bit, 44.1 kHz" });
  });

  test("a hi-res file that isn't", () => {
    expect(qualityVerdict({ suffix: "flac", bitRate: 3000 }, heard({ sampleRate: 96_000, bits: 24, cutoff: 21_500 }))).toMatchObject({
      suspect: true,
      real: "Lossless, 24-bit, 44.1 kHz",
    });
    expect(qualityVerdict({ suffix: "flac", bitRate: 2000 }, heard({ sampleRate: 96_000, bits: 16 })).suspect).toBe(true);
    // A WAV's bitrate says its bits: 24 claimed, 16 heard.
    expect(qualityVerdict({ suffix: "wav", bitRate: 2117 }, heard({ bits: 16 })).suspect).toBe(true);
    // A 32-bit float WAV of 24-bit audio is how studios export, not a lie.
    expect(qualityVerdict({ suffix: "wav", bitRate: 2822 }, heard({ bits: 24 })).suspect).toBe(false);
    expect(qualityVerdict({ suffix: "flac", bitRate: 1800 }, heard({ sampleRate: 48_000, bits: 24 }))).toMatchObject({ suspect: false, real: "Lossless, 24-bit, 48 kHz" });
  });

  test("a lossy file re-encoded at more than it was made at", () => {
    expect(qualityVerdict({ suffix: "mp3", bitRate: 320 }, heard({ bits: 32, cutoff: 16_500 }))).toMatchObject({ suspect: true, real: "About 128 kbps" });
    expect(qualityVerdict({ suffix: "mp3", bitRate: 320 }, heard({ bits: 32, cutoff: 20_200 })).suspect).toBe(false);
    expect(qualityVerdict({ suffix: "mp3", bitRate: 128 }, heard({ bits: 32, cutoff: 16_500 })).suspect).toBe(false);
    expect(qualityVerdict({ suffix: "m4a", bitRate: 256 }, heard({ bits: 32 })).suspect).toBe(false);
  });

  test("a lossy file made from another kind", () => {
    expect(qualityVerdict({ suffix: "m4a", bitRate: 256 }, heard({ bits: 32, traces: ["mp3", "aac"] }))).toMatchObject({ suspect: true, stamp: "Re-encoded", real: "Made from an MP3" });
    // Its own encoder's marks are no news.
    expect(qualityVerdict({ suffix: "mp3", bitRate: 320 }, heard({ bits: 32, traces: ["mp3"] })).suspect).toBe(false);
  });
});

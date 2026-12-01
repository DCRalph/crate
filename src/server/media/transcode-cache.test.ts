import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, expect, mock, test } from "bun:test";

const dataDir = await mkdtemp(path.join(tmpdir(), "crate-transcodes-"));
void mock.module("server-only", () => ({}));
void mock.module("~/env", () => ({ env: { DATA_DIR: dataDir, TRANSCODE_CACHE_MB: 1024 } }));
const { keptName, keptTranscode, overLimit } = await import("./transcode-cache");
const { transcodeArgs } = await import("./transcode");

afterAll(() => rm(dataDir, { recursive: true, force: true }));

test("the least recently used conversions go until the rest fit", () => {
  const kept = [
    { name: "new", size: 40, mtimeMs: 3 },
    { name: "old", size: 40, mtimeMs: 1 },
    { name: "middle", size: 40, mtimeMs: 2 },
  ];
  expect(overLimit(kept, 120)).toEqual([]);
  expect(overLimit(kept, 100)).toEqual(["old"]);
  expect(overLimit(kept, 40)).toEqual(["old", "middle"]);
  // The newest stays, even alone over the limit: it may be on its way to someone.
  expect(overLimit(kept, 0)).toEqual(["old", "middle"]);
});

test("a changed file, or another quality, is another conversion", () => {
  const file = { id: 7, relPath: "a.flac", size: 1000, mtimeMs: 1700000000000.4 };
  const name = keptName(file, { format: "m4a", bitRate: 256 });
  expect(name).toBe("7-1000-1700000000000-256.m4a");
  expect(keptName({ ...file, mtimeMs: 1700000009999 }, { format: "m4a", bitRate: 256 })).not.toBe(name);
  expect(keptName(file, { format: "m4a", bitRate: 128 })).not.toBe(name);
});

test("m4a is written to a file, with its index at the front", () => {
  const args = transcodeArgs("/music/a.flac", { format: "m4a", bitRate: 256, output: "/cache/a.part" });
  expect(args.join(" ")).toContain("-b:a 256k -c:a aac");
  expect(args.join(" ")).toContain("-movflags +faststart -f ipod /cache/a.part");
});

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;

test.skipIf(!hasFfmpeg)("a track is converted once, and asked for again it comes from the disk", async () => {
  const input = path.join(dataDir, "tone.wav");
  expect(spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=4", "-ac", "2", input]).status).toBe(0);
  let converted = 0;
  const source = {
    ffmpegInput: async () => {
      converted++;
      return { input };
    },
  } as unknown as Parameters<typeof keptTranscode>[1];
  const file = { id: 1, relPath: "tone.wav", size: 1, mtimeMs: 1 };
  const wanted = { format: "m4a" as const, bitRate: 128 };

  // Two at once share one conversion.
  const [first, second] = await Promise.all([keptTranscode(file, source, wanted), keptTranscode(file, source, wanted)]);
  expect(first).toBe(second);
  expect(converted).toBe(1);
  expect(await keptTranscode(file, source, wanted)).toBe(first);
  expect(converted).toBe(1);

  const probe = spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name:format=format_name,duration", "-of", "json", first]);
  const info = JSON.parse(probe.stdout.toString()) as { streams: { codec_name: string }[]; format: { format_name: string; duration: string } };
  expect(info.streams[0]?.codec_name).toBe("aac");
  expect(info.format.format_name).toContain("mp4");
  expect(Number(info.format.duration)).toBeCloseTo(4, 0);
  expect((await stat(first)).size).toBeGreaterThan(0);
  // Nothing half-written is left beside it.
  expect((await readdir(path.dirname(first))).filter((name) => name.endsWith(".part"))).toEqual([]);
});

test.skipIf(!hasFfmpeg)("a conversion that fails leaves nothing behind and can be tried again", async () => {
  const source = { ffmpegInput: async () => ({ input: path.join(dataDir, "missing.wav") }) } as unknown as Parameters<typeof keptTranscode>[1];
  const file = { id: 2, relPath: "missing.wav", size: 1, mtimeMs: 1 };
  await expect(keptTranscode(file, source, { format: "m4a", bitRate: 128 })).rejects.toThrow(/ffmpeg exited/);
  expect((await readdir(path.join(dataDir, "transcodes"))).filter((name) => name.startsWith("2-"))).toEqual([]);
});

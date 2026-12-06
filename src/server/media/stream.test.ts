import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, expect, mock, test } from "bun:test";

const dir = await mkdtemp(path.join(tmpdir(), "crate-stream-"));
void mock.module("server-only", () => ({}));
void mock.module("~/env", () => ({ env: { DATA_DIR: dir, TRANSCODE_CACHE_MB: 1024 } }));
const { transcodeResponse } = await import("./stream");

afterAll(() => rm(dir, { recursive: true, force: true }));

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;
const request = () => new Request("http://localhost/api/stream/1");

test.skipIf(!hasFfmpeg)("a conversion is sent once audio is coming", async () => {
  const input = path.join(dir, "tone.aiff");
  expect(spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=2", input]).status).toBe(0);
  const response = await transcodeResponse(request(), input, { format: "mp3", bitRate: 128 });
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("audio/mpeg");
  expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(10_000);
});

// An empty 200 is what a browser can only call a track it can't play, and then it skips it.
test.skipIf(!hasFfmpeg)("a file ffmpeg can't read is an error, not an empty stream", async () => {
  const input = path.join(dir, "broken.aiff");
  await writeFile(input, "not audio at all");
  const response = await transcodeResponse(request(), input, { format: "mp3", bitRate: 128 });
  expect(response.status).toBe(502);
  expect(await response.text()).toContain("Couldn't convert this track.");
});

import "server-only";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readdir, rename, rm, stat, utimes } from "node:fs/promises";
import path from "node:path";

import { env } from "~/env";
import type { LibrarySource } from "~/server/storage";
import { ffmpegCommand, FfmpegMissingError } from "./ffmpeg";
import { fileResponse, transcodeResponse } from "./stream";
import { transcodeArgs, transcodeFormats, type Conversion } from "./transcode";

// Conversions made into files rather than streamed (`m4a`, see
// `transcodeFormats`, and every format for Subsonic apps, which need its
// length) are kept under DATA_DIR/transcodes, so a track asked for again at the same quality (played twice, downloaded to a second phone)
// is sent straight from the disk, with ranges for seeking. The oldest are
// removed once they take more than TRANSCODE_CACHE_MB. Safe to delete.

const cacheDir = () => path.resolve(env.DATA_DIR, "transcodes");
/** A half-written file older than this was left by a server that stopped mid-way. */
const STALE_PART_MS = 60 * 60_000;

type TrackFile = { id: number; relPath: string; size: number; mtimeMs: number };
type Kept = { name: string; size: number; mtimeMs: number };

/** The kept file's name. It names the file's size and time too, so a changed file is converted again. */
export const keptName = (file: TrackFile, wanted: Conversion) =>
  `${file.id}-${file.size}-${Math.round(file.mtimeMs)}-${wanted.copy ? "copy" : (wanted.bitRate ?? "lossless")}.${wanted.format}`;

/**
 * The kept files to remove, least recently used first, until what is left
 * fits in `limitBytes`. The most recently used always stays: it is the one
 * just made or asked for, and may not have been sent yet.
 */
export function overLimit(kept: Kept[], limitBytes: number) {
  let total = kept.reduce((sum, file) => sum + file.size, 0);
  const gone: string[] = [];
  for (const file of [...kept].sort((a, b) => a.mtimeMs - b.mtimeMs).slice(0, -1)) {
    if (total <= limitBytes) break;
    total -= file.size;
    gone.push(file.name);
  }
  return gone;
}

/** Conversions under way, by kept name, so two requests for the same one share it. */
const making = new Map<string, Promise<string>>();
let pruning = false;
/** A conversion finished while a prune was under way, after it had looked: look again once it ends. */
let pruneAgain = false;

/**
 * The path of `file` converted to `wanted`: the kept one when there is one,
 * otherwise made now. It is written beside its final name and moved there
 * once whole, so a half-made file is never served. A request that gives up
 * doesn't stop it: someone is likely to ask again (the next play, the next
 * phone), and it takes seconds.
 */
export function keptTranscode(file: TrackFile, source: LibrarySource, wanted: Conversion): Promise<string> {
  const name = keptName(file, wanted);
  const underway = making.get(name);
  if (underway) return underway;

  const target = path.join(cacheDir(), name);
  const work = (async () => {
    const found = await stat(target).catch(() => null);
    if (found?.isFile()) {
      // Marked as used, so it is the last to go.
      const now = new Date();
      await utimes(target, now, now).catch(() => undefined);
      return target;
    }
    await mkdir(cacheDir(), { recursive: true });
    const part = `${target}.${randomUUID()}.part`;
    try {
      const { input, preInputArgs } = await source.ffmpegInput(file.relPath);
      await run(transcodeArgs(input, { ...wanted, preInputArgs, output: part }));
      await rename(part, target);
    } catch (error) {
      await rm(part, { force: true });
      throw error;
    }
    void prune();
    return target;
  })().finally(() => making.delete(name));

  making.set(name, work);
  return work;
}

async function run(args: string[]) {
  const command = await ffmpegCommand();
  return new Promise<void>((resolve, reject) => {
    const ffmpeg = spawn(command, ["-y", ...args], { stdio: ["ignore", "ignore", "pipe"] });
    let said = "";
    ffmpeg.stderr.on("data", (piece: Buffer) => {
      said = (said + piece.toString()).slice(-2000);
    });
    ffmpeg.on("error", reject);
    ffmpeg.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited with ${code}: ${said.trim()}`))));
  });
}

/** Removes the least recently used conversions while they take more than the limit, and anything a stopped server left half-written. */
async function prune(): Promise<void> {
  if (pruning) {
    pruneAgain = true;
    return;
  }
  pruning = true;
  pruneAgain = false;
  try {
    const dir = cacheDir();
    const kept: Kept[] = [];
    for (const name of await readdir(dir)) {
      const info = await stat(path.join(dir, name)).catch(() => null);
      if (!info?.isFile()) continue;
      if (!name.endsWith(".part")) kept.push({ name, size: info.size, mtimeMs: info.mtimeMs });
      else if (Date.now() - info.mtimeMs > STALE_PART_MS) await rm(path.join(dir, name), { force: true });
    }
    for (const name of overLimit(kept, env.TRANSCODE_CACHE_MB * 1024 * 1024)) await rm(path.join(dir, name), { force: true });
  } catch (error) {
    console.error("[transcode] pruning the kept conversions failed:", error);
  } finally {
    pruning = false;
  }
  if (pruneAgain) return prune();
}

/** The answer when a kept conversion couldn't be made: 503 when there is no ffmpeg at all, which is the server's to fix. */
export function conversionFailed(error: Error) {
  return error instanceof FfmpegMissingError
    ? new Response(error.message, { status: 503 })
    : new Response("Couldn't convert this track.", { status: 502 });
}

/**
 * A track converted to `wanted` for the website, the app or a Subsonic
 * client. From `offsetSeconds` in it is streamed from ffmpeg as it is made. A
 * whole track is sent from its kept file, which has a length and seeks by
 * range, when the format is made into files or the client can wait for one:
 * up to `waitMs`, for any other format. One that takes longer (an hour's mix)
 * is streamed, and kept for next time.
 */
export async function convertedResponse(
  request: Request,
  file: TrackFile,
  source: LibrarySource,
  wanted: Conversion,
  { offsetSeconds, waitMs = 0 }: { offsetSeconds?: number; waitMs?: number } = {},
) {
  const format = transcodeFormats[wanted.format];
  if (!offsetSeconds && format.toFile) {
    const kept = await keptTranscode(file, source, wanted).catch((error: unknown) => {
      console.error("[transcode] converting failed:", error);
      return error instanceof Error ? error : new Error(String(error));
    });
    return kept instanceof Error ? conversionFailed(kept) : fileResponse(request, kept, format.contentType);
  }
  if (!offsetSeconds && waitMs) {
    const kept = await Promise.race([
      // One that fails is tried again as a stream, which says why.
      keptTranscode(file, source, wanted).catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), waitMs).unref()),
    ]);
    if (kept) return fileResponse(request, kept, format.contentType);
  }
  // Answered without starting a conversion nobody would read.
  if (request.method === "HEAD") return new Response(null, { headers: { "Content-Type": format.contentType, "Accept-Ranges": "none" } });
  const { input, preInputArgs } = await source.ffmpegInput(file.relPath);
  return transcodeResponse(request, input, { ...wanted, offsetSeconds, preInputArgs });
}

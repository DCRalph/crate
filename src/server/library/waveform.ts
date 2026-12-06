import "server-only";
import { spawn } from "node:child_process";
import { and, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";

import { inScope, type Scope } from "~/server/access";
import { db } from "~/server/db";
import { track, trackWaveform } from "~/server/db/app-schema";
import { ffmpegCommand, findFfmpeg } from "~/server/media/ffmpeg";
import { getLibrarySource, type LibrarySource } from "~/server/storage";
import { downsample, loudnessMeter, thumbBuckets, toPeaks, waveformSampleRate, waveformSlices } from "./peaks";

type FileRow = { id: number; path: string; relPath: string; size: number; mtimeMs: number };

/** How long a stored waveform is: base64 of one byte a slice. One of another length was drawn at a different detail. */
const storedLength = 4 * Math.ceil(waveformSlices / 3);

/** Whether a track (joined to its waveform, if any) still has to be analysed: never drawn, drawn of an older file, failed, or drawn at another detail. */
export const unanalysed = or(
  isNull(trackWaveform.trackId),
  ne(trackWaveform.size, track.size),
  ne(trackWaveform.mtimeMs, track.mtimeMs),
  sql`length(${trackWaveform.peaks}) <> ${storedLength}`,
);

/** Failed tries after which scans leave a file alone, until it changes or a full rescan. */
const maxFailures = 3;

/** Files read at once. Each is an ffmpeg decoding as fast as it can. */
const readers = 4;

/** How long a decode may go without any audio coming out before it is given up on: a read from a share that stalled. */
const stallMs = 60_000;

/** Decodes a file and measures it. Fails when the file can't be opened, ffmpeg stops short of a clean finish, or the read stalls. */
async function readPeaks(command: string, source: LibrarySource, relPath: string) {
  const target = await source.ffmpegInput(relPath);
  return new Promise<Uint8Array>((resolve, reject) => {
    const ffmpeg = spawn(
      command,
      ["-v", "error", ...(target.preInputArgs ?? []), "-i", target.input, "-map", "0:a:0", "-ac", "1", "-ar", String(waveformSampleRate), "-f", "s16le", "-"],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let stalled = false;
    let stall: ReturnType<typeof setTimeout> | undefined;
    const waitForAudio = () => {
      clearTimeout(stall);
      stall = setTimeout(() => {
        stalled = true;
        ffmpeg.kill("SIGKILL");
      }, stallMs);
    };
    waitForAudio();
    const meter = loudnessMeter();
    // What ffmpeg said, for the log. It can repeat its input, which for S3 is a signed URL carrying credentials,
    // so addresses are taken out. The start is kept, not the end, so an address is never cut off before its scheme.
    let said = "";
    ffmpeg.stdout.on("data", (chunk: Uint8Array) => {
      waitForAudio();
      meter.add(chunk);
    });
    ffmpeg.stderr.on("data", (chunk: Buffer) => (said = (said + chunk.toString()).slice(0, 2000)));
    ffmpeg.on("error", (error) => {
      clearTimeout(stall);
      reject(error);
    });
    ffmpeg.on("close", (code) => {
      clearTimeout(stall);
      if (stalled) return reject(new Error(`No audio came out for ${stallMs / 1000}s, so it was stopped. Is the library reachable?`));
      // An error partway leaves a waveform of part of the track, which would be kept as if it were all of it.
      if (code !== 0) reject(new Error(`ffmpeg exited with ${code ?? "a signal"}. ${said.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "<input>").trim().slice(-300)}`));
      else if (!meter.windows.length) reject(new Error("No audio was decoded."));
      else resolve(toPeaks(meter.windows));
    });
  });
}

/**
 * Works out one track's waveform and keeps it. When the file can't be read a
 * failure is counted against it instead, from one again if the file has
 * changed since the last try.
 */
async function draw(command: string, source: LibrarySource, file: FileRow) {
  const peaks = await readPeaks(command, source, file.relPath).catch((error: unknown) => {
    console.warn(`[waveform] could not draw ${file.path}:`, error instanceof Error ? error.message : error);
    return null;
  });
  const values = peaks
    ? { peaks: Buffer.from(peaks).toString("base64"), size: file.size, mtimeMs: file.mtimeMs, failures: 0, failedAt: null }
    : { peaks: "", size: file.size, mtimeMs: file.mtimeMs, failures: 1, failedAt: new Date() };
  const sameFile = sql`${trackWaveform.size} = excluded.size and ${trackWaveform.mtimeMs} = excluded.mtime_ms`;
  await db
    .insert(trackWaveform)
    .values({ trackId: file.id, ...values })
    .onConflictDoUpdate({
      target: trackWaveform.trackId,
      set: peaks ? values : { ...values, failures: sql`case when ${sameFile} then ${trackWaveform.failures} + 1 else 1 end` },
      // A failure never replaces a waveform another draw of the same file has just kept (a scan and a first play can overlap).
      setWhere: peaks ? undefined : sql`not (${sameFile} and length(${trackWaveform.peaks}) = ${storedLength})`,
    });
  return peaks;
}

/**
 * Draws the waveform of every track in a library that doesn't have one,
 * whose file has changed since it was drawn, or whose waveform was drawn at
 * another level of detail. One that failed is tried again by later scans, up
 * to `maxFailures` times, and by every full rescan or analysis (`full`). Run
 * at the end of a scan, so a track has its waveform from the moment it is
 * imported, and by Analyse tracks. `stopped` is asked before each file, and
 * once it says so no more are started. Returns how many it had to do, how
 * many of those it did, and how many of those failed.
 */
export async function drawWaveforms(
  libraryId: number,
  options: { full: boolean; onProgress: (done: number, total: number) => void; stopped: () => boolean },
) {
  const source = await getLibrarySource(libraryId);
  if (!source) throw new Error("The library can't be reached.");
  const command = await ffmpegCommand();
  const missing = await db
    .select({ id: track.id, path: track.path, relPath: track.relPath, size: track.size, mtimeMs: track.mtimeMs })
    .from(track)
    .leftJoin(trackWaveform, eq(trackWaveform.trackId, track.id))
    .where(
      and(
        eq(track.libraryId, libraryId),
        or(
          isNull(trackWaveform.trackId),
          ne(trackWaveform.size, track.size),
          ne(trackWaveform.mtimeMs, track.mtimeMs),
          // Empty is a file that failed.
          and(sql`length(${trackWaveform.peaks}) <> ${storedLength}`, options.full ? undefined : lt(trackWaveform.failures, maxFailures)),
        ),
      ),
    );
  let next = 0;
  let done = 0;
  let failed = 0;
  options.onProgress(0, missing.length);
  await Promise.all(
    Array.from({ length: readers }, async () => {
      for (let file = missing[next++]; file && !options.stopped(); file = missing[next++]) {
        const peaks = await draw(command, source, file).catch((error: unknown) => {
          console.warn(`[waveform] could not keep ${file.path}:`, error);
          return null;
        });
        if (!peaks) failed++;
        options.onProgress(++done, missing.length);
      }
    }),
  );
  return { total: missing.length, done, failed };
}

/**
 * A track's waveform as numbers from 0 to 255, or null when its file couldn't
 * be read. One that hasn't been drawn yet (a scan still running) is drawn now;
 * one that failed waits for a scan to try it again.
 */
export async function waveformOf(trackId: number) {
  const [saved] = await db.select({ peaks: trackWaveform.peaks }).from(trackWaveform).where(eq(trackWaveform.trackId, trackId));
  if (saved) return saved.peaks ? [...Buffer.from(saved.peaks, "base64")] : null;
  const [file] = await db
    .select({ id: track.id, libraryId: track.libraryId, path: track.path, relPath: track.relPath, size: track.size, mtimeMs: track.mtimeMs })
    .from(track)
    .where(eq(track.id, trackId));
  if (!file) return null;
  const source = await getLibrarySource(file.libraryId);
  const ffmpeg = await findFfmpeg();
  // Without ffmpeg nothing is kept, so the track isn't counted as failed for it.
  const peaks = source && ffmpeg ? await draw(ffmpeg.command, source, file) : null;
  return peaks ? [...peaks] : null;
}

/**
 * The small waveform of each track asked for, `thumbBuckets` numbers from 0 to
 * 255, or null for one with no waveform yet or out of the scope's reach. It
 * reads only what scans stored and never decodes, so a page of rows costs one query.
 */
export async function waveformThumbs(scope: Scope, trackIds: number[]) {
  const thumbs: Record<number, number[] | null> = {};
  for (const id of trackIds) thumbs[id] = null;
  if (!trackIds.length) return thumbs;
  const rows = await db
    .select({ trackId: trackWaveform.trackId, peaks: trackWaveform.peaks })
    .from(trackWaveform)
    .innerJoin(track, eq(track.id, trackWaveform.trackId))
    .where(and(inArray(trackWaveform.trackId, trackIds), inScope(track.libraryId, scope)));
  for (const row of rows) if (row.peaks) thumbs[row.trackId] = downsample(Buffer.from(row.peaks, "base64"), thumbBuckets);
  return thumbs;
}

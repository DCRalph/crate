import "server-only";
import { spawn, type ChildProcess } from "node:child_process";
import { Worker } from "node:worker_threads";
import { and, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";

import { inScope, type Scope } from "~/server/access";
import { db } from "~/server/db";
import { track, trackWaveform } from "~/server/db/app-schema";
import { ffmpegCommand, findFfmpeg } from "~/server/media/ffmpeg";
import { getLibrarySource, type LibrarySource } from "~/server/storage";
import type { Camelot } from "~/lib/musical-key";
import type { Structure } from "~/lib/structure";
import { runKeeper, traceRates, type Codec, type Kept } from "./analysis/encoder-trace";
import { keyMeter } from "./analysis/key";
import { listen, modelReach, modelSampleRate } from "./analysis/music-model";
import { qualityMeter, type Heard } from "./analysis/quality";
import { downsample, loudnessMeter, lufsReader, thumbBuckets, toPeaks, waveformSampleRate, waveformSlices } from "./peaks";

type FileRow = { id: number; path: string; relPath: string; size: number; mtimeMs: number };

/** How long a stored waveform is: base64 of one byte a slice. One of another length was drawn at a different detail. */
const storedLength = 4 * Math.ceil(waveformSlices / 3);

/** What the music model can measure (`modelReach`): nothing, a beat grid, or a beat grid and its sections. */
type Reach = Awaited<ReturnType<typeof modelReach>>;

/**
 * Whether a drawn waveform still lacks what the model can now measure: any
 * structure, or with the section model, sections. A JSON null reads as SQL
 * null through `->>`, so one measured before there was a section model counts.
 */
const unheard = (reach: Reach) =>
  reach === "sections" ? sql`${trackWaveform.structure}->>'sections' is null` : reach === "grid" ? isNull(trackWaveform.structure) : undefined;

/** Whether a drawn waveform lacks its quality, or has one from before encoders' marks were looked for (`Heard.traces`). */
const unmeasured = sql`${trackWaveform.quality}->'traces' is null`;

/** Whether a drawn waveform lacks its key, and the file doesn't say what that is. */
const unkeyed = and(isNull(trackWaveform.key), isNull(track.tagKey));

/** Whether a drawn waveform is from before its track's loudness was measured. */
const unlevelled = sql`${trackWaveform.quality}->'loudness' is null`;

/**
 * Whether a track (joined to its waveform, if any) has to be read from the
 * start: never drawn, drawn of an older file, failed, drawn at another detail,
 * or drawn before its quality or its key was measured or an encoder's marks
 * were looked for. With the music model (`reach`), one it hasn't listened to
 * as well.
 */
const unread = (reach: Reach) =>
  or(
    isNull(trackWaveform.trackId),
    ne(trackWaveform.size, track.size),
    ne(trackWaveform.mtimeMs, track.mtimeMs),
    sql`length(${trackWaveform.peaks}) <> ${storedLength}`,
    unmeasured,
    unkeyed,
    unheard(reach),
  );

/** Whether a track still has to be analysed: read from the start, or only listened to for how loud it is (`level`). */
export const unanalysed = (reach: Reach) => or(unread(reach), unlevelled);

export { modelReach };

/** The most of a track measured for what its audio really holds. Its first minutes tell. */
const listenSeconds = 360;

/**
 * The most of a track the music model listens to. Its sections need all of
 * it; past this a long mix would hold a lot of audio (24 kHz floats: about
 * 70 MB for twelve minutes), so a mix's sections stop here.
 */
const modelSeconds = 12 * 60;

/** Failed tries after which scans leave a file alone, until it changes or a full rescan. */
const maxFailures = 3;

/** Files read at once. Each is an ffmpeg decoding as fast as it can. */
const readers = 4;

/** How long a decode may go without any audio coming out before it is given up on: a read from a share that stalled. */
const stallMs = 60_000;

/** Stops a decode that has gone `stallMs` without anything coming out. `heard` is called each time something does, and `over` at its end. */
function watchForStall(ffmpeg: ChildProcess) {
  let stalled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const heard = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      stalled = true;
      ffmpeg.kill("SIGKILL");
    }, stallMs);
  };
  heard();
  return {
    heard,
    over: () => clearTimeout(timer),
    get stalled() {
      return stalled;
    },
  };
}

/**
 * The ffmpeg output that says how loud a file is, on `pipe`, for `lufsReader`:
 * EBU R128, over all of it. A mono file is measured as it is heard, from both
 * speakers. The colon is escaped twice: for the filter, and for the list of them.
 */
const loudnessOutput = (pipe: number) => ["-map", "0:a:0", "-af", `ebur128=metadata=1:dualmono=true,ametadata=mode=print:key=lavfi.r128.I:file=pipe\\\\:${pipe}`, "-f", "null", "-"];

/** What one decode of a file gives: its waveform, its key (null when it holds no notes), what its audio really holds, and with the model, its structure (null when not measured). */
type Reading = { peaks: Uint8Array; key: Camelot | null; quality: Heard; structure: Structure | null };

/**
 * Decodes a file once and measures it: its waveform and its key; the first minutes as
 * they are, as floats on a second pipe, for what the audio really holds
 * (`qualityMeter`); the same minutes in mono at each of `traceRates`, for the
 * marks of an encoder; given `modelRate` (the model's sample rate) up to
 * `modelSeconds` at that rate, for the music model; and on the last pipe how
 * loud all of it is. Fails when the file can't be opened, ffmpeg stops short of a clean finish, or the read stalls.
 */
async function readFile(command: string, source: LibrarySource, relPath: string, modelRate: number | null) {
  const target = await source.ffmpegInput(relPath);
  const qualityOutput = ["-map", "0:a:0", "-t", String(listenSeconds), "-c:a", "pcm_f32le", "-f", "wav", "pipe:3"];
  const traceOutputs = traceRates.flatMap((rate, i) => ["-map", "0:a:0", "-ac", "1", "-ar", String(rate), "-t", String(listenSeconds), "-f", "f32le", `pipe:${4 + i}`]);
  const modelOutput = modelRate ? ["-map", "0:a:0", "-ac", "1", "-ar", String(modelRate), "-t", String(modelSeconds), "-f", "f32le", "pipe:6"] : [];
  const audio = await new Promise<{ peaks: Uint8Array; key: Camelot | null; quality: Heard; kept: Kept[]; samples: Buffer[] }>((resolve, reject) => {
    const ffmpeg = spawn(
      command,
      [
        "-v", "error", ...(target.preInputArgs ?? []), "-i", target.input,
        "-map", "0:a:0", "-ac", "1", "-ar", String(waveformSampleRate), "-f", "s16le", "pipe:1",
        ...qualityOutput,
        ...traceOutputs,
        ...modelOutput,
        ...loudnessOutput(7),
      ],
      { stdio: ["ignore", "pipe", "pipe", "pipe", "pipe", "pipe", "pipe", "pipe"] },
    );
    const { stdout, stderr } = ffmpeg;
    const [qualityPipe, tracePipe441, tracePipe48, modelPipe, loudnessPipe] = ffmpeg.stdio.slice(3);
    if (!stdout || !stderr || !qualityPipe || !tracePipe441 || !tracePipe48 || !modelPipe || !loudnessPipe) {
      ffmpeg.kill("SIGKILL");
      return reject(new Error("ffmpeg's pipes didn't open."));
    }
    const stall = watchForStall(ffmpeg);
    const lufs = lufsReader();
    const meter = loudnessMeter();
    const key = keyMeter();
    const quality = qualityMeter();
    const samples: Buffer[] = [];
    const keepers = [tracePipe441, tracePipe48].map((pipe) => {
      const keeper = runKeeper();
      const floats = floatReader();
      pipe.on("data", (chunk: Buffer) => {
        stall.heard();
        keeper.add(floats(chunk));
      });
      return keeper;
    });
    // What ffmpeg said, for the log. It can repeat its input, which for S3 is a signed URL carrying credentials,
    // so addresses are taken out. The start is kept, not the end, so an address is never cut off before its scheme.
    let said = "";
    stdout.on("data", (chunk: Uint8Array) => {
      stall.heard();
      meter.add(chunk);
      key.add(chunk);
    });
    qualityPipe.on("data", (chunk: Buffer) => {
      stall.heard();
      quality.add(chunk);
    });
    modelPipe.on("data", (chunk: Buffer) => {
      stall.heard();
      samples.push(chunk);
    });
    loudnessPipe.on("data", (chunk: Buffer) => {
      stall.heard();
      lufs.add(chunk);
    });
    stderr.on("data", (chunk: Buffer) => (said = (said + chunk.toString()).slice(0, 2000)));
    ffmpeg.on("error", (error) => {
      stall.over();
      reject(error);
    });
    ffmpeg.on("close", (code) => {
      stall.over();
      if (stall.stalled) return reject(new Error(`No audio came out for ${stallMs / 1000}s, so it was stopped. Is the library reachable?`));
      // An error partway leaves a waveform of part of the track, which would be kept as if it were all of it.
      if (code !== 0) reject(new Error(`ffmpeg exited with ${code ?? "a signal"}. ${said.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "<input>").trim().slice(-300)}`));
      else if (!meter.windows.length || !quality.heard) reject(new Error("No audio was decoded."));
      else {
        // A 44.1 kHz file is searched as it is; any other, brought to both rates an encoder would have worked at.
        const rates = quality.heard.sampleRate === traceRates[0] ? 1 : traceRates.length;
        const kept = keepers.slice(0, rates).map(({ runs }, i) => ({ sampleRate: traceRates[i]!, runs }));
        resolve({ peaks: toPeaks(meter.windows), key: key.key(), quality: { ...quality.heard, loudness: lufs.lufs }, kept, samples });
      }
    });
  });
  const [traces, structure] = await Promise.all([encoderTraces(audio.kept), modelRate ? hear(audio.samples) : null]);
  return { peaks: audio.peaks, key: audio.key, quality: { ...audio.quality, traces }, structure } satisfies Reading;
}

/** Reads a pipe of 32-bit floats, whose chunks can end partway through one. */
function floatReader() {
  let rest: Buffer = Buffer.alloc(0);
  return (chunk: Buffer) => {
    const bytes = rest.length ? Buffer.concat([rest, chunk]) : chunk;
    const whole = bytes.length - (bytes.length % 4);
    rest = Buffer.from(bytes.subarray(whole));
    // Copied, so the floats start aligned.
    return new Float32Array(Uint8Array.from(bytes.subarray(0, whole)).buffer);
  };
}

/** The encoders whose marks are in the audio (`findTraces`), looked for on a thread of its own. Undefined when that failed, so a later analysis tries again. */
async function encoderTraces(kept: Kept[]) {
  try {
    return await new Promise<Codec[]>((resolve, reject) => {
      const worker = new Worker(new URL("./analysis/encoder-trace-worker.ts", import.meta.url));
      worker.postMessage(kept);
      worker.once("message", resolve);
      worker.once("error", reject);
      worker.once("exit", (code) => reject(new Error(`The thread stopped early (${code}).`)));
    });
  } catch (error) {
    console.warn("[waveform] couldn't look for an encoder's marks:", error);
    return undefined;
  }
}

/** What the model hears in its audio. Null when it couldn't be measured, so a later analysis tries again. */
async function hear(chunks: Buffer[]) {
  const bytes = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  // Copied rather than viewed: a Float32Array needs its start aligned to 4 bytes.
  const samples = new Float32Array(Math.floor(bytes / 4));
  const view = new Uint8Array(samples.buffer);
  let at = 0;
  for (const chunk of chunks) {
    view.set(chunk.subarray(0, view.length - at), at);
    at += chunk.length;
  }
  try {
    return await listen(samples);
  } catch (error) {
    console.warn("[waveform] the music model couldn't listen:", error);
    return null;
  }
}

/**
 * Works out one track's waveform and keeps it. When the file can't be read a
 * failure is counted against it instead, from one again if the file has
 * changed since the last try.
 */
async function draw(command: string, source: LibrarySource, file: FileRow) {
  const reading = await readFile(command, source, file.relPath, await modelSampleRate()).catch((error: unknown) => {
    console.warn(`[waveform] could not draw ${file.path}:`, error instanceof Error ? error.message : error);
    return null;
  });
  const peaks = reading?.peaks;
  const values = reading
    ? {
        peaks: Buffer.from(reading.peaks).toString("base64"),
        bpm: reading.structure?.bpm ?? null,
        key: reading.key ?? ("" as const),
        quality: reading.quality,
        structure: reading.structure,
        size: file.size,
        mtimeMs: file.mtimeMs,
        failures: 0,
        failedAt: null,
      }
    : { peaks: "", bpm: null, key: null, quality: null, structure: null, size: file.size, mtimeMs: file.mtimeMs, failures: 1, failedAt: new Date() };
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
 * Listens to how loud one track is and keeps that with the rest of its
 * analysis, which it leaves as it is. For a track analysed before loudness was
 * measured: seconds of work, where `draw` has the music model listen all over
 * again. Returns whether it could.
 */
async function level(command: string, source: LibrarySource, file: FileRow) {
  const target = await source.ffmpegInput(file.relPath);
  const lufs = lufsReader();
  const isRead = await new Promise<boolean>((resolve) => {
    const ffmpeg = spawn(command, ["-v", "error", ...(target.preInputArgs ?? []), "-i", target.input, ...loudnessOutput(1)], { stdio: ["ignore", "pipe", "ignore"] });
    const stall = watchForStall(ffmpeg);
    ffmpeg.stdout.on("data", (chunk: Buffer) => {
      stall.heard();
      lufs.add(chunk);
    });
    const over = (code: number | null) => {
      stall.over();
      resolve(code === 0);
    };
    ffmpeg.on("error", () => over(null));
    ffmpeg.on("close", over);
  });
  if (!isRead) {
    console.warn(`[waveform] could not measure how loud ${file.path} is.`);
    return false;
  }
  await db
    .update(trackWaveform)
    .set({ quality: sql`${trackWaveform.quality} || ${JSON.stringify({ loudness: lufs.lufs })}::jsonb` })
    .where(and(eq(trackWaveform.trackId, file.id), eq(trackWaveform.size, file.size), eq(trackWaveform.mtimeMs, file.mtimeMs)));
  return true;
}

/**
 * Draws the waveform of every track in a library that doesn't have one,
 * whose file has changed since it was drawn, or whose waveform was drawn at
 * another level of detail, measuring its key and what its audio really holds as
 * it goes, and with the music model its beat grid, tempo and sections (one drawn
 * before any of those could be measured is read again for it). One that only
 * lacks how loud it is is listened to for that alone (`level`). One that failed is tried again by later scans, up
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
  const reach = await modelReach();
  const missing = await db
    .select({ id: track.id, path: track.path, relPath: track.relPath, size: track.size, mtimeMs: track.mtimeMs, isRead: sql<boolean>`not (${unread(reach)})` })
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
          // Drawn before its quality was measured, or an encoder's marks were looked for.
          and(unmeasured, sql`length(${trackWaveform.peaks}) = ${storedLength}`),
          // Drawn before its key was listened for, and the file doesn't say.
          and(unkeyed, sql`length(${trackWaveform.peaks}) = ${storedLength}`),
          // Drawn before its loudness was measured.
          and(unlevelled, sql`length(${trackWaveform.peaks}) = ${storedLength}`),
          // Drawn before the model was there to listen, or before it could name sections.
          reach ? and(unheard(reach), sql`length(${trackWaveform.peaks}) = ${storedLength}`) : undefined,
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
        const isDone = await (file.isRead ? level : draw)(command, source, file).catch((error: unknown) => {
          console.warn(`[waveform] could not keep ${file.path}:`, error);
          return null;
        });
        if (!isDone) failed++;
        options.onProgress(++done, missing.length);
      }
    }),
  );
  return { total: missing.length, done, failed };
}

/** The file behind a track, as `draw` reads it, with its library. */
async function fileOf(trackId: number) {
  const [file] = await db
    .select({ id: track.id, libraryId: track.libraryId, path: track.path, relPath: track.relPath, size: track.size, mtimeMs: track.mtimeMs })
    .from(track)
    .where(eq(track.id, trackId));
  return file;
}

/**
 * Analyses one track again now, whatever it already holds: its waveform,
 * what its audio really holds, and with the model its structure. For an admin
 * who doubts what a track shows. Returns what stopped it, or null once it is
 * kept. A failed read keeps the analysis it had.
 */
export async function analyseTrack(trackId: number) {
  const file = await fileOf(trackId);
  if (!file) return "Track not found.";
  const [source, ffmpeg] = await Promise.all([getLibrarySource(file.libraryId), findFfmpeg()]);
  if (!source) return "Its library can't be reached.";
  if (!ffmpeg) return "The server has no ffmpeg to analyse with.";
  return (await draw(ffmpeg.command, source, file)) ? null : "Its file couldn't be read.";
}

/**
 * A track's waveform as numbers from 0 to 255, or null when its file couldn't
 * be read. One that hasn't been drawn yet (a scan still running) is drawn now;
 * one that failed waits for a scan to try it again.
 */
export async function waveformOf(trackId: number) {
  const [saved] = await db.select({ peaks: trackWaveform.peaks }).from(trackWaveform).where(eq(trackWaveform.trackId, trackId));
  if (saved) return saved.peaks ? [...Buffer.from(saved.peaks, "base64")] : null;
  const file = await fileOf(trackId);
  if (!file) return null;
  const source = await getLibrarySource(file.libraryId);
  const ffmpeg = await findFfmpeg();
  // Without ffmpeg nothing is kept, so the track isn't counted as failed for it.
  const peaks = source && ffmpeg ? await draw(ffmpeg.command, source, file) : null;
  return peaks ? [...peaks] : null;
}

/** The longest track drawn beat by beat, in seconds. Anything longer is a recorded set, and slow to decode while someone waits. */
const detailSeconds = 20 * 60;

/**
 * A track's loudness 50 times a second, as base64 of one byte each from 0 to
 * 255: fine enough to see its beats, for the Mix view. Decoded when asked for
 * and not kept, which takes about a second. Null when it can't be read.
 */
export async function waveformDetail(trackId: number, duration: number) {
  const file = duration > detailSeconds ? undefined : await fileOf(trackId);
  const [source, ffmpeg] = file ? await Promise.all([getLibrarySource(file.libraryId), findFfmpeg()]) : [];
  if (!file || !source || !ffmpeg) return null;
  const target = await source.ffmpegInput(file.relPath);
  const meter = loudnessMeter();
  const code = await new Promise<number | null>((resolve) => {
    const decode = spawn(
      ffmpeg.command,
      ["-v", "error", ...(target.preInputArgs ?? []), "-i", target.input, "-map", "0:a:0", "-ac", "1", "-ar", String(waveformSampleRate), "-f", "s16le", "pipe:1"],
      // A share that has stalled would hold the page's request for ever.
      { stdio: ["ignore", "pipe", "ignore"], timeout: stallMs },
    );
    decode.stdout.on("data", (chunk: Uint8Array) => meter.add(chunk));
    decode.on("error", () => resolve(null));
    decode.on("close", resolve);
  });
  return code === 0 && meter.windows.length ? Buffer.from(toPeaks(meter.windows, meter.windows.length)).toString("base64") : null;
}

/** A track's structure as the music model heard it, or null when it hasn't listened (no model, or not analysed yet). Never decodes. */
export async function structureOf(trackId: number) {
  const [saved] = await db.select({ structure: trackWaveform.structure }).from(trackWaveform).where(eq(trackWaveform.trackId, trackId));
  return saved?.structure ?? null;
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

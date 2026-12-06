import "server-only";
import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";

import { FfmpegMissingError, findFfmpeg } from "./ffmpeg";
import { parseRange } from "./range";
import { transcodeArgs, transcodeFormats, type TranscodeFormat } from "./transcode";

// Node's web stream type and the DOM's differ only in their reader overloads.
const webStream = (stream: Readable) => Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>;

/** Sends a file, honouring `Range` so players can seek. `downloadName` makes it an attachment. */
export async function fileResponse(
  request: Request,
  filePath: string,
  contentType: string,
  options: { downloadName?: string; cacheControl?: string } = {},
): Promise<Response> {
  const info = await stat(filePath).catch(() => null);
  if (!info?.isFile()) return new Response("Not found", { status: 404 });

  const headers = new Headers({
    "Content-Type": contentType,
    "Accept-Ranges": "bytes",
    "Last-Modified": info.mtime.toUTCString(),
    "Cache-Control": options.cacheControl ?? "private, no-cache",
  });
  if (options.downloadName) {
    headers.set("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(options.downloadName)}`);
  }

  const range = parseRange(request.headers.get("range"), info.size);
  if (range === "unsatisfiable") {
    headers.set("Content-Range", `bytes */${info.size}`);
    return new Response(null, { status: 416, headers });
  }
  const { start, end } = range === "all" ? { start: 0, end: info.size - 1 } : range;
  headers.set("Content-Length", String(info.size === 0 ? 0 : end - start + 1));
  if (range !== "all") headers.set("Content-Range", `bytes ${start}-${end}/${info.size}`);
  const status = range === "all" ? 200 : 206;

  if (request.method === "HEAD" || info.size === 0) return new Response(null, { status, headers });
  return new Response(webStream(createReadStream(filePath, { start, end })), { status, headers });
}

/** How long a conversion may take to make its first audio before it is given up on. A stalled network share, usually. */
const FIRST_AUDIO_MS = 30_000;

/**
 * Starts converting a track and waits for its first audio. Resolves to
 * ffmpeg's output once there is some, or to why there is none: no ffmpeg, a
 * file ffmpeg can't read, or nothing within `FIRST_AUDIO_MS`. Waiting first
 * is what lets a failure be an error response instead of an empty one, which
 * a browser only reports as a track it can't play. `signal` stops it.
 */
export async function startConversion(
  input: string,
  options: { format: TranscodeFormat; bitRate: number; offsetSeconds?: number; preInputArgs?: string[] },
  signal: AbortSignal,
): Promise<{ ok: true; audio: Readable } | { ok: false; status: number; reason: string }> {
  const command = await findFfmpeg();
  if (!command) return { ok: false, status: 503, reason: new FfmpegMissingError().message };

  const ffmpeg = spawn(command.command, transcodeArgs(input, options), { stdio: ["ignore", "pipe", "pipe"] });
  const stop = () => ffmpeg.kill("SIGKILL");
  // The listener stopped or skipped: stop encoding the rest.
  signal.addEventListener("abort", stop);
  // What ffmpeg said, for the log. Addresses are taken out: for S3 the input is a signed URL carrying credentials.
  let said = "";
  ffmpeg.stderr.on("data", (chunk: Buffer) => (said = (said + chunk.toString()).slice(-2000)));
  const why = () => said.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "<input>").trim().slice(-300);
  ffmpeg.on("close", (code) => {
    signal.removeEventListener("abort", stop);
    if (code !== 0 && !signal.aborted) console.error(`[transcode] ffmpeg exited with ${code ?? "a signal"}: ${why()}`);
  });

  const started = await new Promise<boolean | "slow">((resolve) => {
    const timer = setTimeout(() => resolve("slow"), FIRST_AUDIO_MS);
    const settle = (value: boolean) => {
      clearTimeout(timer);
      resolve(value);
    };
    // Fires with audio waiting, or at the end with none.
    ffmpeg.stdout.once("readable", () => settle(ffmpeg.stdout.readableLength > 0));
    ffmpeg.once("error", () => settle(false));
  });
  if (started === true) return { ok: true, audio: ffmpeg.stdout };
  stop();
  if (started === "slow") return { ok: false, status: 504, reason: "The conversion didn't start in time. Is the library reachable?" };
  return { ok: false, status: 502, reason: `Couldn't convert this track. ${why()}`.trim() };
}

/**
 * Streams a track through ffmpeg at `bitRate` kbps. The length isn't known in
 * advance, so there is no seeking by range; clients pass `offsetSeconds` instead.
 */
export async function transcodeResponse(
  request: Request,
  input: string,
  options: { format: TranscodeFormat; bitRate: number; offsetSeconds?: number; preInputArgs?: string[] },
): Promise<Response> {
  const conversion = await startConversion(input, options, request.signal);
  if (!conversion.ok) return new Response(conversion.reason, { status: conversion.status });
  return new Response(webStream(conversion.audio), {
    headers: { "Content-Type": transcodeFormats[options.format].contentType, "Cache-Control": "private, no-cache", "Accept-Ranges": "none" },
  });
}

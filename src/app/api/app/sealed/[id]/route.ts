import { createReadStream } from "node:fs";
import { Readable } from "node:stream";

import { scopeFor } from "~/server/access";
import { callerOf } from "~/server/auth/caller";
import { findTrackFile } from "~/server/library/queries";
import { logAccess } from "~/server/logs";
import { seal, sealingKey } from "~/server/media/sealed";
import { startConversion } from "~/server/media/stream";
import { decideWebStream, parseWebStreamParams, transcodeFormats } from "~/server/media/transcode";
import { conversionFailed, keptTranscode } from "~/server/media/transcode-cache";
import { clientIp } from "~/server/request-origin";
import { openLibrarySource } from "~/server/storage";

/**
 * A track sealed for one device of the native app: GET /api/app/sealed/12 with
 * the device's token and, in `x-crate-key`, its public key. What comes back
 * can only be opened on that device. The app keeps it as it is for playing
 * offline, and plays streamed tracks from it too when asked to keep streams
 * encrypted. Being sealed, it is open to anyone who can stream the library:
 * the library's Download permission is for plain files. `q` and `f` ask for a
 * conversion, as they do for a stream, and the account's bitrate cap applies
 * either way. The app asks for `m4a`, which is made once and kept
 * (`transcode-cache.ts`).
 */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const startedAt = Date.now();
  const caller = await callerOf(request.headers);
  if (!caller?.viaApp) return new Response("Pair the app first.", { status: 401 });
  const key = sealingKey(request.headers.get("x-crate-key") ?? "");
  if (!key) return new Response("Send the device's key.", { status: 400 });

  const scope = await scopeFor(caller.principal);
  const id = Number((await ctx.params).id);
  const file = Number.isInteger(id) ? await findTrackFile(scope, id) : undefined;
  logAccess({
    api: "app",
    endpoint: "sealed",
    userId: scope.user.id,
    username: scope.user.username,
    client: caller.client,
    ip: clientIp(request.headers),
    userAgent: request.headers.get("user-agent"),
    ok: !!file,
    error: file ? undefined : "Not found.",
    trackId: file?.id,
    durationMs: Date.now() - startedAt,
  });
  if (!file) return new Response("Not found.", { status: 404 });

  const librarySource = openLibrarySource({
    id: file.libraryId,
    path: file.libraryPath,
    sourceType: file.sourceType,
    sourceConfig: file.sourceConfig,
  });
  const prefs = parseWebStreamParams(new URL(request.url).searchParams);
  // Anything the account's cap makes the server convert is converted to what the app plays best.
  const decision = decideWebStream(file, { ...prefs, format: prefs.format ?? "m4a" }, scope.maxBitRate);
  let source: Readable;
  if (decision.transcode && transcodeFormats[decision.format].toFile) {
    // Converted once and kept, so the next phone, or the next play, has it at once.
    const kept = await keptTranscode(file, librarySource, decision).catch((error: unknown) => {
      console.error("[transcode] converting failed:", error);
      return error instanceof Error ? error : new Error(String(error));
    });
    if (kept instanceof Error) return conversionFailed(kept);
    source = createReadStream(kept);
  } else if (decision.transcode) {
    const { input, preInputArgs } = await librarySource.ffmpegInput(file.relPath);
    // Stopped when the app stops the download.
    const conversion = await startConversion(input, { ...decision, preInputArgs }, request.signal);
    if (!conversion.ok) return new Response(conversion.reason, { status: conversion.status });
    source = conversion.audio;
  } else {
    source = await librarySource.openReadStream(file.relPath, request.signal);
  }

  const sealed = Readable.toWeb(Readable.from(seal(source, key))) as unknown as ReadableStream<Uint8Array>;
  return new Response(sealed, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Cache-Control": "private, no-store",
      // What the audio inside is, for the app to name the file it opens it into.
      "x-crate-suffix": decision.transcode ? decision.format : file.suffix,
    },
  });
}

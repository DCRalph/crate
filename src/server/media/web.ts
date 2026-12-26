import "server-only";

import { scopeFor, type Scope } from "~/server/access";
import { callerOf } from "~/server/auth/caller";
import { findTrackFile } from "~/server/library/queries";
import { logAccess } from "~/server/logs";
import { clientIp, outsidePlayer } from "~/server/request-origin";
import { openLibrarySource } from "~/server/storage";
import { decideWebStream, parseWebStreamParams, transcodeFormats } from "./transcode";
import { convertedResponse } from "./transcode-cache";

/** The scope of whoever a media request is from (the website, or a paired device of the native app), or null. */
export async function webScope(request: Request): Promise<Scope | null> {
  const caller = await callerOf(request.headers);
  return caller ? scopeFor(caller.principal) : null;
}

/**
 * Streams or downloads a track for the website or the native app, with the
 * same access rules and logging as the Subsonic API. A stream takes the player's `q` (kbps), `f`
 * (format) and `at` (seconds in) from the address. The player knows what its
 * browser plays, so a conversion it asks for is always made, and a file it
 * asks for as it is goes out that way unless it is over the user's cap, which
 * still wins. Where downloads are off, a stream is only sent to a player:
 * its address opened in a tab or fetched by a script is refused as a download.
 */
export async function webTrackResponse(request: Request, idParam: string, mode: "stream" | "download") {
  const startedAt = Date.now();
  const { offsetSeconds, carriesOn: seekedOn, ...prefs } = parseWebStreamParams(new URL(request.url).searchParams);
  const caller = await callerOf(request.headers);
  if (!caller) return new Response("Sign in first.", { status: 401 });
  const scope = await scopeFor(caller.principal);

  const id = Number(idParam);
  const file = Number.isInteger(id) ? await findTrackFile(scope, id) : undefined;
  const refused = !file
    ? { status: 404, message: "Not found." }
    : (mode === "download" || outsidePlayer(request.headers)) && !scope.downloadLibraryIds.has(file.libraryId)
      ? { status: 403, message: "Downloads are turned off for this library." }
      : null;

  // A seek is a new request for the same play (a range of the file, or the
  // stream again from `at`), so only the first one is logged. A play that
  // starts part way in (`start`) is a first one.
  const carriesOn = !!request.headers.get("range")?.match(/^bytes=[1-9]/) || (mode === "stream" && seekedOn);
  if (refused || !carriesOn) {
    logAccess({
      api: caller.viaApp ? "app" : "web",
      endpoint: mode,
      userId: scope.user.id,
      username: scope.user.username,
      client: caller.client,
      ip: clientIp(request.headers),
      userAgent: request.headers.get("user-agent"),
      ok: !refused,
      error: refused?.message,
      trackId: file?.id,
      durationMs: Date.now() - startedAt,
    });
  }
  if (refused || !file) return new Response(refused?.message, { status: refused?.status });

  const source = openLibrarySource({
    id: file.libraryId,
    path: file.libraryPath,
    sourceType: file.sourceType,
    sourceConfig: file.sourceConfig,
  });

  if (mode === "download") {
    return source.fileResponse(request, file, { downloadName: `${file.artistName} - ${file.title}.${file.suffix}` });
  }
  const decision = decideWebStream(file, prefs, scope.maxBitRate);
  if (!decision.transcode) return source.fileResponse(request, file);
  // A format made into files is sent whole and seeks by range, wherever the play is.
  return convertedResponse(request, file, source, decision, { offsetSeconds: transcodeFormats[decision.format].toFile ? 0 : offsetSeconds });
}

import type { File } from "expo-file-system";
import { createDownloadResumable, FileSystemSessionType } from "expo-file-system/legacy";

import { decideWebStream, webStreamUrl } from "~/server/media/transcode";
import type { Track } from "./api";
import { isSealed } from "./sealed";
import { authHeaders, type Server } from "./servers";
import type { Quality } from "./settings";

/** What iOS plays as it is. Anything else is converted. */
const playable = new Set(["mp3", "m4a", "aac", "mp4", "flac", "wav", "aiff", "aif", "caf"]);

/**
 * How a track is asked for: as the file, or converted when the phone can't
 * play its kind or the file is above `quality` (kbps; null is no limit). A
 * conversion is AAC in an M4A file: about half the size of an MP3 that
 * sounds the same, it seeks exactly, and it keeps tracks joining with no gap.
 * The server makes it once and keeps it. The account's cap is the server's
 * to apply.
 */
const decide = (track: Pick<Track, "suffix" | "bitRate">, quality: Quality) => decideWebStream(track, { convert: !playable.has(track.suffix.toLowerCase()), format: "m4a", maxBitRate: quality }, null);

/** The kind of file a track should arrive as. The server has the last word (`fetchSealed`). */
export function arrivesAs(track: Pick<Track, "suffix" | "bitRate">, quality: Quality) {
  const sent = decide(track, quality);
  return sent.transcode ? sent.format : track.suffix.toLowerCase();
}

/** What a track arrives as at `quality`, as one word ("m4a@256", "original"), to tell whether a copy here would come out different now. */
export function sentAs(track: Pick<Track, "suffix" | "bitRate">, quality: Quality) {
  const sent = decide(track, quality);
  return sent.transcode ? `${sent.format}@${sent.bitRate}` : "original";
}

/** About how many bytes a track is at `quality`. 0 when the server doesn't know the file's bitrate. */
export function sizeAt(track: Pick<Track, "suffix" | "bitRate" | "duration">, quality: Quality) {
  const sent = decide(track, quality);
  return (((sent.transcode ? sent.bitRate : track.bitRate) ?? 0) * 1000 * track.duration) / 8;
}

/** Where a track streams from, as it is. */
export const streamUrl = (server: Server, track: Track, quality: Quality) => server.url + webStreamUrl(track.id, decide(track, quality));

/** Which of two copies of one track is the better: the file itself, then the higher bitrate. */
export const rankOf = (sent: string) => (sent === "original" ? Number.POSITIVE_INFINITY : Number(sent.split("@")[1] ?? 0));

/** Where a track comes from sealed for this phone, and what has to be sent to get it. */
function sealedRequest(server: Server, track: Track, quality: Quality) {
  const query = webStreamUrl(track.id, decide(track, quality)).split("?")[1];
  return {
    url: `${server.url}/api/app/sealed/${track.id}${query ? `?${query}` : ""}`,
    headers: { ...authHeaders(server), "x-crate-key": server.deviceKey },
  };
}

/**
 * Fetches a track into `into`, sealed for this phone, and says what arrived.
 * `background` hands the transfer to the system, to carry on while the app is
 * away, `wifiOnly` has the system hold it while there is only mobile data,
 * `signal` calls it off, and `onBytes` hears how much has come so far. Throws,
 * leaving whatever came, if it was called off or isn't sealed audio: the server
 * answers a refusal with a few words, which would be saved like anything else.
 */
export async function fetchSealed(server: Server, track: Track, quality: Quality, into: File, { background = false, wifiOnly = false, signal, onBytes }: { background?: boolean; wifiOnly?: boolean; signal?: AbortSignal; onBytes?: (bytes: number) => void } = {}) {
  const { url, headers } = sealedRequest(server, track, quality);
  // The older download call, as it can carry on in the background and gives the headers back.
  const sessionType = background ? FileSystemSessionType.BACKGROUND : FileSystemSessionType.FOREGROUND;
  const task = createDownloadResumable(url, into.uri, { headers, sessionType, allowsCellularAccess: !wifiOnly }, ({ totalBytesWritten }) => onBytes?.(totalBytesWritten));
  signal?.addEventListener("abort", () => void task.cancelAsync());
  // Cancelled once it is over, which is the only way to stop it listening: it would hear every later download otherwise.
  const result = await task.downloadAsync().finally(() => void task.cancelAsync());
  if (!result || !isSealed(into)) throw new Error("Not sealed audio.");
  // The server says what is inside: the account's cap may have made it convert a track the phone asked for as it is.
  const suffix = Object.entries(result.headers).find(([name]) => name.toLowerCase() === "x-crate-suffix")?.[1] ?? arrivesAs(track, quality);
  return { suffix, sent: sentAs(track, quality) };
}

/** A cover, for an image. `version` is anything that changes when the picture does. */
export const coverSource = (server: Server, type: "album" | "playlist" | "artist", id: number, size: number, version?: string) => ({
  uri: `${server.url}/api/cover/${type}/${id}?size=${size}${version ? `&v=${encodeURIComponent(version)}` : ""}`,
  headers: authHeaders(server),
});

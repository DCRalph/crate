import type { Heard } from "~/server/library/analysis/quality";

const aacRates = "aformat=sample_rates=48000|44100|32000|24000|22050|16000|12000|11025|8000";

/**
 * Formats the server can transcode to, with what ffmpeg needs for each.
 * `maxBitRate` is the most each is encoded at, in kbps: MP3's own ceiling,
 * and what libopus takes for one channel (it refuses a mono file above that).
 * `usualBitRate` is what a Subsonic client gets when it names a format and no
 * bitrate, which most do to save a track for offline.
 * FLAC has none: it is lossless, so it has no bitrate to ask for, and is only
 * made while nothing limits the bitrate (`lossyUnder`).
 * MP3 and Opus bring a high sample rate down by themselves; AAC would keep
 * 96 kHz, which not every browser's decoder takes, so it is held to 48.
 *
 * `m4a` is AAC in an MP4 file, which is what the iOS app asks for: it says
 * how long it is, seeks exactly, and carries the encoder's delay so tracks
 * still join with no gap. Its index goes at the front, which ffmpeg can only
 * write once the whole file is done, so it is made into a file first and kept
 * (`transcode-cache.ts`). Only one that starts part way in is streamed as it is
 * made, in fragments (`transcodeArgs`).
 */
export const transcodeFormats = {
  mp3: { contentType: "audio/mpeg", maxBitRate: 320, usualBitRate: 320, toFile: false, args: ["-c:a", "libmp3lame", "-f", "mp3"] },
  opus: { contentType: "audio/ogg", maxBitRate: 256, usualBitRate: 192, toFile: false, args: ["-c:a", "libopus", "-f", "ogg"] },
  aac: { contentType: "audio/aac", maxBitRate: 320, usualBitRate: 192, toFile: false, args: ["-c:a", "aac", "-af", aacRates, "-f", "adts"] },
  m4a: { contentType: "audio/mp4", maxBitRate: 320, usualBitRate: 192, toFile: true, args: ["-c:a", "aac", "-af", aacRates, "-f", "ipod"] },
  flac: { contentType: "audio/flac", maxBitRate: null, usualBitRate: null, toFile: false, args: ["-c:a", "flac", "-f", "flac"] },
} as const;

export type TranscodeFormat = keyof typeof transcodeFormats;

/**
 * A conversion: to `format`, at `bitRate` kbps, or with no bitrate (null) when
 * the format is lossless. `copy` moves AAC that is already right into another
 * kind of file as it is, so it isn't encoded a second time.
 */
export type Conversion = { format: TranscodeFormat; bitRate: number | null; copy?: true };

const isTranscodeFormat = (format: string): format is TranscodeFormat => Object.hasOwn(transcodeFormats, format);

/**
 * The ffmpeg arguments that convert a file to `format` at `bitRate` kbps (or losslessly) and
 * write it to `output` (standard output unless told otherwise), starting
 * `offsetSeconds` in. Only the first audio stream is taken, so cover art in
 * the file is left behind.
 */
export function transcodeArgs(
  input: string,
  options: Conversion & { offsetSeconds?: number; preInputArgs?: string[]; output?: string },
) {
  const { args } = transcodeFormats[options.format];
  return [
    "-v", "error", "-nostdin",
    ...(options.preInputArgs ?? []),
    ...(options.offsetSeconds ? ["-ss", String(options.offsetSeconds)] : []),
    "-i", input,
    "-map", "0:a:0", "-vn",
    ...(options.copy ? ["-c:a", "copy", ...args.slice(args.indexOf("-f"))] : [...(options.bitRate === null ? [] : ["-b:a", `${options.bitRate}k`]), ...args]),
    // An MP4's index: at the front of a file, or a piece at a time down a pipe, which can't go back to write it.
    ...(options.format !== "m4a" ? [] : options.output ? ["-movflags", "+faststart"] : ["-movflags", "+empty_moov+default_base_moof", "-frag_duration", "1000000"]),
    options.output ?? "pipe:1",
  ];
}

/** What a track is sent as: the file on disk, or a conversion. */
export type StreamDecision = { transcode: false } | ({ transcode: true } & Conversion);

/** `heard` is what analysis heard in the file, when it has listened. */
export type Source = { suffix: string; bitRate: number | null; heard?: Heard | null };

const codecs: Record<string, string> = {
  mp3: "mp3",
  flac: "flac",
  aac: "aac",
  ogg: "vorbis",
  oga: "vorbis",
  opus: "opus",
  wav: "pcm",
  aiff: "pcm",
  aif: "pcm",
  wma: "wma",
  ape: "ape",
  wv: "wavpack",
  dsf: "dsd",
};
const losslessCodecs = new Set(["flac", "alac", "pcm", "ape", "wavpack", "dsd"]);

/**
 * The codec inside a file. An MP4 holds AAC or Apple Lossless: AAC decodes to
 * floats, which use all 32 bits, and Apple Lossless to 16 or 24. Before
 * analysis has listened, its bitrate says.
 */
export function codecOf({ suffix, bitRate, heard }: Source) {
  if (suffix !== "m4a" && suffix !== "m4b") return codecs[suffix] ?? suffix;
  return (heard?.bits ? heard.bits <= 24 : (bitRate ?? 0) >= 500) ? "alac" : "aac";
}

export const isLosslessCodec = (codec: string) => losslessCodecs.has(codec);

const ogg = { to: "opus", already: ["ogg", "oga", "opus"] } as const;
const mp4 = { to: "m4a", already: ["m4a", "m4b"] } as const;

/** What a Subsonic client may ask for by name: the format it gets, and the files that are that already. */
const askable: Record<string, { to: TranscodeFormat; already: readonly string[] }> = {
  mp3: { to: "mp3", already: ["mp3"] },
  opus: { to: "opus", already: ["opus"] },
  ogg,
  oga: ogg,
  aac: { to: "aac", already: ["aac"] },
  m4a: mp4,
  mp4,
  flac: { to: "flac", already: ["flac"] },
};

/** The entry for a `format` as clients write it. Some name a preset of another server's, such as "opus_car" or "mp3_rg", which is its format here. */
function askedFor(format: string | null | undefined) {
  const name = format?.toLowerCase().split("_")[0];
  return name && Object.hasOwn(askable, name) ? askable[name] : undefined;
}

/**
 * The bitrate to convert at, in kbps: `target`, but never above the source (a
 * 128k file limited to 320k stays at 128k) or the most the format is encoded
 * at. None for a lossless format.
 */
function bitRateFor(format: TranscodeFormat, target: number, source: Pick<Source, "bitRate">) {
  const most = transcodeFormats[format].maxBitRate;
  return most === null ? null : Math.min(target, source.bitRate ?? target, most);
}

/** `format`, or `instead` when there is a limit and `format` is lossless, which no limit can hold. */
const lossyUnder = (limit: number | null, format: TranscodeFormat, instead: TranscodeFormat) =>
  limit !== null && transcodeFormats[format].maxBitRate === null ? instead : format;

/** The lowest of the limits that are set, in kbps, or null when none is. */
export function lowestLimit(...limits: (number | null | undefined)[]) {
  const set = limits.filter((limit): limit is number => !!limit && limit > 0);
  return set.length ? Math.min(...set) : null;
}

/**
 * `source` converted for a client that asked for `format`, at no more than
 * `limit` kbps, or at the format's usual bitrate with no limit. AAC within the
 * limit is only moved into the other kind of file. FLAC is made only from a
 * lossless file with no limit: from a lossy one it would be several times the
 * size and sound the same, so that becomes MP3, or stays AAC. Both play even
 * from a file a client has named .flac, which AAC in an MP4 doesn't.
 */
export function conversionTo(format: TranscodeFormat, source: Source, limit: number | null): Conversion {
  const codec = codecOf(source);
  const fits = limit === null || (source.bitRate !== null && source.bitRate <= limit);
  const wanted = format !== "flac" || (limit === null && isLosslessCodec(codec)) ? format : codec === "aac" && fits ? "aac" : "mp3";
  if (codec === "aac" && fits && (wanted === "aac" || wanted === "m4a")) return { format: wanted, bitRate: source.bitRate, copy: true };
  return { format: wanted, bitRate: bitRateFor(wanted, limit ?? transcodeFormats[wanted].usualBitRate ?? 0, source) };
}

/**
 * Whether to send a track as it is on disk or transcode it. A track is
 * transcoded when the client asks for another format, or when it is above the
 * lower of the client's `maxBitRate` and the user's cap. `format=raw` is
 * honoured only when the user has no cap, so a cap can't be sidestepped. An
 * MP3 asked for as FLAC goes as it is: see `conversionTo`.
 */
export function decideStream(
  source: Source,
  request: { format?: string | null; maxBitRate?: number | null },
  userCap: number | null,
): StreamDecision {
  if (request.format?.toLowerCase() === "raw" && !userCap) return { transcode: false };

  const limit = lowestLimit(request.maxBitRate, userCap);
  const withinLimit = limit === null || (source.bitRate !== null && source.bitRate <= limit);
  const wanted = askedFor(request.format);
  const codec = codecOf(source);
  const already = !wanted || (wanted.already.includes(source.suffix) && codec !== "alac") || (wanted.to === "flac" && codec === "mp3");
  if (withinLimit && already) return { transcode: false };

  // MP3 is what a Subsonic client that names no format can be relied on to play.
  return { transcode: true, ...conversionTo(wanted?.to ?? "mp3", source, limit) };
}

/**
 * What the web player asks for: the most it wants in kbps (none is the
 * original), the format to convert to when it has to, and `convert` when the
 * file has to be converted whatever its bitrate, because the browser can't
 * play it as it is.
 */
export type WebStreamPrefs = { maxBitRate?: number | null; format?: TranscodeFormat; convert?: boolean };

/**
 * `decideStream` for the web player and the iOS app, which unlike a Subsonic
 * client only want another format when they have to have one. A file is sent
 * as it is unless the player says it can't play it (`prefs.convert`), or it
 * is above the lower of `prefs.maxBitRate` and the user's cap. Then it is
 * transcoded to `prefs.format` (AAC unless told) at that limit, or at the
 * format's best when the only reason is that the player can't play it. A
 * lossless `prefs.format` (FLAC) is kept only while there is no limit; under
 * one it becomes AAC at the limit.
 *
 * Only the browser knows what it plays, so the player decides and the server
 * follows: the player runs this with what the browser told it, puts the
 * outcome in the address (`webStreamUrl`), and the server runs it again on
 * what the address says. The two agree, except that the server uses the cap
 * as it is now.
 */
export function decideWebStream(source: Pick<Source, "bitRate">, prefs: WebStreamPrefs, userCap: number | null): StreamDecision {
  const limit = lowestLimit(prefs.maxBitRate, userCap);
  const withinLimit = limit === null || (source.bitRate !== null && source.bitRate <= limit);
  if (!prefs.convert && withinLimit) return { transcode: false };

  const format = lossyUnder(limit, prefs.format ?? "aac", "aac");
  return { transcode: true, format, bitRate: bitRateFor(format, limit ?? 320, source) };
}

/**
 * The address the web player loads a track from: `/api/stream/12` for the
 * file, with `q` (kbps) and `f` (format) when it is converted. `at` is how
 * many seconds in to start, for carrying on a play after a seek or a change
 * of quality; a converted stream starts there, a file is sent whole. `play`
 * says which it is: `"on"`, the same play carrying on, always sends `at`
 * (even from the start, after a seek back to it), so it isn't logged again;
 * `"new"`, a new play, sends `start` when it starts part way in (from a point
 * on a row's waveform), so it is logged as the play it is.
 */
export function webStreamUrl(trackId: number, sent: StreamDecision, at = 0, play: "new" | "on" = "new") {
  const params = new URLSearchParams();
  if (sent.transcode) {
    if (sent.bitRate !== null) params.set("q", String(sent.bitRate));
    params.set("f", sent.format);
  }
  const seconds = String(Math.max(0, Math.round(at * 10) / 10));
  if (play === "on") params.set("at", seconds);
  else if (at > 0) params.set("start", seconds);
  const query = params.toString();
  return `/api/stream/${trackId}${query ? `?${query}` : ""}`;
}

/**
 * Reads `q`, `f` and `at` (or `start`) back out of a stream address. A format
 * in the address means the player decided on a conversion, so it is one. A
 * value that makes no sense is left out. `carriesOn` is true for `at`: the
 * same play asked for again, from the start or further in.
 */
export function parseWebStreamParams(params: URLSearchParams): WebStreamPrefs & { offsetSeconds: number; carriesOn: boolean } {
  const maxBitRate = Number(params.get("q"));
  const asked = params.get("f");
  const format = asked !== null && isTranscodeFormat(asked) ? asked : undefined;
  const at = Number(params.get("at") ?? params.get("start"));
  return {
    maxBitRate: Number.isInteger(maxBitRate) && maxBitRate > 0 ? maxBitRate : null,
    format,
    convert: format !== undefined,
    offsetSeconds: Number.isFinite(at) && at > 0 ? at : 0,
    // A blank `at` is no number at all, not a zero.
    carriesOn: (params.get("at") ?? "").trim() !== "" && Number.isFinite(at) && at >= 0,
  };
}

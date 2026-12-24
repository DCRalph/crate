import { z } from "zod";

import { codecOf, conversionTo, isLosslessCodec, lowestLimit, transcodeFormats, type Conversion, type Source, type TranscodeFormat } from "./transcode";

// OpenSubsonic's `transcoding` extension: a client says everything it can play,
// and the server answers with the file as it is or the conversion that suits it
// best. Bitrates are in bps in the messages and kbps everywhere else.

const list = <T extends z.ZodType>(of: T) => z.array(of).nullish().transform((items) => items ?? []);
const most = z.number().nullish();

/** What a client can play, as `getTranscodeDecision` is sent it. */
export const clientInfo = z.object({
  maxAudioBitrate: most,
  maxTranscodingAudioBitrate: most,
  directPlayProfiles: list(z.object({ containers: list(z.string()), audioCodecs: list(z.string()), protocols: list(z.string()), maxAudioChannels: most })),
  /** In the order the client would rather have them. */
  transcodingProfiles: list(z.object({ container: z.string(), audioCodec: z.string(), protocol: z.string().nullish(), maxAudioChannels: most })),
  codecProfiles: list(
    z.object({
      name: z.string(),
      limitations: list(z.object({ name: z.string(), comparison: z.string(), values: list(z.coerce.string()), required: z.boolean().nullish() })),
    }),
  ),
});
export type ClientInfo = z.infer<typeof clientInfo>;

type StreamDetails = {
  protocol: "http";
  container: string;
  codec: string;
  audioChannels?: number;
  audioBitrate?: number;
  audioSamplerate?: number;
  audioBitdepth?: number;
};

/** The containers files come in, and the names clients have for each. */
const containers: Record<string, string> = {
  m4a: "mp4",
  m4b: "mp4",
  aac: "adts",
  oga: "ogg",
  opus: "ogg",
  aif: "aiff",
  mpeg: "mp3",
  wma: "asf",
};
const containerOf = (name: string) => containers[name.toLowerCase()] ?? name.toLowerCase();

const codecNames: Record<string, string> = { wav: "pcm", mp4a: "aac", wv: "wavpack", libopus: "opus" };
const codecNamed = (name: string) => codecNames[name.toLowerCase()] ?? name.toLowerCase();

/** The conversion that makes a container and codec, if there is one. */
const makes: Record<string, TranscodeFormat> = { "mp3/mp3": "mp3", "ogg/opus": "opus", "adts/aac": "aac", "mp4/aac": "m4a", "flac/flac": "flac" };

/** Bits a sample to show: files hold 16 or 24, and one heard as neither is lossy. */
const depthOf = (bits = 0) => (bits > 0 && bits <= 24 ? (bits <= 16 ? 16 : 24) : undefined);

function sourceStream(source: Source): StreamDetails {
  const { heard } = source;
  return {
    protocol: "http",
    container: containerOf(source.suffix),
    codec: codecOf(source),
    audioChannels: heard?.channels,
    audioBitrate: source.bitRate === null ? undefined : source.bitRate * 1000,
    audioSamplerate: heard?.sampleRate,
    audioBitdepth: depthOf(heard?.bits),
  };
}

/** What a conversion comes out as. ffmpeg keeps the sample rate and channels wherever the codec can hold them. */
function convertedStream(from: StreamDetails, conversion: Conversion, profile: { container: string; audioCodec: string }): StreamDetails {
  const { format, bitRate } = conversion;
  const rate = from.audioSamplerate;
  return {
    protocol: "http",
    // In the client's own words, so it recognises what it asked for.
    container: profile.container,
    codec: profile.audioCodec,
    audioChannels: format === "mp3" && from.audioChannels ? Math.min(from.audioChannels, 2) : from.audioChannels,
    audioBitrate: bitRate === null ? undefined : bitRate * 1000,
    audioSamplerate: format === "opus" ? 48_000 : format === "flac" || rate === undefined ? rate : Math.min(rate, 48_000),
    audioBitdepth: format === "flac" ? from.audioBitdepth : undefined,
  };
}

const limited = { audioChannels: "audioChannels", audioBitrate: "audioBitrate", audioSamplerate: "audioSamplerate", audioBitdepth: "audioBitdepth" } as const;

/** The first of a client's requirements for this codec that the stream breaks, or undefined. What isn't known of a stream can't break one. */
function brokenLimit(stream: StreamDetails, client: ClientInfo) {
  const codec = codecNamed(stream.codec);
  return client.codecProfiles
    .filter((profile) => codecNamed(profile.name) === codec)
    .flatMap((profile) => profile.limitations)
    .find(({ name, comparison, values, required }) => {
      const value = Object.hasOwn(limited, name) ? stream[limited[name as keyof typeof limited]] : undefined;
      if (!required || value === undefined || !values.length) return false;
      const wanted = values.map(Number);
      if (comparison === "Equals") return !wanted.includes(value);
      if (comparison === "NotEquals") return wanted.includes(value);
      if (comparison === "LessThanEqual") return value > wanted[0]!;
      if (comparison === "GreaterThanEqual") return value < wanted[0]!;
      return false;
    })?.name;
}

const overChannels = (stream: StreamDetails, max: number | null | undefined) => !!max && !!stream.audioChannels && stream.audioChannels > max;
const speaksHttp = (protocol: string | null | undefined) => !protocol || protocol.toLowerCase() === "http";
const inKbps = (bps: number | null | undefined) => (bps ? Math.floor(bps / 1000) : null);

/** Why a client can't play the file through one of its profiles, or null when it can. */
function whyNot(stream: StreamDetails, profile: ClientInfo["directPlayProfiles"][number]) {
  if (profile.containers.length && !profile.containers.some((name) => containerOf(name) === stream.container)) return "ContainerNotSupported";
  if (profile.audioCodecs.length && !profile.audioCodecs.some((name) => codecNamed(name) === stream.codec)) return "AudioCodecNotSupported";
  if (profile.protocols.length && !profile.protocols.some(speaksHttp)) return "ProtocolNotSupported";
  if (overChannels(stream, profile.maxAudioChannels)) return "AudioChannelsNotSupported";
  return null;
}

/**
 * Whether a client can play a file as it is, and the best conversion for it if
 * not. The person's own cap counts as one of the client's limits, so a file
 * over it is never offered as it is.
 */
export function decideForClient(source: Source, client: ClientInfo, userCap: number | null) {
  const from = sourceStream(source);
  const limit = lowestLimit(inKbps(client.maxAudioBitrate), userCap);
  const overLimit = limit !== null && (source.bitRate === null || source.bitRate > limit);
  const broken = brokenLimit(from, client)?.replace(/^a/, "A");
  const reasons = client.directPlayProfiles.map((profile) => whyNot(from, profile) ?? (overLimit ? "AudioBitrateNotSupported" : broken ? `${broken}NotSupported` : null));
  const canDirectPlay = reasons.includes(null);

  const conversion = bestConversion(source, from, client, lowestLimit(limit, inKbps(client.maxTranscodingAudioBitrate)));
  return {
    canDirectPlay,
    canTranscode: !!conversion,
    transcodeReason: canDirectPlay ? undefined : reasons.length ? reasons.filter((reason) => reason !== null) : ["No direct play profiles"],
    errorReason: canDirectPlay || conversion ? undefined : "This app plays neither the file nor anything it can be converted to.",
    transcodeParams: conversion?.params,
    sourceStream: from,
    transcodeStream: conversion?.stream,
  };
}

/** The first of the client's transcoding profiles the server can make for it within the limit. */
function bestConversion(source: Source, from: StreamDetails, client: ClientInfo, limit: number | null) {
  for (const profile of client.transcodingProfiles) {
    const format = makes[`${containerOf(profile.container)}/${codecNamed(profile.audioCodec)}`];
    if (!format || !speaksHttp(profile.protocol)) continue;
    // Lossless is neither made from a lossy file nor held to a bitrate.
    if (format === "flac" && (limit !== null || !isLosslessCodec(codecOf(source)))) continue;
    // A bitrate too high for the client can be lowered; anything else it can't take rules the profile out.
    const conversion = conversionTo(format, source, format === "flac" ? null : lowestLimit(limit, codecBitRate(client, profile.audioCodec)));
    const stream = convertedStream(from, conversion, profile);
    if (!overChannels(stream, profile.maxAudioChannels) && !brokenLimit(stream, client)) return { stream, params: paramsOf(conversion) };
  }
  return null;
}

/** The highest bitrate, in kbps, a client's codec profiles take. */
function codecBitRate(client: ClientInfo, codec: string) {
  const limits = client.codecProfiles
    .filter((profile) => codecNamed(profile.name) === codecNamed(codec))
    .flatMap((profile) => profile.limitations)
    .filter(({ name, comparison, required }) => required && name === "audioBitrate" && comparison === "LessThanEqual")
    .map(({ values }) => inKbps(Number(values[0])));
  return lowestLimit(...limits);
}

/** `transcodeParams`: "opus-192", or "flac". It only says what was decided, never who may have it, so it needs no signature and never runs out. */
const paramsOf = ({ format, bitRate }: Conversion) => (bitRate === null ? format : `${format}-${bitRate}`);

/**
 * The conversion `transcodeParams` asks for, held to the person's cap as it is
 * now. Null when it isn't one the server gave out.
 */
export function conversionFromParams(params: string, source: Source, userCap: number | null): Conversion | null {
  const [, name, bitRate] = /^([a-z0-9]+?)(?:-(\d{1,4}))?$/.exec(params) ?? [];
  if (!name || !Object.hasOwn(transcodeFormats, name)) return null;
  return conversionTo(name as TranscodeFormat, source, lowestLimit(Number(bitRate ?? 0), userCap));
}

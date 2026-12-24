import { useQuery } from "@tanstack/react-query";

import type { WebTrack } from "~/server/api/routers/library";
import { audioTypes } from "~/server/library/audio";
import { decideWebStream, type StreamDecision } from "~/server/media/transcode";
import { useTRPC } from "~/trpc/react";
import { qualities, useCurrentTrack, usePlayer, webFormats, type Normalise, type WebFormat } from "./store";

const asked = new Map<string, boolean>();

/**
 * Whether this browser says it can play a file with this extension as it is.
 * Each kind is asked about once. The browser answers for the kind of file and
 * not for what is inside it, so it can say yes and be wrong (Apple Lossless
 * in an .m4a, in Chrome). The player bar catches those when they fail.
 */
function browserPlays(suffix: string) {
  // The server has no browser to ask, and no queue to play either.
  if (typeof Audio === "undefined") return true;
  let answer = asked.get(suffix);
  if (answer === undefined) {
    const type = audioTypes[suffix];
    answer = !!type && new Audio().canPlayType(type) !== "";
    asked.set(suffix, answer);
  }
  return answer;
}

/**
 * The playback preferences as they apply right now: the cap an admin put on
 * this account, the quality in force under it, and what the current track is
 * sent as. A track is converted when it is over the quality, when the browser
 * says it can't play that kind of file, or when it already failed to play as
 * it is. Under a quality it becomes the chosen format at that quality; at
 * Original, where nothing should be lost, it becomes FLAC. The player bar and every settings control read this one hook, so
 * what the bar plays and what the settings say can't drift apart. `decide`
 * answers the same question for any other track, which is how the next one
 * is got ready before it is current. Nothing is sent here while this browser
 * is linked to another device, which plays by its own preferences.
 */
export function usePlayback() {
  const trpc = useTRPC();
  const cap = useQuery(trpc.account.playback.queryOptions()).data?.maxBitRate ?? null;
  const preferred = usePlayer((state) => state.quality);
  const kept = usePlayer((state) => state.format);
  // What this browser kept may be from before MP3 was dropped.
  const format = webFormats.find((known) => known === kept) ?? "aac";
  const unplayable = usePlayer((state) => state.unplayable);
  const track = useCurrentTrack();
  // A preference above the cap is the cap in practice, so that is what the settings show as chosen.
  const quality = cap !== null && (preferred === null || preferred > cap) ? cap : preferred;
  const convertTo = quality === null && browserPlays("flac") ? "flac" : format;
  const decide = (of: WebTrack) =>
    decideWebStream(of, { maxBitRate: quality, format: convertTo, convert: unplayable.has(of.id) || !browserPlays(of.suffix) }, cap);
  const linked = usePlayer((state) => state.link !== null);
  const sent = track && !linked ? decide(track) : null;
  return { cap, quality, format, track, sent, decide };
}

/** The quality choices, best first. The ones above the account's cap can't be picked. */
export const qualityOptions = (cap: number | null) => [
  { value: null, label: "Original", disabled: cap !== null },
  ...qualities.map((rate) => ({ value: rate, label: `${rate} kbps`, disabled: cap !== null && rate > cap })),
];

export const normaliseOptions: { value: Normalise; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "track", label: "Per track" },
  { value: "album", label: "Per album" },
];

/** The formats a track can be converted to under a quality, with what each is good for and the type to ask the browser about. */
export const formatOptions: { value: WebFormat; label: string; hint?: string; type: string }[] = [
  { value: "aac", label: "AAC", hint: "Plays everywhere", type: "audio/aac" },
  { value: "opus", label: "Opus", hint: "Smaller at the same quality", type: 'audio/ogg; codecs="opus"' },
];

/** The one line that says what an account's cap is. */
export const capNote = (cap: number) => `Your account is limited to ${cap} kbps.`;

type Source = Pick<WebTrack, "suffix" | "bitRate">;

/** What a track is being sent as, in a word or two: "AIFF" for the file, "AAC 192" or "FLAC" for a conversion. */
export function sentLabel(track: Source, sent: StreamDecision) {
  if (!sent.transcode) return track.suffix.toUpperCase();
  return sent.bitRate === null ? sent.format.toUpperCase() : `${sent.format.toUpperCase()} ${sent.bitRate}`;
}

const kbps = new Intl.NumberFormat("en");

/** The same in a sentence: "FLAC 1,011 kbps, sent as it is", "AIFF 1,411 kbps, converted to AAC 192 kbps" or "…, converted to FLAC, losing nothing". */
export function sentSummary(track: Source, sent: StreamDecision) {
  const source = track.bitRate ? `${track.suffix.toUpperCase()} ${kbps.format(track.bitRate)} kbps` : track.suffix.toUpperCase();
  if (!sent.transcode) return `${source}, sent as it is`;
  return `${source}, converted to ${sentLabel(track, sent)}${sent.bitRate === null ? ", losing nothing" : " kbps"}`;
}

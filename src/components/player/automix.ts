import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";

import type { NoMix } from "~/lib/automix/desk";
import { flat, movesAt, type Channel } from "~/lib/automix/moves";
import { entersAt, glideSeconds, isNextOnAlbum, planMix, type MixPlan, type MixTrack } from "~/lib/automix/plan";
import type { WebTrack } from "~/server/api/routers/library";
import type { StreamDecision } from "~/server/media/transcode";
import { useTRPC } from "~/trpc/react";
import type { Mixer } from "./mixer";

/** How often the knobs move and the beats are compared, in milliseconds. */
const tickMs = 25;
/** Comparisons averaged before the incoming deck is nudged. One alone can be out by 10 ms. */
const looks = 8;
/** Beats this close, in seconds, are together. Two kicks this near are heard as one. */
const together = 0.002;
/** Beats this far apart once the next track is heard won't be brought together in time. */
const lost = 0.5;
/** How long after it is brought in the next track may still be hurried onto the beat, in seconds. */
const settleIn = 1.5;
/** How often a track's speed is changed while it glides, in milliseconds. */
const glideStepMs = 250;
/** The soonest a mix is planned for, in seconds from now: a moment to load the next track in. */
const loadIn = 3;
/** How quickly a track goes when a mix is cut short by hand, in milliseconds. */
const fadeMs = 600;

/** What the planner reads of a track, once it has arrived. Undefined on its way, null when the track was never analysed. */
function useMixTrack(track: WebTrack | undefined, enabled: boolean): MixTrack | null | undefined {
  const trpc = useTRPC();
  const options = { enabled: enabled && track !== undefined, staleTime: Infinity };
  const structure = useQuery(trpc.library.structure.queryOptions({ trackId: track?.id ?? 0 }, options)).data;
  const peaks = useQuery(trpc.library.waveform.queryOptions({ trackId: track?.id ?? 0 }, options)).data;
  if (!track || structure === null || peaks === null) return null;
  if (!structure || !peaks) return undefined;
  return { structure, peaks, duration: track.duration, key: track.key, swing: track.swing };
}

/**
 * Whether a seek in the file lands where the browser says. In an MP3 of
 * varying bitrate it can be half a second out. Those are the ones whose
 * average isn't a bitrate MP3 has.
 */
export const seeksExactly = ({ suffix, bitRate }: WebTrack) => suffix !== "mp3" || (bitRate !== null && [320, 256, 224, 192, 160, 128, 112, 96].includes(bitRate));

/** The files that can be started part way in and be on the beat to the millisecond. An MP3 is 25 ms late after a seek in Chrome, which leaves out its encoder's padding only when it plays from the start, and AAC has padding too. */
const seeksToTheBeat = new Set(["flac", "wav", "aiff", "aif"]);
/** Whether a track can be mixed in from part way. A converted stream starts wherever it is asked for from. */
export const startsAnywhere = ({ suffix }: WebTrack, sent: StreamDecision) => sent.transcode || seeksToTheBeat.has(suffix);

/**
 * Plans the mix from the track that is playing into the one after it. The
 * plan is kept until either track changes, `forget` is called (after a seek),
 * or its time has gone by, and is then made again from where the track is.
 * `off` when the listener called it off, and `seeks` whether the next track
 * can be started part way in.
 */
export function useMixPlan(track: WebTrack | undefined, upcoming: WebTrack | undefined, { enabled, off, seeks }: { enabled: boolean; off: boolean; seeks: boolean }) {
  const inOrder = !!track && !!upcoming && isNextOnAlbum(track, upcoming);
  const from = useMixTrack(track, enabled && !!upcoming);
  const to = useMixTrack(upcoming, enabled && !!track);
  const without: NoMix = inOrder ? "album" : from === undefined || to === undefined ? "loading" : from && to ? "room" : "unheard";
  const made = useRef<{ from: MixTrack["structure"]; to: MixTrack["structure"]; plan: MixPlan | null; soon: boolean } | null>(null);
  return {
    /** The mix to make, `now` seconds into the track. Null when there is none to make, or it isn't known yet. */
    plan: (now: number, exact: boolean): MixPlan | null => {
      if (!enabled || !from || !to) return null;
      const kept = made.current?.from === from.structure && made.current.to === to.structure ? made.current : null;
      if (kept?.soon) return kept.plan;
      if (off || inOrder) return null;
      if (!kept || (kept.plan && kept.plan.glide < now)) made.current = { from: from.structure, to: to.structure, plan: planMix(from, to, { after: now + loadIn, exact, seeks }), soon: false };
      return made.current?.plan ?? null;
    },
    /** Has `plan` give the first mix there is time for, for a listener who skips. Also out of an album played in order. False when there is none. */
    hasten: (now: number, exact: boolean) => {
      const plan = from && to ? planMix(from, to, { after: now + loadIn, exact, seeks, soon: true }) : null;
      if (from && to && plan) made.current = { from: from.structure, to: to.structure, plan, soon: true };
      return plan !== null;
    },
    forget: () => {
      made.current = null;
    },
    /** Why there is no mix, when `plan` has none. */
    without,
  };
}

type Deck = {
  audio: HTMLAudioElement;
  /** How far into its track what is heard now is, in seconds. */
  position: () => number;
  set: Mixer["set"][number];
};

export type Mix = ReturnType<typeof runMix>;

/**
 * Works both decks through a mix, from when the next track is ready on its
 * deck until the last one has gone: starts it on the beat, holds the two in
 * step by nudging its speed (never by seeking), and turns the knobs. All of it
 * follows the outgoing track's own clock, so a pause simply holds it there.
 */
export function runMix({
  plan,
  out,
  into,
  latency,
  isWanted,
  onGlide,
  onSwap,
  onDone,
  onFail,
}: {
  plan: MixPlan;
  out: Deck;
  into: Deck;
  /** How long what a deck's element plays takes to be heard, in seconds (`Mixer`). */
  latency: number;
  /** Whether this is still what comes next. Asked until the swap. */
  isWanted: () => boolean;
  /** The outgoing track's speed is the mix's from here on. */
  onGlide: () => void;
  /** The next track has taken over. */
  onSwap: () => void;
  /** The last track has gone. */
  onDone: () => void;
  /** The mix can't be made. The outgoing track plays on as it was. */
  onFail: () => void;
}) {
  let started = false;
  let swapped = false;
  /** Set when the listener skipped mid mix: the last track is faded out from then, by the clock, from where its knobs were. */
  let hurried: { at: number; out: Channel } | null = null;
  /** Set when the mix was called off once the next track could be heard: that one is faded out from then, from where its knobs were. */
  let dropped: { at: number; into: Channel } | null = null;
  const gaps: number[] = [];
  const outSpeed = plan.speed;
  const intoSpeed = plan.rate * plan.speed;
  /** Where the outgoing track's glide to the mix's speed began: its speed then, as it may not be back to its own since the last mix. */
  let glide: { from: number; at: number; stepped: number } | null = null;
  into.set({ ...flat, fader: 0 });

  /** Moves the outgoing track to the mix's speed, there by the time the next one starts. */
  const glideOn = (now: number) => {
    if (now < plan.glide) return;
    if (!glide) {
      glide = { from: out.audio.playbackRate, at: now, stepped: -Infinity };
      onGlide();
    }
    if (performance.now() - glide.stepped < glideStepMs) return;
    glide.stepped = performance.now();
    // A second early, so the clocks are settled when the beats are compared.
    const share = Math.min(1, Math.max(0, (now - glide.at) / Math.max(0.5, entersAt(plan) - 1 - glide.at)));
    out.audio.playbackRate = glide.from + (outSpeed - glide.from) * share;
  };

  /** Brings the incoming deck's beats onto the outgoing one's: a little faster or slower until they are, like a hand on the platter. */
  const hold = (now: number) => {
    gaps.push(plan.cue + (now - plan.swap) * plan.rate - into.position());
    if (gaps.length < looks) return;
    const gap = gaps.reduce((sum, value) => sum + value, 0) / gaps.length;
    gaps.length = 0;
    // An element takes a moment to get going. That is quickly made up while the next track is hardly there: its fader has just left the bottom, with the bass out.
    const unheard = now < plan.start + settleIn;
    if (Math.abs(gap) > lost && !swapped && !unheard) return fail();
    const most = unheard ? 0.5 : now < plan.start + 4 * plan.beat ? 0.05 : 0.004;
    into.audio.playbackRate = Math.abs(gap) < together ? intoSpeed : intoSpeed * (1 + Math.max(-most, Math.min(most, gap * (unheard ? 3 : 1))));
  };

  const tick = () => {
    if (hurried !== null) {
      const share = Math.min(1, (performance.now() - hurried.at) / fadeMs);
      out.set({ ...hurried.out, fader: hurried.out.fader * (1 - share), filter: Math.max(hurried.out.filter, 0.6 * share) });
      if (share === 1) done();
      return;
    }
    if (dropped) {
      const share = Math.min(1, (performance.now() - dropped.at) / fadeMs);
      into.set({ ...dropped.into, fader: dropped.into.fader * (1 - share) });
      if (share === 1) fail();
      return;
    }
    if (!swapped && !isWanted()) return fail();
    // Once it has run out, the outgoing track's clock stops at the end and the rest of the mix has nothing to wait for.
    const now = out.audio.ended ? Infinity : out.position();
    if (out.audio.paused && !out.audio.ended) return;
    if (!started) {
      glideOn(now);
      // It is heard that much after it starts.
      if (now < entersAt(plan) - latency * outSpeed) return;
      if (into.audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return fail();
      started = true;
      out.audio.playbackRate = outSpeed;
      into.audio.playbackRate = intoSpeed;
      into.audio.play().catch((error: unknown) => {
        // Being cut short by a pause also fails, and isn't a refusal.
        if (error instanceof DOMException && error.name === "NotAllowedError") fail();
      });
    } else if (plan.kind === "blend" && Number.isFinite(now) && !into.audio.paused) hold(now);
    const moves = movesAt(plan, now);
    out.set(moves.out);
    into.set(moves.into);
    if (!swapped && now >= plan.swap) {
      swapped = true;
      onSwap();
    }
    if (now >= plan.end) done();
  };
  const timer = setInterval(tick, tickMs);
  const stop = () => clearInterval(timer);
  const fail = () => {
    stop();
    onFail();
  };
  const done = () => {
    stop();
    onDone();
  };
  const sendOff = () => {
    hurried ??= { at: performance.now(), out: movesAt(plan, out.position()).out };
  };

  return {
    /** Whether the next track is already running. Before that the mix can be dropped without a sound. */
    isRunning: () => started,
    /** Ends it where it is. The decks are the caller's to put right. */
    stop,
    /** The next track takes over now, wherever the mix is: skipped to by hand, or because the outgoing one ran out. */
    hurry: () => {
      if (swapped) return;
      swapped = true;
      sendOff();
      into.set(flat);
    },
    /** What is left of the last track goes now, once the next has taken over: its deck is wanted. */
    sendOff,
    /** Calls the mix off: the next track goes, and the outgoing one plays on as it was. Too late once they have swapped. */
    drop: () => {
      if (swapped || dropped) return;
      if (!started) return fail();
      dropped = { at: performance.now(), into: movesAt(plan, out.position()).into };
      out.set(flat);
    },
  };
}

/** Eases an element back to its own speed, too slowly to notice, by its own clock so that a pause holds it. Returns what stops it: there at once, or left at the speed it has reached (`keep`). */
export function easeSpeed(audio: HTMLAudioElement) {
  const from = audio.playbackRate;
  const began = audio.currentTime;
  const timer = setInterval(() => {
    const share = Math.min(1, Math.max(0, (audio.currentTime - began) / glideSeconds(from)));
    audio.playbackRate = from + (1 - from) * share;
    if (share === 1) clearInterval(timer);
  }, glideStepMs);
  return (keep = false) => {
    clearInterval(timer);
    if (!keep) audio.playbackRate = 1;
  };
}

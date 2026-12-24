import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";

import type { NoMix } from "~/lib/automix/desk";
import { flat, movesAt, type Channel } from "~/lib/automix/moves";
import { entersAt, glideSeconds, isNextOnAlbum, planMix, type MixPlan, type MixTrack } from "~/lib/automix/plan";
import type { WebTrack } from "~/server/api/routers/library";
import { useTRPC } from "~/trpc/react";
import type { Mixer } from "./mixer";

/** How often the knobs move and the beats are compared, in milliseconds. */
const tickMs = 25;
/** Comparisons averaged before the incoming deck is nudged. One alone can be out by 10 ms. */
const looks = 8;
/** Beats this close, in seconds, are together: closer than two kicks can be told apart. */
const together = 0.004;
/** Beats this far apart won't be brought together in time. */
const lost = 0.5;
/**
 * A track played at another speed keeps its pitch, which browsers see to
 * themselves (`preservesPitch`). Chromium's way of it takes a moment to start,
 * wanders by some 12 ms, and is ahead of its own clock on average when the
 * track is slowed down, but not when it is sped up (all measured, in seconds).
 */
const keyLockLag = 0.035;
const keyLockLead = (speed: number) => (speed < 1 ? 0.022 : 0);
/** Chromium plays a speed closer to 1 than about this at exactly 1, while its clock counts on at the speed it was given. */
const deadZone = 0.002;
/** How often a track's speed is changed while it glides, in milliseconds. */
const glideStepMs = 250;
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
  return { structure, peaks, duration: track.duration, key: track.key };
}

/**
 * Whether a seek in the file lands where the browser says. In an MP3 of
 * varying bitrate it can be half a second out. Those are the ones whose
 * average isn't a bitrate MP3 has.
 */
export const seeksExactly = ({ suffix, bitRate }: WebTrack) => suffix !== "mp3" || (bitRate !== null && [320, 256, 224, 192, 160, 128, 112, 96].includes(bitRate));

/**
 * Plans the mix from the track that is playing into the one after it. The
 * plan is kept until either track changes, `forget` is called (after a seek),
 * or its time has gone by, and is then made again from where the track is.
 */
export function useMixPlan(track: WebTrack | undefined, upcoming: WebTrack | undefined, enabled: boolean) {
  const inOrder = !!track && !!upcoming && isNextOnAlbum(track, upcoming);
  const mixes = enabled && !!track && !!upcoming && !inOrder;
  const from = useMixTrack(track, mixes);
  const to = useMixTrack(upcoming, mixes);
  const without: NoMix = inOrder ? "album" : from === undefined || to === undefined ? "loading" : from && to ? "room" : "unheard";
  const made = useRef<{ from: MixTrack["structure"]; to: MixTrack["structure"]; plan: MixPlan | null } | null>(null);
  return {
    /** The mix to make, `now` seconds into the track. Null when there is none to make, or it isn't known yet. */
    plan: (now: number, exact: boolean): MixPlan | null => {
      if (!mixes || !from || !to) return null;
      const kept = made.current;
      const holds = kept && kept.from === from.structure && kept.to === to.structure && (!kept.plan || kept.plan.glide >= now);
      // A moment to load the next track in.
      if (!holds) made.current = { from: from.structure, to: to.structure, plan: planMix(from, to, { after: now + 3, exact }) };
      return made.current?.plan ?? null;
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
  isWanted,
  onGlide,
  onSwap,
  onDone,
  onFail,
}: {
  plan: MixPlan;
  out: Deck;
  into: Deck;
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
  /** Set when the listener skipped into the next track mid mix: the last one is faded out from then, by the clock. */
  let hurried: number | null = null;
  /** Set when the mix was called off once the next track could be heard: that one is faded out from then, from where its knobs were. */
  let dropped: { at: number; into: Channel } | null = null;
  const gaps: number[] = [];
  const near = (value: number) => (Math.abs(value - 1) < deadZone ? 1 : value);
  const outSpeed = near(plan.speed);
  const intoSpeed = near(plan.rate * plan.speed);
  // What is heard of each deck is `keyLockLead` past where its clock is.
  const lead = keyLockLead(intoSpeed) - keyLockLead(outSpeed) * plan.rate;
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
    gaps.push(plan.cue + (now - plan.swap) * plan.rate - into.position() - lead);
    if (gaps.length < looks) return;
    const gap = gaps.reduce((sum, value) => sum + value, 0) / gaps.length;
    gaps.length = 0;
    if (Math.abs(gap) > lost && !swapped) return fail();
    // Harder while it can't be heard yet.
    const most = now < plan.start + 4 * plan.beat ? 0.05 : 0.012;
    into.audio.playbackRate = Math.abs(gap) < together ? intoSpeed : intoSpeed * (1 + Math.max(-most, Math.min(most, gap)));
  };

  const tick = () => {
    if (hurried !== null) {
      const share = Math.min(1, (performance.now() - hurried) / fadeMs);
      out.set({ ...flat, fader: 1 - share, filter: 0.6 * share });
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
      if (now < entersAt(plan) - (intoSpeed === 1 ? 0 : keyLockLag)) return;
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

  return {
    /** Whether the next track is already running. Before that the mix can be dropped without a sound. */
    isRunning: () => started,
    /** Ends it where it is. The decks are the caller's to put right. */
    stop,
    /** The next track takes over now, wherever the mix is: skipped to by hand, or because the outgoing one ran out. */
    hurry: () => {
      if (swapped) return;
      swapped = true;
      hurried = performance.now();
      into.set(flat);
    },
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

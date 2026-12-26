"use client";

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import type { LoadStage } from "~/components/ui/load-line";
import { webStreamUrl, type StreamDecision } from "~/server/media/transcode";
import type { WebTrack } from "~/server/api/routers/library";
import { useTRPC } from "~/trpc/react";
import { levelFor } from "~/lib/replay-gain";
import type { MixPlan } from "~/lib/automix/plan";
import { flat } from "~/lib/automix/moves";
import { easeSpeed, runMix, seeksExactly, startsAnywhere, useMixPlan, type Mix } from "./automix";
import { linkedPosition, linkedSeek } from "./link";
import type { Slot } from "~/lib/automix/desk";
import { skip, useDesk } from "./mix-desk";
import { openMixer, type Mixer } from "./mixer";
import { usePlayback } from "./playback";
import { restartAfter, takeStartAt, usePlayhead } from "./playhead";
import { upcomingTrack, usePlayer } from "./store";

/** A play counts once the listener is this far in: half the track, or four minutes. */
const playedAfter = (duration: number) => Math.min(duration / 2, 240);

/** How long before a track ends the next one is got ready on the spare element, in seconds. */
const readyAhead = 30;

/** How often a fade moves the volume, in milliseconds. */
const fadeStep = 50;

const other = (slot: Slot): Slot => (slot === 0 ? 1 : 0);

/** How the audio element's clock maps onto the track it is playing. */
type Clock = {
  /** Seconds into the track where the loaded stream starts. Only a converted stream starts anywhere but 0. */
  offset: number;
  /** Where to move a file to once enough of it has loaded to seek. */
  seekOnLoad: number | null;
};

const atStart: Clock = { offset: 0, seekOnLoad: null };

/** Seconds the sound of an AAC stream runs behind its clock: the silence every encoder starts with, which a bare stream has no way to say. */
const aacDelay = 1024 / 44100;

/** How far into the track the element is, in seconds. */
const positionOf = (clock: Clock, audio: HTMLAudioElement) => clock.seekOnLoad ?? clock.offset + audio.currentTime;

/** How far into the track what is heard is, in seconds. The mixer holds the sound a moment, so just under 0 as a track starts. */
const heardOf = (clock: Clock, audio: HTMLAudioElement, mixer: Mixer | null) => positionOf(clock, audio) - (mixer?.latency ?? 0) * audio.playbackRate;

/** How far into the track is fetched without a gap from where the element is, in seconds. All of it once the stream has ended. */
function fetchedTo(clock: Clock, audio: HTMLAudioElement, duration: number) {
  for (let i = 0; i < audio.buffered.length; i++) {
    // A range can start a touch after the sound does, at the first whole frame.
    if (audio.currentTime < audio.buffered.start(i) - 0.5 || audio.currentTime > audio.buffered.end(i)) continue;
    const end = audio.buffered.end(i);
    return audio.duration - end < 0.5 ? duration : clock.offset + end;
  }
  return positionOf(clock, audio);
}

/** Starts the element. Browsers refuse without a click, straight after a page reload say, and the player then shows paused. */
function start(audio: HTMLAudioElement) {
  audio.play().catch((error: unknown) => {
    // Being cut short by the next load or a pause also fails, and isn't a refusal.
    if (!(error instanceof DOMException && error.name === "NotAllowedError")) return;
    usePlayer.getState().setPlaying(false);
    usePlayhead.setState({ blocked: true });
  });
}

/**
 * Points the element at a track's stream `at` seconds in and returns the clock
 * for it. A converted stream has no length and can't be sought, so it is asked
 * for from `at` and the element counts on from there. A file is sent whole and
 * moved to `at` once it has loaded.
 */
function pointAt(audio: HTMLAudioElement, trackId: number, sent: StreamDecision, at: number, play: "new" | "on"): Clock {
  audio.src = webStreamUrl(trackId, sent, at, play);
  // The address says it to a tenth of a second.
  return sent.transcode ? { offset: Math.round(at * 10) / 10, seekOnLoad: null } : { offset: 0, seekOnLoad: at > 0 ? at : null };
}

/** The same, and starts it if the player is playing. */
function loadStream(audio: HTMLAudioElement, ...stream: [trackId: number, sent: StreamDecision, at: number, play: "new" | "on"]) {
  const clock = pointAt(audio, ...stream);
  if (usePlayer.getState().playing) start(audio);
  return clock;
}

/** Stops an element and lets go of what it had loaded. */
function unload(audio: HTMLAudioElement) {
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
}

/**
 * Everything that makes sound. It follows the player store: a new current
 * track loads, `playing` plays or pauses, and the playback preferences decide
 * what is asked for and how loud it is. The deck draws what this returns and
 * renders the two `<audio>` elements from `deck(0)` and `deck(1)`.
 *
 * There are two elements so that tracks can follow each other without a gap.
 * One is live and plays the current track. As that nears its end the next
 * track is got ready on the spare, and when the queue moves on to it the two
 * change places: at once (no gap), or over a few seconds when a crossfade is
 * set, the outgoing track fading out on what is now the spare. Whatever else
 * is chosen instead simply loads on the live element, as it always did.
 *
 * With Automix on, both run through a mixer (`mixer.ts`) and the next track is
 * mixed in instead (`automix.ts`): it starts on the spare under the end of the
 * current one, and the two change places part way through the mix, where the
 * basslines swap. A seek, or anything else chosen, ends a mix there.
 *
 * A file the browser turns out not to play is asked for again as a
 * conversion, once, and only a conversion that fails is reported. The queue
 * then goes on to the next track, and stops if that one fails as well.
 * Nothing is fetched until something is played, so opening the app with a
 * saved queue costs the server nothing. While this browser is linked to
 * another device (`link.ts`) nothing is loaded: the clock and the seek are
 * that device's.
 */
export function usePlayerEngine() {
  const trpc = useTRPC();
  const first = useRef<HTMLAudioElement>(null);
  const second = useRef<HTMLAudioElement>(null);
  const element = (slot: Slot) => (slot === 0 ? first.current : second.current);
  const { track, sent, decide } = usePlayback();
  const linked = usePlayer((state) => state.link !== null);
  const playing = usePlayer((state) => state.playing);
  const volume = usePlayer((state) => state.volume);
  const normalise = usePlayer((state) => state.normalise);
  const turn = usePlayer((state) => state.turn);
  const sleepAt = usePlayer((state) => state.sleep?.at ?? null);
  const automix = usePlayer((state) => state.automix && state.link === null);
  const follows = usePlayer((state) => (state.repeat === "one" || state.sleep?.choice === "track" ? undefined : upcomingTrack(state)));
  /** The mix out of this play of the track was called off by hand. */
  const calledOff = useDesk(({ dropped }) => dropped !== null && dropped.turn === turn && dropped.trackId === follows?.id);
  const mixPlan = useMixPlan(track, follows, { enabled: automix, off: calledOff, seeks: !!follows && startsAnywhere(follows, decide(follows)) });
  const { next, previous, setPlaying, markUnplayable } = usePlayer.getState();
  const [time, setTime] = useState(0);
  // Kept in the playhead and nowhere else, so what shows a track loading never sees a moment between two answers.
  const loading = usePlayhead((state) => state.loading);
  const setLoading = (stage: LoadStage | null) => usePlayhead.setState({ loading: stage });

  /** Which element plays the current track. The other is the spare. */
  const live = useRef<Slot>(0);
  const goLive = (slot: Slot) => {
    live.current = slot;
    useDesk.setState({ live: slot });
  };
  const clocks = useRef<[Clock, Clock]>([atStart, atStart]);
  /** What the live element has loaded, to tell a new play from the same one loaded again. */
  const loaded = useRef<{ trackId: number; turn: number } | undefined>(undefined);
  /** The address of the track the spare has got ready, if any, and how far in it is to start. Only one that is to be mixed in starts anywhere but 0. */
  const ahead = useRef<{ url: string; at: number } | null>(null);
  /** Seconds the coming handover should fade over. Set as a crossfade starts, and used once. */
  const fadeNext = useRef(0);
  /** False once a browser has refused to start the spare from script. Then every track loads on the one element. */
  const canHandOver = useRef(true);
  /** Each element's share of the volume: how much its track is turned down to match the rest, and where a fade has it. */
  const levels = useRef<[number, number]>([1, 1]);
  const gains = useRef<[number, number]>([1, 1]);
  /** The channel strips both elements run through, once something has needed them. Kept: an element can't be taken back out. */
  const mixer = useRef<Mixer | null>(null);
  const opening = useRef<Promise<Mixer | null> | null>(null);
  /** The mix that is under way or waiting for its moment, and the track it brings in. */
  const mix = useRef<(Mix & { trackId: number }) | null>(null);
  /** Stops the live element easing back to its own speed after a mix. */
  const easing = useRef<ReturnType<typeof easeSpeed> | null>(null);
  /** False after a seek that may not have landed where the browser says. Beats can't be matched to that. */
  const exact = useRef(true);
  const fades = useRef<[ReturnType<typeof setInterval> | undefined, ReturnType<typeof setInterval> | undefined]>([undefined, undefined]);
  /** Tracks in a row that couldn't be played. */
  const failures = useRef(0);
  /** Counts plays, so each is recorded once however often its stream is loaded (a seek, a change of quality). */
  const plays = useRef(0);
  const recordedPlay = useRef(0);
  const queryClient = useQueryClient();
  // A recorded play changes the counts on track rows and the Most played list, so the ones on screen ask again.
  const recordPlay = useMutation(
    trpc.library.recordPlay.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries(trpc.library.trackRows.pathFilter());
        void queryClient.invalidateQueries(trpc.library.mostPlayed.pathFilter());
      },
    }),
  );

  // The saved queue and preferences are read after mount so the first render matches the server's.
  useEffect(() => void usePlayer.persist.rehydrate(), []);

  const applyVolume = (slot: Slot) => {
    const audio = element(slot);
    if (audio) audio.volume = Math.min(1, Math.max(0, usePlayer.getState().volume * levels.current[slot] * gains.current[slot]));
  };
  /** Ends any fade on an element and leaves it at `gain`. */
  const settle = (slot: Slot, gain: number) => {
    clearInterval(fades.current[slot]);
    fades.current[slot] = undefined;
    gains.current[slot] = gain;
    applyVolume(slot);
  };
  /** Moves an element's gain to `to` over `seconds`. */
  const fade = (slot: Slot, to: number, seconds: number, done?: () => void) => {
    clearInterval(fades.current[slot]);
    const from = gains.current[slot];
    const began = performance.now();
    fades.current[slot] = setInterval(() => {
      const along = Math.min(1, (performance.now() - began) / (seconds * 1000));
      gains.current[slot] = from + (to - from) * along;
      applyVolume(slot);
      if (along < 1) return;
      settle(slot, to);
      done?.();
    }, fadeStep);
  };
  /** Empties an element: whatever it was playing or holding ready is gone, and it is back at full gain. */
  const retire = (slot: Slot) => {
    const audio = element(slot);
    if (audio) unload(audio);
    settle(slot, 1);
  };

  /** Where the track that follows the current one streams from, as the queue stands. Null when nothing follows. */
  const upcomingUrl = () => {
    const upcoming = upcomingTrack(usePlayer.getState());
    return upcoming ? webStreamUrl(upcoming.id, decide(upcoming)) : null;
  };
  /** Gets the next track ready on the spare, `at` seconds in, unless it already is or the spare is still fading the last one out. */
  const prepare = (at = 0) => {
    const slot = other(live.current);
    const spare = element(slot);
    const upcoming = upcomingTrack(usePlayer.getState());
    if (!spare || !upcoming || !canHandOver.current || fades.current[slot] !== undefined || usePlayer.getState().sleep?.choice === "track") return;
    const as = decide(upcoming);
    const url = webStreamUrl(upcoming.id, as);
    if (ahead.current?.url === url && ahead.current.at === at) return;
    ahead.current = { url, at };
    settle(slot, 1);
    spare.preload = "auto";
    clocks.current[slot] = pointAt(spare, upcoming.id, as, at, "new");
    spare.load();
  };
  /** Whether the spare holds the track that follows, loaded far enough to start. */
  const spareIsReady = () => {
    const spare = element(other(live.current));
    return !!spare && canHandOver.current && !spare.error && ahead.current !== null && ahead.current.url === upcomingUrl();
  };

  /** Both elements through a mixer, made on first use. Null where the browser won't have one, or not yet: it is asked for again on the next call. */
  const mixing = () =>
    (opening.current ??= (async () => {
      const [a, b] = [first.current, second.current];
      const opened = a && b ? await openMixer([a, b]) : null;
      opened?.setVolume(usePlayer.getState().volume * levels.current[live.current]);
      opened?.setAutomix(usePlayer.getState().automix);
      mixer.current = opened;
      if (!opened) opening.current = null;
      return opened;
    })());

  /** Ends any mix and what follows from one: whatever is on the spare goes, and the live track plays on by itself, flat, and at its own speed: at once, or with `ease` by gliding back to it. */
  const endMix = (ease = false) => {
    if (!ease) easing.current?.();
    if (!ease) easing.current = null;
    mixPlan.forget();
    if (!mix.current) return;
    mix.current.stop();
    mix.current = null;
    useDesk.setState({ mix: null, without: null });
    ahead.current = null;
    retire(other(live.current));
    const audio = element(live.current);
    if (audio && ease) easing.current ??= easeSpeed(audio);
    else if (audio) audio.playbackRate = 1;
    mixer.current?.set.forEach((turn) => turn(flat));
  };

  /** The mix out of the current track as it stands `now` seconds in, shown on the desk (`mix-desk.ts`). Not while one is under way, which is shown already. */
  const showMix = (now: number) => {
    const plan = automix && follows ? mixPlan.plan(now, exact.current) : null;
    const shown = useDesk.getState();
    const without = plan ? null : mixPlan.without;
    if (track && follows && plan && (shown.mix?.plan !== plan || shown.mix.out !== live.current)) {
      useDesk.setState({ mix: { plan, from: track, to: follows, out: live.current, swapped: false }, without });
    } else if (!plan && (shown.mix || shown.without !== without)) useDesk.setState({ mix: null, without });
    return plan;
  };

  /** Gets the next track ready on the spare and sets the mix into it going. It starts by itself when the current track gets there. */
  const armMix = (plan: MixPlan, upcoming: WebTrack) => {
    const { current: desk } = mixer;
    const from = live.current;
    const to = other(from);
    const [out, into] = [element(from), element(to)];
    if (!desk || !out || !into || !sent) return;
    prepare(plan.entry);
    if (!spareIsReady()) return;
    const upcomingSent = decide(upcoming);
    levels.current[to] = levelFor(upcoming, normalise);
    applyVolume(to);
    const deckAt = (slot: Slot, audio: HTMLAudioElement, as: StreamDecision) => ({
      audio,
      set: desk.set[slot],
      position: () => heardOf(clocks.current[slot], audio, desk) - (as.transcode && as.format === "aac" ? aacDelay : 0),
    });
    const source = ahead.current?.url;
    mix.current = {
      trackId: upcoming.id,
      ...runMix({
        plan,
        out: deckAt(from, out, sent),
        into: deckAt(to, into, upcomingSent),
        latency: desk.latency,
        isWanted: () => {
          const now = usePlayer.getState();
          return now.automix && now.repeat !== "one" && now.sleep?.choice !== "track" && upcomingUrl() === source;
        },
        onGlide: () => {
          easing.current?.(true);
          easing.current = null;
        },
        onSwap: next,
        onDone: () => {
          mix.current = null;
          useDesk.setState({ mix: null, without: null });
          retire(from);
          desk.set[from](flat);
          desk.set[to](flat);
          easing.current = easeSpeed(into);
        },
        onFail: () => {
          endMix(true);
          // One that was asked for by skipping goes on to the next track all the same.
          if (useDesk.getState().skipping === turn && upcomingUrl()) next();
        },
      }),
    };
  };

  /** Loads the current track on an element from `at` seconds in: the same play carrying on, unless `play` says it is a new one. */
  const load = (audio: HTMLAudioElement, at: number, play: "new" | "on" = "on") => {
    if (!track || !sent) return;
    clocks.current[live.current] = loadStream(audio, track.id, sent, at, play);
    exact.current = at === 0 || sent.transcode || seeksExactly(track);
    usePlayhead.setState({ turn, loading: "asked", fetched: at });
    setTime(at);
  };

  /** Shows the current track where the element that has just become live has it. */
  const takeOver = (audio: HTMLAudioElement) => {
    const clock = clocks.current[live.current];
    setTime(positionOf(clock, audio));
    usePlayhead.setState({
      turn,
      loading: audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA ? "answered" : null,
      fetched: fetchedTo(clock, audio, track?.duration ?? 0),
    });
  };

  const trackId = track?.id;
  // Where the current track streams from. It changes with the track, and with what the track is sent as.
  const source = track && sent ? webStreamUrl(track.id, sent) : null;
  const onSource = useEffectEvent(() => {
    const from = live.current;
    const audio = element(from);
    if (!audio) return;
    if (!track || !sent) {
      loaded.current = undefined;
      endMix();
      ahead.current = null;
      retire(other(from));
      unload(audio);
      if (!linked) usePlayhead.setState({ turn, loading: null, fetched: 0 });
      return;
    }
    // The same track from another address, without having been chosen again, is a change of quality or format, or a
    // file that failed and is now converted. Not a new play: it carries on from where it was.
    const samePlay = loaded.current?.trackId === track.id && loaded.current.turn === turn;
    if (!samePlay) plays.current++;
    loaded.current = { trackId: track.id, turn };
    if (samePlay) {
      endMix();
      return load(audio, audio.ended ? 0 : positionOf(clocks.current[from], audio));
    }

    const to = other(from);
    const spare = element(to);
    const seconds = fadeNext.current;
    fadeNext.current = 0;
    // A track played from a point on its row's waveform starts there, so it can't be the spare, which is at the start.
    const startAt = takeStartAt(track.id);
    exact.current = true;
    easing.current?.();
    easing.current = null;
    // Mid mix into this very track: it is running already, so it only takes over. The mix goes on to its end, or ends
    // quickly when it was skipped to before its time.
    if (mix.current?.isRunning() && mix.current.trackId === track.id && ahead.current?.url === source && spare && startAt === 0) {
      ahead.current = null;
      goLive(to);
      useDesk.setState(({ mix: shown }) => ({ mix: shown && { ...shown, swapped: true } }));
      mixPlan.forget();
      mix.current.hurry();
      takeOver(spare);
      return;
    }
    // One that hasn't started yet leaves the track it got ready where it is, to be handed over to below.
    if (mix.current && !mix.current.isRunning()) {
      mix.current.stop();
      mix.current = null;
      mixer.current?.set.forEach((turn) => turn(flat));
    } else endMix();
    mixPlan.forget();
    if (!spare || !canHandOver.current || spare.error || ahead.current?.url !== source || ahead.current.at > 0 || startAt > 0) {
      // Not the track that was got ready (the queue changed, or something else was chosen), or got ready part way in, so it loads here and the
      // spare is dropped, along with a track still fading out on it.
      if (ahead.current !== null || fades.current[to] !== undefined) retire(to);
      ahead.current = null;
      settle(from, 1);
      return load(audio, Math.min(startAt, Math.max(track.duration - 2, 0)), "new");
    }

    // The handover: the spare has this track ready, so it becomes the live element.
    ahead.current = null;
    goLive(to);
    levels.current[to] = levelFor(track, normalise);
    if (seconds > 0) {
      fade(to, 1, seconds);
      fade(from, 0, seconds, () => retire(from));
    } else {
      retire(from);
      settle(to, 1);
    }
    takeOver(spare);
    if (!usePlayer.getState().playing) return;
    spare.play().catch((error: unknown) => {
      if (!(error instanceof DOMException && error.name === "NotAllowedError")) return;
      // This browser only lets script play the element the listener started. Go back to it, and stop handing over.
      canHandOver.current = false;
      retire(to);
      goLive(from);
      settle(from, 1);
      // Asked for as a new play: the spare may not have reached the server yet, and a play logged twice beats one missed.
      clocks.current[from] = loadStream(audio, track.id, sent, 0, "new");
    });
  });
  // `turn` as well as the address: choosing the track that is already playing (its row, Next onto a second copy) starts it over.
  useEffect(() => onSource(), [source, turn]);

  const onPlaying = useEffectEvent((isPlaying: boolean) => {
    const audio = element(live.current);
    if (!audio || linked) return;
    const spare = other(live.current);
    if (isPlaying) {
      // The system can stop the mixer (another app took the sound), and with it everything routed through it.
      if (mixer.current && mixer.current.context.state !== "running") void mixer.current.context.resume().catch(() => undefined);
      // One that has run out stays quiet: playing it would start it over.
      if (mix.current?.isRunning() && !element(spare)?.ended) void element(spare)?.play().catch(() => undefined);
      return start(audio);
    }
    audio.pause();
    // A mix is held where it is, and goes on from there.
    if (mix.current) return element(spare)?.pause();
    // A pause cuts a crossfade short: the outgoing track stops with the rest, and the spare keeps quiet.
    if (fades.current[spare] !== undefined) retire(spare);
    else element(spare)?.pause();
    settle(live.current, 1);
  });
  useEffect(() => {
    if (trackId !== undefined) onPlaying(playing);
  }, [playing, trackId]);

  const level = track ? levelFor(track, normalise) : 1;
  // After the handover above, so the new track's level goes to the element that now plays it. A track fading out keeps its own.
  useEffect(() => {
    levels.current[live.current] = level;
    applyVolume(0);
    applyVolume(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `applyVolume` reads refs and the store, and is new every render.
  }, [volume, level, trackId, turn]);

  // Automix needs the mixer from the first play it can have one: opening it as a mix starts would be heard.
  const onMixing = useEffectEvent(() => void mixing());
  useEffect(() => {
    if (automix && playing) onMixing();
    mixer.current?.setAutomix(automix);
  }, [automix, playing]);

  // The sleep timer, when it is set to a time. "End of track" is seen to where a track ends.
  useEffect(() => {
    if (sleepAt === null) return;
    const timer = setTimeout(
      () => {
        usePlayer.getState().setPlaying(false);
        usePlayer.getState().setSleep(null);
      },
      Math.max(0, sleepAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [sleepAt]);

  const duration = track?.duration ?? 0;
  const seek = (seconds: number) => {
    const to = Math.max(0, seconds);
    if (linked) {
      linkedSeek(to);
      return setTime(to);
    }
    const audio = element(live.current);
    if (!audio || !sent) return;
    endMix();
    useDesk.setState({ skipping: null });
    if (!sent.transcode && track) exact.current = to === 0 || seeksExactly(track);
    // A converted stream can't be sought, so it is loaded again from there. Never from the very end, which would be an empty stream.
    if (sent.transcode) load(audio, Math.min(to, Math.max(duration - 2, 0)));
    // A file that hasn't loaded far enough to seek is moved when it has.
    else if (audio.readyState === 0) clocks.current[live.current] = { offset: 0, seekOnLoad: to };
    else audio.currentTime = to;
    setTime(to);
    showMix(to);
  };
  useEffect(() => {
    if (!linked) return;
    const timer = setInterval(() => setTime(linkedPosition()), 250);
    return () => clearInterval(timer);
  }, [linked]);
  // Where the track is, and the way to move it, for what draws the track outside the console (its row's waveform).
  // The way to move it is one that never changes, so publishing it doesn't wake every row.
  useEffect(() => usePlayhead.setState({ trackId: track?.id ?? null, time }), [track?.id, time]);
  const latestSeek = useRef(seek);
  useLayoutEffect(() => {
    latestSeek.current = seek;
  });
  useEffect(() => {
    usePlayhead.setState({
      seek: (seconds) => latestSeek.current(seconds),
      position: () => {
        const { link, queue, index, turn } = usePlayer.getState();
        if (link) return linkedPosition();
        const current = queue[index]?.id;
        const audio = live.current === 0 ? first.current : second.current;
        if (audio && loaded.current?.trackId === current && loaded.current?.turn === turn) return Math.max(0, heardOf(clocks.current[live.current], audio, mixer.current));
        // Chosen this moment and not loaded yet.
        const { startAt } = usePlayhead.getState();
        return startAt && startAt.trackId === current ? startAt.seconds : 0;
      },
    });
    return () => usePlayhead.setState({ seek: null, position: () => 0 });
  }, []);

  /** Exactly how far into the current track it is, read from the element: for drawing in step with the sound, once a frame. */
  const position = () => {
    if (linked) return linkedPosition();
    const audio = element(live.current);
    return audio ? Math.max(0, heardOf(clocks.current[live.current], audio, mixer.current)) : 0;
  };

  // The mix is worked out as soon as it can be, also before the track is played.
  const onPlan = useEffectEvent(() => {
    if (!mix.current) showMix(position());
  });
  useEffect(() => onPlan(), [trackId, turn, follows?.id, automix, calledOff, mixPlan.without]);

  // What the Mix view reads once a frame, and its way to call a mix off.
  const onLook = useEffectEvent(() => {
    return {
      now: position(),
      isMixing: mix.current?.isRunning() ?? false,
      speed: element(live.current)?.playbackRate ?? 1,
      channels: mixer.current?.channels ?? null,
    };
  });
  const onCallOff = useEffectEvent(() => {
    if (!follows || useDesk.getState().mix?.swapped) return;
    useDesk.setState({ dropped: { turn, trackId: follows.id }, skipping: null });
    mixPlan.forget();
    mix.current?.drop();
  });
  // Next was pressed. The mix it asks for is left on the desk, and starts like any other once the spare has the track.
  const onMixOn = useEffectEvent(() => {
    const isRunning = mix.current?.isRunning() ?? false;
    const { mix: shown, skipping } = useDesk.getState();
    // Pressed again, or with the next track coming in already, there is nothing more to wait for.
    if (!automix || !follows || !playing || !mixer.current || skipping === turn || (isRunning && !shown?.swapped)) return false;
    // The last track may still be going out, on the deck the next one needs.
    if (isRunning) mix.current?.sendOff();
    else endMix(true);
    const now = position();
    if (!mixPlan.hasten(now, exact.current)) return false;
    useDesk.setState({ skipping: turn });
    const plan = isRunning ? null : showMix(now);
    if (plan) armMix(plan, follows);
    return true;
  });
  useEffect(() => {
    useDesk.setState({ look: () => onLook(), callOff: () => onCallOff(), mixOn: () => onMixOn() });
    return () => useDesk.setState({ look: null, callOff: null, mixOn: null });
  }, []);

  /** The mixer's analyser, for visualisers to hear both decks. Must first be asked for after a click or key. */
  const listen = () => mixing().then((opened) => opened?.analyser ?? null);
  useEffect(() => mixer.current?.setVolume(volume * level), [volume, level]);

  /** Moves by so many seconds from where the track is now. */
  const seekBy = (seconds: number) => {
    if (track) seek(Math.min(position() + seconds, Math.max(duration - 1, 0)));
  };
  /** Previous, the way every player does it: back a track from the start of one, otherwise back to the start of this one. */
  const back = () => {
    if (usePlayer.getState().index > 0 && position() <= restartAfter) return previous();
    seek(0);
    setPlaying(true);
  };

  const onBack = useEffectEvent(back);
  const onSeek = useEffectEvent(seek);
  const onSeekBy = useEffectEvent(seekBy);
  // A media key on the last track leaves it playing, like the key on the deck, which is switched off there.
  const onSkip = useEffectEvent(() => {
    const { index, queue, repeat } = usePlayer.getState();
    if (index < queue.length - 1 || repeat !== "off") skip();
  });
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.metadata = track
      ? new MediaMetadata({
          title: track.title,
          artist: track.artistName,
          album: track.albumName,
          artwork: [{ src: `/api/cover/track/${track.id}?size=512`, sizes: "512x512", type: "image/jpeg" }],
        })
      : null;
    navigator.mediaSession.setActionHandler("nexttrack", () => onSkip());
    navigator.mediaSession.setActionHandler("previoustrack", () => onBack());
    navigator.mediaSession.setActionHandler("seekto", ({ seekTime }) => {
      if (seekTime !== undefined) onSeek(seekTime);
    });
    // The lock screen, Control Center and headphones play and pause the queue, not whichever element they last saw,
    // which with two decks for crossfading may be the spare.
    navigator.mediaSession.setActionHandler("play", () => setPlaying(true));
    navigator.mediaSession.setActionHandler("pause", () => setPlaying(false));
    navigator.mediaSession.setActionHandler("seekbackward", ({ seekOffset }) => onSeekBy(-(seekOffset ?? 10)));
    navigator.mediaSession.setActionHandler("seekforward", ({ seekOffset }) => onSeekBy(seekOffset ?? 10));
  }, [track, setPlaying]);
  // What the system shows: playing or paused, and where the track is, so its scrubber moves on its own and agrees with ours.
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.playbackState = track ? (playing ? "playing" : "paused") : "none";
  }, [track, playing]);
  useEffect(() => {
    if (!("mediaSession" in navigator) || !track || !(duration > 0)) return;
    try {
      navigator.mediaSession.setPositionState({ duration, position: Math.min(Math.max(time, 0), duration), playbackRate: 1 });
    } catch {
      // Safari refuses a position a moment past the end while a track hands over; the next tick puts it right.
    }
  }, [track, duration, time]);

  // While something plays, the browser tab is named after it. The page's own title is kept for when it stops, and
  // put under the track again whenever the page changes it.
  const nowPlaying = track && playing ? `${track.title} · ${track.artistName}` : null;
  useEffect(() => {
    if (!nowPlaying) return;
    let pageTitle = document.title;
    const show = () => {
      if (document.title === nowPlaying) return;
      pageTitle = document.title;
      document.title = nowPlaying;
    };
    show();
    const observer = new MutationObserver(show);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      document.title = pageTitle;
    };
  }, [nowPlaying]);

  /** One of the two elements' props. Only the live element is listened to; the spare loads and fades in silence. */
  const deck = (slot: Slot): ComponentProps<"audio"> => {
    const isLive = () => !linked && slot === live.current;
    const follow = (audio: HTMLAudioElement) => {
      if (isLive() && track && clocks.current[slot].seekOnLoad === null) usePlayhead.setState({ fetched: fetchedTo(clocks.current[slot], audio, track.duration) });
    };
    return {
      ref: slot === 0 ? first : second,
      preload: "none",
      onLoadStart: (event) => {
        if (!isLive()) return;
        setLoading("asked");
        setTime(positionOf(clocks.current[slot], event.currentTarget));
      },
      // Ran out of sound part way in, or was moved to a part that isn't here yet.
      onWaiting: (event) => isLive() && setLoading(event.currentTarget.readyState === 0 ? "asked" : "answered"),
      onProgress: (event) => {
        const audio = event.currentTarget;
        follow(audio);
        // A stall straight after a seek isn't always announced, so it is looked for while more is arriving.
        if (isLive() && !audio.paused && !audio.ended && audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA && !usePlayhead.getState().loading) setLoading("answered");
      },
      onCanPlay: (event) => {
        if (isLive() && event.currentTarget.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) setLoading(null);
        follow(event.currentTarget);
      },
      onPlaying: () => {
        if (!isLive()) return;
        usePlayhead.setState({ loading: null, blocked: false });
        failures.current = 0;
      },
      onLoadedMetadata: (event) => {
        const { seekOnLoad } = clocks.current[slot];
        if (isLive() && usePlayhead.getState().loading) setLoading("answered");
        if (seekOnLoad === null) return;
        clocks.current[slot] = atStart;
        event.currentTarget.currentTime = seekOnLoad;
      },
      onTimeUpdate: (event) => {
        if (!isLive() || !track) return;
        const audio = event.currentTarget;
        const now = positionOf(clocks.current[slot], audio);
        setTime(now);
        follow(audio);
        if (recordedPlay.current !== plays.current && now > 0 && now >= playedAfter(track.duration)) {
          recordedPlay.current = plays.current;
          recordPlay.mutate({ trackId: track.id });
        }
        // A mix is under way, or waits for its moment. It moves the queue on itself.
        if (mix.current) return;
        const plan = showMix(now);
        if (plan && follows && mixer.current) {
          if (now > plan.glide - readyAhead) armMix(plan, follows);
          return;
        }
        // A file knows its own length better than its tags do. A converted stream has none, so the tags it is.
        const remaining = (Number.isFinite(audio.duration) ? audio.duration : track.duration) - now;
        if (remaining > readyAhead) return;
        prepare();
        // A crossfade starts the next track under this one and moves the queue on; the handover then fades between them.
        const { crossfade, repeat, sleep } = usePlayer.getState();
        const spare = element(other(slot));
        const fits = crossfade > 0 && repeat !== "one" && sleep?.choice !== "track" && track.duration > crossfade * 3;
        if (!fits || !spare || audio.paused || fadeNext.current > 0 || remaining > crossfade || remaining < 0.5) return;
        if (!spareIsReady() || spare.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return;
        fadeNext.current = remaining;
        gains.current[other(slot)] = 0;
        applyVolume(other(slot));
        void spare.play().catch(() => undefined);
        next();
      },
      onEnded: () => {
        if (!isLive()) return;
        const ended = usePlayer.getState();
        if (ended.sleep?.choice === "track") {
          ended.setSleep(null);
          return setPlaying(false);
        }
        // Mid mix, the mix sees that this one ran out, and moves the queue on.
        if (mix.current) return;
        // The next track starts this instant if it is ready, without waiting for the queue to catch up.
        if (spareIsReady()) void element(other(slot))?.play().catch(() => undefined);
        // Repeating one track chooses it again, which starts it over as a new play.
        if (ended.repeat === "one") ended.jump(ended.index);
        else next();
        // The queue ran out. Playing a finished file starts it over; a converted stream has to be loaded again to do that.
        if (!usePlayer.getState().playing && sent?.transcode) seek(0);
      },
      onPlay: () => isLive() && setPlaying(true),
      // Paused from outside (media keys, headphones). Not the pause a track change causes while loading.
      onPause: (event) => {
        if (isLive() && event.currentTarget.readyState > 0 && !event.currentTarget.ended) setPlaying(false);
      },
      onError: (event) => {
        if (!isLive() || !track || !sent) return;
        const code = event.currentTarget.error?.code;
        // The browser said it plays this kind of file and then couldn't load or decode this one. Marking it
        // changes what it is sent as, so it loads again as a conversion and carries on from where it was.
        // That can happen once a track: a marked track is never sent as it is, so its next failure is reported.
        if (!sent.transcode && (code === MediaError.MEDIA_ERR_DECODE || code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED)) {
          markUnplayable(track.id);
          return;
        }
        setLoading(null);
        toast.error(`Couldn't play ${track.title}.`);
        // One bad file shouldn't stop the music, so the queue goes on. Two in a row means something bigger is wrong.
        const { index, queue } = usePlayer.getState();
        if (++failures.current < 2 && index < queue.length - 1) next();
        else setPlaying(false);
      },
    };
  };

  return { deck, track, sent, playing, time, duration, loading: playing && loading !== null, seek, seekBy, back, position, listen };
}

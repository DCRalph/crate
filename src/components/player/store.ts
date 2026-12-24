import { create } from "zustand";
import { persist } from "zustand/middleware";

import type { WebTrack } from "~/server/api/routers/library";
import type { TranscodeFormat } from "~/server/media/transcode";
import type { Normalise } from "~/lib/replay-gain";

/** The bitrates offered as a quality, in kbps, best first. "Original" (no limit) sits above them. */
export const qualities = [320, 256, 192, 128, 96];

/** The formats the web player converts to under a quality. A browser that kept MP3 from before is moved to AAC (`usePlayback`). */
export const webFormats = ["aac", "opus"] as const satisfies TranscodeFormat[];
export type WebFormat = (typeof webFormats)[number];

/** How volume is evened out: not at all, each track to the same level, or each album keeping its own quiet and loud tracks. */
export type { Normalise };

/** What happens at the end: stop, go round the queue again, or play the same track again. */
export type Repeat = "off" | "all" | "one";
const repeats: Repeat[] = ["off", "all", "one"];

/** What the sleep timer can be set to: minutes from now, or the end of the track that is playing. */
export type SleepChoice = 15 | 30 | 60 | "track";
export const sleepChoices: SleepChoice[] = [15, 30, 60, "track"];

/** Seconds one track can fade into the next. 0 is none: tracks follow each other with no gap. */
export const crossfades = [0, 2, 5, 8, 12];

/** A copy in a random order. */
function shuffled<T>(items: readonly T[]) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

/** The current track first, then every other track in a random order. */
const shuffledFrom = (tracks: WebTrack[], first: number) =>
  tracks.length ? [tracks[first]!, ...shuffled(tracks.filter((_, i) => i !== first))] : [];

const placeOf = (tracks: WebTrack[], track: WebTrack | undefined) => (track ? tracks.findIndex((item) => item.id === track.id) : -1);

/** What a browser had on when it was linked to another device, to put back afterwards. */
type Own = Pick<PlayerState, "queue" | "index" | "lineup" | "from" | "queuedAt" | "repeat" | "volume" | "volumeBeforeMute">;

type PlayerState = {
  /**
   * The device this one is linked to (`link.ts`), and what was on here before,
   * `seconds` in. All the rest of the store is then what that device has on,
   * and changing it changes it there. Null when the music plays here.
   */
  link: { id: string; name: string; own: Own; seconds: number } | null;
  /** What plays, in the order it plays. */
  queue: WebTrack[];
  /** Position of the current track in `queue`. */
  index: number;
  /** While shuffle is on, the queue in the order it was lined up, to go back to. Null when shuffle is off. */
  lineup: WebTrack[] | null;
  repeat: Repeat;
  /** Counts the times a track was chosen to play (a new queue, a jump, a skip). Choosing the track that is already playing starts it over. */
  turn: number;
  /** Where the queue was played from ("album:12", "playlist:5", "liked"), so that page's Play key can show it is the one playing. */
  from: string | null;
  /** When this queue was chosen (ms), so a queue saved on another device later than that can be offered. Null if unknown. */
  queuedAt: number | null;
  /** What the sleep timer was set to, and when it runs out if that is a time. Not kept across a reload. */
  sleep: { choice: SleepChoice; at: number | null } | null;
  /** Seconds of crossfade between tracks. */
  crossfade: number;
  /** Whether each track is mixed into the next as a DJ would (`automix.ts`). Where it can't be, the crossfade applies. */
  automix: boolean;
  playing: boolean;
  /** 0 to 1. */
  volume: number;
  /** What `volume` was before muting. */
  volumeBeforeMute: number;
  /** The most to stream at, in kbps. Null is the original file. */
  quality: number | null;
  /** What a track is converted to when it has to be. */
  format: WebFormat;
  normalise: Normalise;
  /** Tracks that failed to play as they are in this browser, by id. They are converted for the rest of the session. */
  unplayable: ReadonlySet<number>;
  /** Replaces the queue and starts playing at `startAt`. Left out, that is the first track, or any track when shuffle is on. `from` names the page it came from. */
  play: (tracks: WebTrack[], startAt?: number, from?: string) => void;
  /** Takes on a queue exactly as another device left it, in its order, at `index`. Shuffle stays as it was, with this order as its lineup. */
  carryOn: (tracks: WebTrack[], index: number, playing?: boolean) => void;
  /** Changes what is queued around the current track, which plays on. If it isn't among `tracks`, the one at `index` comes on. */
  arrange: (tracks: WebTrack[], index: number) => void;
  /** Adds to the end of the queue. Starts playing if nothing was queued. */
  enqueue: (tracks: WebTrack[]) => void;
  /** Adds straight after the current track. Starts playing if nothing was queued. */
  playNext: (tracks: WebTrack[]) => void;
  /** Shuffle on puts everything but the current track in a random order; off puts the queue back as it was lined up. */
  toggleShuffle: () => void;
  /** Off, then all, then one. */
  cycleRepeat: () => void;
  jump: (index: number) => void;
  remove: (index: number) => void;
  /** Empties the queue of everything but the current track, which carries on. */
  clear: () => void;
  /** Moves a queued track to another place. The current track stays current wherever it ends up. */
  move: (from: number, to: number) => void;
  /** Stops the music after so many minutes or at the end of this track. Null switches the timer off. */
  setSleep: (choice: SleepChoice | null) => void;
  setCrossfade: (seconds: number) => void;
  setAutomix: (automix: boolean) => void;
  /** On to the next track. Past the last one it goes round again when repeating, and stops otherwise. */
  next: () => void;
  previous: () => void;
  setPlaying: (playing: boolean) => void;
  setVolume: (volume: number) => void;
  /** Mutes, or goes back to the volume it was muted from. */
  toggleMute: () => void;
  setQuality: (quality: number | null) => void;
  setFormat: (format: WebFormat) => void;
  setNormalise: (normalise: Normalise) => void;
  markUnplayable: (trackId: number) => void;
  /** Keeps queued copies of a track in step when it is liked or unliked. */
  setStarred: (trackId: number, starred: boolean) => void;
};

/**
 * The play queue and the playback preferences. The audio element lives in
 * PlayerBar and follows this store. The queue, shuffle, repeat, volume and
 * preferences are kept in this browser and survive a reload; `playing`
 * doesn't, because browsers won't start audio without a click, and
 * `unplayable` starts empty each time.
 */
export const usePlayer = create<PlayerState>()(
  persist(
    (set, get) => ({
      link: null,
      queue: [],
      index: 0,
      lineup: null,
      repeat: "off",
      turn: 0,
      from: null,
      queuedAt: null,
      sleep: null,
      crossfade: 0,
      automix: false,
      playing: false,
      volume: 1,
      volumeBeforeMute: 1,
      quality: null,
      format: "aac",
      normalise: "off",
      unplayable: new Set(),
      play: (tracks, startAt, from = undefined) => {
        const common = { playing: tracks.length > 0, turn: get().turn + 1, from: from ?? null, queuedAt: Date.now() };
        if (get().lineup === null) set({ queue: tracks, index: startAt ?? 0, ...common });
        else set({ lineup: tracks, queue: shuffledFrom(tracks, startAt ?? Math.floor(Math.random() * tracks.length)), index: 0, ...common });
      },
      carryOn: (tracks, index, playing = true) =>
        set({ queue: tracks, index, lineup: get().lineup && tracks, playing, turn: get().turn + 1, from: null, queuedAt: Date.now() }),
      arrange: (tracks, index) => {
        const { queue, index: was, lineup, turn } = get();
        const current = queue[was];
        const kept = tracks[index]?.id === current?.id ? index : tracks.findIndex((track) => track.id === current?.id);
        const common = { queue: tracks, lineup: lineup && tracks };
        // The one that is on was taken out, so what is there instead comes on.
        if (kept < 0) set({ ...common, index, turn: turn + 1 });
        else set({ ...common, index: kept });
      },
      enqueue: (tracks) => {
        const { queue, lineup, play } = get();
        if (!queue.length) play(tracks);
        else set({ queue: [...queue, ...tracks], lineup: lineup && [...lineup, ...tracks] });
      },
      playNext: (tracks) => {
        const { queue, index, lineup, play } = get();
        if (!queue.length) return play(tracks, 0);
        set({
          queue: queue.toSpliced(index + 1, 0, ...tracks),
          lineup: lineup && lineup.toSpliced(placeOf(lineup, queue[index]) + 1, 0, ...tracks),
        });
      },
      toggleShuffle: () => {
        const { queue, index, lineup } = get();
        if (lineup === null) set({ lineup: queue, queue: shuffledFrom(queue, index), index: 0 });
        else set({ lineup: null, queue: lineup, index: Math.max(placeOf(lineup, queue[index]), 0) });
      },
      cycleRepeat: () => set({ repeat: repeats[(repeats.indexOf(get().repeat) + 1) % repeats.length] }),
      jump: (index) => set({ index, playing: true, turn: get().turn + 1 }),
      remove: (index) => {
        const { queue, index: current, lineup } = get();
        const next = queue.filter((_, i) => i !== index);
        const place = lineup ? placeOf(lineup, queue[index]) : -1;
        set({
          queue: next,
          lineup: lineup && lineup.filter((_, i) => i !== place),
          // Keep pointing at the same track when one before it goes.
          index: Math.min(index < current ? current - 1 : current, Math.max(next.length - 1, 0)),
          // Taking away the last track while it plays ends the music; it doesn't start the one before it.
          playing: index === current && index === queue.length - 1 ? false : get().playing,
        });
      },
      clear: () => {
        const { queue, index, lineup } = get();
        const kept = queue.slice(index, index + 1);
        set({ queue: kept, index: 0, lineup: lineup && kept });
      },
      move: (from, to) => {
        const { queue, index } = get();
        if (from === to || !queue[from] || to < 0 || to >= queue.length) return;
        const current = queue[index];
        const next = queue.toSpliced(from, 1).toSpliced(to, 0, queue[from]);
        // Found again by identity, since the same track can be queued twice.
        set({ queue: next, index: current ? next.indexOf(current) : 0 });
      },
      setSleep: (choice) => set({ sleep: choice === null ? null : { choice, at: choice === "track" ? null : Date.now() + choice * 60_000 } }),
      setCrossfade: (crossfade) => set({ crossfade }),
      setAutomix: (automix) => set({ automix }),
      next: () => {
        const { queue, index, repeat, turn } = get();
        if (index < queue.length - 1) set({ index: index + 1, playing: true, turn: turn + 1 });
        else if (repeat !== "off" && queue.length) set({ index: 0, playing: true, turn: turn + 1 });
        else set({ playing: false });
      },
      previous: () => set({ index: Math.max(get().index - 1, 0), playing: true, turn: get().turn + 1 }),
      setPlaying: (playing) => set({ playing: playing && get().queue.length > 0 }),
      // The last volume that wasn't silence is what unmuting goes back to, also after the slider was dragged to nothing.
      setVolume: (volume) => set(volume > 0 ? { volume, volumeBeforeMute: volume } : { volume }),
      toggleMute: () => {
        const { volume, volumeBeforeMute } = get();
        set(volume ? { volume: 0, volumeBeforeMute: volume } : { volume: volumeBeforeMute || 1 });
      },
      setQuality: (quality) => set({ quality }),
      setFormat: (format) => set({ format }),
      setNormalise: (normalise) => set({ normalise }),
      markUnplayable: (trackId) => set({ unplayable: new Set(get().unplayable).add(trackId) }),
      setStarred: (trackId, starred) => {
        const mark = (tracks: WebTrack[]) => tracks.map((track) => (track.id === trackId ? { ...track, starred } : track));
        const { queue, lineup } = get();
        set({ queue: mark(queue), lineup: lineup && mark(lineup) });
      },
    }),
    {
      name: "crate-player",
      partialize: ({ link, queue, index, lineup, repeat, from, queuedAt, crossfade, automix, volume, volumeBeforeMute, quality, format, normalise }) => ({
        queue,
        index,
        lineup,
        repeat,
        from,
        queuedAt,
        crossfade,
        automix,
        volume,
        volumeBeforeMute,
        quality,
        format,
        normalise,
        // While linked, all of that is the other device's. This browser keeps its own.
        ...link?.own,
      }),
      // Rehydrated by PlayerBar after mount, so the server and first client render agree.
      skipHydration: true,
    },
  ),
);

export const useCurrentTrack = () => usePlayer((state) => state.queue[state.index]);

/** The track that follows the current one by itself, as the queue stands. Undefined when nothing does. */
export const upcomingTrack = ({ queue, index, repeat }: Pick<PlayerState, "queue" | "index" | "repeat">) =>
  repeat === "one" ? queue[index] : (queue[index + 1] ?? (repeat === "all" ? queue[0] : undefined));

/** Whether Next has anywhere to go: a later track, or the start again when repeating. */
export const useCanSkip = () =>
  usePlayer((state) => state.index < state.queue.length - 1 || (state.repeat !== "off" && state.queue.length > 0));

/** What is being fetched from the server to be played (`from` names the list) or queued (null), for whatever shows that it is on its way. */
export const useAsked = create<{ asked: { from: string | null; turn: number } | null }>()(() => ({ asked: null }));

let asks = 0;

/** Runs what fetches tracks, showing until it is done that they are on their way. */
export async function askForTracks<T>(fetch: () => Promise<T>, from: string | null = null) {
  const ask = ++asks;
  useAsked.setState({ asked: { from, turn: usePlayer.getState().turn } });
  try {
    return await fetch();
  } finally {
    if (ask === asks) useAsked.setState({ asked: null });
  }
}

let requests = 0;

/**
 * Plays what `load` fetches, for a tile whose tracks aren't on the page yet.
 * A slow answer never undoes a later choice: it is dropped if another tile
 * was pressed, or anything else was chosen to play, while it was on its way.
 * An empty answer leaves the queue alone. Says which of those happened.
 */
export async function playWhenLoaded(load: () => Promise<WebTrack[]>, from: string): Promise<"played" | "empty" | "superseded"> {
  const request = ++requests;
  const { turn } = usePlayer.getState();
  // Played before the asking is over, so there is no moment in between with nothing on its way.
  return askForTracks(async () => {
    const tracks = await load();
    if (request !== requests || usePlayer.getState().turn !== turn) return "superseded";
    if (!tracks.length) return "empty";
    usePlayer.getState().play(tracks, undefined, from);
    return "played";
  }, from);
}

/**
 * For a Play key that stands for a whole album, playlist or list. `mine` is
 * true while the queue is the one played from `from`, and `sounding` while it
 * is also playing, which is when the key should read Pause. `toggle` pauses
 * or resumes it, and is only for when `mine` is true.
 */
export function usePlayingFrom(from: string) {
  const mine = usePlayer((state) => state.from === from && state.queue.length > 0);
  const sounding = usePlayer((state) => state.from === from && state.playing);
  return { mine, sounding, toggle: () => usePlayer.getState().setPlaying(!usePlayer.getState().playing) };
}

/** Forgets the queue, in this tab and in what the browser keeps, for when the person signs out. Their preferences stay. */
export function forgetQueue() {
  usePlayer.setState({ link: null, queue: [], index: 0, lineup: usePlayer.getState().lineup && [], playing: false, from: null, queuedAt: null, sleep: null });
}

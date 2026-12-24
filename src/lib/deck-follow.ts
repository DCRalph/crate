import type { inferRouterInputs, inferRouterOutputs } from "@trpc/server";

import type { AppRouter } from "~/server/api/root";
import { reportedQueue, type RackDeck, type RackNews } from "./deck-link";

// A player that is linked to another device's deck (the website or the iOS
// app, both use this). Its own player makes no sound: it is a picture of the
// other one. What is done here is worked out from how the picture changed and
// sent there, and what happens there is drawn here. Plain code: each player
// says how to read it, how to draw on it and how to reach the server.

type Inputs = inferRouterInputs<AppRouter>["decks"];
type Outputs = inferRouterOutputs<AppRouter>["decks"];
export type DeckCommand = Inputs["send"]["command"];
type Track = Outputs["queue"]["tracks"][number];
type Controls = NonNullable<RackDeck["controls"]>;

/** What a linked player shows, as far as the other device needs telling. */
export type Followed = {
  queue: Track[];
  index: number;
  /** Counts the times a track was chosen here. The same track chosen again starts over. */
  turn: number;
  playing: boolean;
  volume: number;
  repeat: Controls["repeat"];
};

/** What the other device has on now, to be drawn. `queue` is left out when it is the one already drawn. */
export type FollowedNow = Omit<Followed, "queue" | "turn"> & { queue?: Track[]; loading: boolean };

const isSameQueue = (a: Track[], b: Track[]) => a === b || (a.length === b.length && a.every((track, i) => track.id === b[i]?.id));

/** What to ask of the other device so that it goes from `was` to `now`. `startMs` is where a track just chosen starts. */
export function commandsFor(was: Followed, now: Followed, startMs: number): DeckCommand[] {
  const commands: DeckCommand[] = [];
  let { playing } = was;
  const { from, to } = reportedQueue(now.queue.length, now.index);
  const trackIds = () => now.queue.slice(from, to).map((track) => track.id);
  const index = now.index - from;
  const isSame = isSameQueue(was.queue, now.queue);
  if (!now.queue.length) {
    if (!isSame) commands.push({ type: "clear" });
    playing = false;
  } else if (now.turn !== was.turn) {
    const place = { index, positionMs: Math.round(startMs), playing: now.playing };
    commands.push(isSame ? { type: "jump", ...place } : { type: "load", trackIds: trackIds(), ...place });
    playing = now.playing;
  } else if (!isSame) commands.push({ type: "queue", trackIds: trackIds(), index });
  if (now.playing !== playing) commands.push({ type: now.playing ? "play" : "pause" });
  if (now.volume !== was.volume) commands.push({ type: "volume", volume: now.volume });
  if (now.repeat !== was.repeat) commands.push({ type: "repeat", repeat: now.repeat });
  return commands;
}

/** How long the other device can be missing before the link is let go of: it may be loading its page again, or the server starting. */
const missingMs = 30_000;

type Follow = {
  /** The deck to follow. */
  id: string;
  /** Whether what is on here goes with the link, instead of what is on there being taken up. */
  bring: boolean;
  send: (input: Inputs["send"]) => Promise<Outputs["send"]>;
  queue: (input: Inputs["queue"]) => Promise<Outputs["queue"]>;
  read: () => Followed;
  /** Where the track just chosen starts, in milliseconds. */
  startMs: () => number;
  draw: (now: FollowedNow) => void;
  /** The other device has gone for good, or is linked to another itself. */
  lost: () => void;
  /** Something asked of it couldn't be done, in words for the person. */
  failed: (message: string) => void;
};

export function followDeck({ id, bring, send, queue, read, startMs, draw, lost, failed }: Follow) {
  let stopped = false;
  /** What the other device has, as far as what is drawn here goes. A change from this is something done here. */
  let synced: Followed = read();
  // Brought along: as if it had all just been chosen. Its volume and repeat stay as they are there.
  if (bring) synced = { ...synced, queue: [], turn: synced.turn - 1, playing: false };
  let due = false;
  const outbox: DeckCommand[] = [];
  let sending = false;
  /** The first version of the rack that shows everything asked so far. Older news would undo it here. */
  let shownFrom = 0;
  let news: RackNews | null = null;
  /** Whether that news has yet to be drawn. */
  let isFresh = false;
  /** The other device's queue, and which it is. */
  let known: { queue: number; tracks: Track[] } | null = null;
  let fetching = false;
  let missing: ReturnType<typeof setTimeout> | undefined;
  let isBlocked = false;
  let clock = { ms: 0, at: 0, runs: false, end: Infinity };

  const positionMs = () => Math.min(clock.ms + (clock.runs ? Math.max(Date.now() - clock.at, 0) : 0), clock.end);
  const setClock = (ms: number, runs: boolean, at = Date.now(), end = clock.end) => (clock = { ms, at, runs, end });

  const lose = () => {
    if (stopped) return;
    stop();
    lost();
  };

  /** Draws the latest news, unless something done here is still on its way there: it would be undone for a moment. */
  const settle = () => {
    if (stopped || !news || !isFresh || due || sending || news.version < shownFrom) return;
    const deck = news.rack.find((other) => other.id === id);
    if (deck?.linkedTo) return lose();
    if (!deck?.controls) {
      isFresh = false;
      if (missing) return;
      missing = setTimeout(lose, missingMs);
      setClock(positionMs(), false);
      const { index, volume, repeat } = read();
      draw({ index, volume, repeat, playing: false, loading: false });
      synced = read();
      return;
    }
    clearTimeout(missing);
    missing = undefined;
    const { controls, track, playing } = deck;
    if (controls.queue !== known?.queue) {
      // A lower number is news from before the queue known here. The next has caught up.
      if (controls.queue > (known?.queue ?? 0)) void fetchQueue();
      return;
    }
    isFresh = false;
    const { tracks } = known;
    // A track of its queue that has gone from the library since isn't among these, which moves the ones after it.
    const index = tracks[controls.index]?.id === track?.id ? controls.index : Math.max(tracks.findIndex((other) => other.id === track?.id), 0);
    setClock(deck.positionMs ?? 0, playing && !controls.loading, news.at, deck.durationMs || Infinity);
    draw({
      ...(isSameQueue(read().queue, tracks) ? {} : { queue: tracks }),
      index,
      playing,
      loading: controls.loading,
      volume: controls.volume,
      repeat: controls.repeat,
    });
    synced = read();
    if (controls.blocked && !isBlocked) failed(`${deck.name} wants a click on its own page before it will play.`);
    isBlocked = controls.blocked;
  };

  const fetchQueue = async () => {
    if (fetching) return;
    fetching = true;
    try {
      const found = await queue({ id });
      if (found.queue > (known?.queue ?? 0)) known = found;
    } catch {
      // Asked for again with the next news.
      return;
    } finally {
      fetching = false;
    }
    settle();
  };

  const deliver = async () => {
    if (sending) return;
    sending = true;
    try {
      while (outbox.length && !stopped) {
        const command = outbox.shift()!;
        const { queue: sent } = read();
        const answer = await send({ id, command });
        shownFrom = answer.version;
        // Its queue is now the one sent, which needn't be fetched back. Not if only a part of it was.
        if ((command.type === "load" || command.type === "queue") && command.trackIds.length === sent.length && command.trackIds.every((trackId, i) => trackId === sent[i]?.id)) known = { queue: answer.queue, tracks: sent };
        if (command.type === "clear") known = { queue: answer.queue, tracks: [] };
      }
    } catch (error) {
      outbox.length = 0;
      if (stopped) return;
      const isGone = (error as { data?: { code?: string } | null }).data?.code === "NOT_FOUND";
      // Gone or only on its way back, which the rack will tell.
      failed(isGone ? "That device isn't there right now." : "Couldn't reach the server.");
      // Back to what was on there.
      isFresh = true;
    } finally {
      sending = false;
    }
    settle();
  };

  const ask = (commands: DeckCommand[]) => {
    for (const command of commands) {
      // Choosing something makes whatever was still waiting to be sent beside the point, but for the volume and repeat.
      if (command.type === "load" || command.type === "jump") {
        const kept = outbox.filter(({ type }) => type === "volume" || type === "repeat" || (command.type === "jump" && (type === "load" || type === "queue")));
        outbox.splice(0, Infinity, ...kept);
      }
      // Only the last of a run of these matters, as when a fader is dragged.
      else if (command.type === "volume" || command.type === "seek") {
        const at = outbox.findIndex(({ type }) => type === command.type);
        if (at >= 0) outbox.splice(at, 1);
      }
      outbox.push(command);
    }
    if (outbox.length) void deliver();
  };

  /** Asks for what was done here since last time. */
  const flush = () => {
    due = false;
    if (stopped) return;
    const now = read();
    const chosen = now.turn !== synced.turn;
    const start = chosen ? startMs() : 0;
    const commands = commandsFor(synced, now, start);
    synced = now;
    if (chosen) setClock(start, false, Date.now(), Infinity);
    else if (commands.some(({ type }) => type === "play" || type === "pause")) setClock(positionMs(), now.playing);
    ask(commands);
    settle();
  };

  const changed = () => {
    if (due || stopped) return;
    due = true;
    // One thing done here can be several changes to the player: they are looked at together.
    queueMicrotask(flush);
  };

  const stop = () => {
    stopped = true;
    clearTimeout(missing);
  };

  if (bring) changed();

  return {
    /** Call whenever the player here changes. */
    changed,
    /** The rack, each time there is news of it. */
    hear: (latest: RackNews) => {
      news = latest;
      isFresh = true;
      settle();
    },
    /** Moves the other device in its track. */
    seek: (seconds: number) => {
      setClock(Math.max(0, seconds * 1000), clock.runs);
      ask([{ type: "seek", positionMs: Math.max(0, Math.round(seconds * 1000)) }]);
    },
    /** How far into its track the other device is, in seconds. */
    position: () => positionMs() / 1000,
    stop,
  };
}
export type Following = ReturnType<typeof followDeck>;

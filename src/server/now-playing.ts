// What each person's apps are playing right now. In memory: it only matters
// while it lasts, and Crate runs as one server. Crate's own players are on the
// rack instead (`decks.ts`), whose viewers are told when an app's entry changes.

import { rackChanged } from "./decks";

/** What a client can say it is doing with a track. A stopped one is no longer listed. */
export const playStates = ["starting", "playing", "paused", "stopped"] as const;
export type PlayState = (typeof playStates)[number];

/** Where a client said it was in a track, from which its position now is worked out. */
export type Timeline = { state: Exclude<PlayState, "stopped">; positionMs: number; rate: number; durationMs: number };

type Player = { userId: string; username: string; client: string | null };
/** `reported` is false when it was only guessed from a stream. `until` is when it no longer counts. */
type Entry = Player & { trackId: number; at: number; until: number; reported: boolean; timeline?: Timeline };

const MOST_QUEUES = 500;

/** A queue as an app saved it: the one playing by its place, or by its id. */
type AppQueue = { trackIds: number[]; currentId: number | null; currentIndex: number | null; positionMs: number };

/** How long a client that gives no position counts as playing what it last named. */
const NAMED_MS = 10 * 60_000;
/** How long after a track should have ended its client may still be on it. */
const OVERRUN_MS = 30 * 60_000;

// Shared between the routes that load this file, which are bundled apart.
const state = globalThis as unknown as { crateNowPlaying?: Map<string, Entry>; crateAppQueues?: Map<string, AppQueue> };
const entries: Map<string, Entry> = (state.crateNowPlaying ??= new Map());
/** The queue each app last saved. The person's one saved queue may since be another device's. */
const queues: Map<string, AppQueue> = (state.crateAppQueues ??= new Map());
const keyOf = ({ userId, client }: Pick<Player, "userId" | "client">) => `${userId}\0${client}`;

function put(entry: Entry) {
  entries.set(keyOf(entry), entry);
  rackChanged(entry.userId);
}

/** The entry of a client, if it still counts. */
function current(player: Player, now: number) {
  const entry = entries.get(keyOf(player));
  return entry && entry.until > now ? entry : undefined;
}

/**
 * Notes that a client opened a track's stream. It is only a guess at what is
 * playing, since that may be the next track or a playlist being saved for
 * offline, so a client that says what it plays is believed over it.
 */
export function noteStream(player: Player, trackId: number, now = Date.now()) {
  if (current(player, now)?.reported) return;
  put({ ...player, trackId, at: now, until: now + NAMED_MS, reported: false });
}

/** Notes what a client says it is playing, and where it is in it when it says. */
export function notePlaying(player: Player, trackId: number, timeline?: Timeline, now = Date.now()) {
  const last = current(player, now);
  // The same track named without a position doesn't lose the one it has.
  if (!timeline && last?.timeline && last.trackId === trackId) return;
  const until = timeline ? now + Math.max(timeline.durationMs - timeline.positionMs, 0) / timeline.rate + OVERRUN_MS : now + NAMED_MS;
  put({ ...player, trackId, at: now, until, reported: true, timeline });
}

/** Notes that a client stopped a track. One that has already gone on to another stays on it: reports can arrive out of order. */
export function noteStopped(player: Player, trackId: number) {
  if (entries.get(keyOf(player))?.trackId !== trackId) return;
  entries.delete(keyOf(player));
  rackChanged(player.userId);
}

/** Keeps the queue an app saved, for picking up from it. */
export function noteQueue(player: Player, queue: AppQueue) {
  const key = keyOf(player);
  queues.delete(key);
  queues.set(key, queue);
  // The oldest goes, so names made up by a client can't grow this without bound.
  if (queues.size > MOST_QUEUES) queues.delete(queues.keys().next().value!);
}
export const queueOf = (player: Pick<Player, "userId" | "client">) => queues.get(keyOf(player));

/** Everything playing now, with each position as it is now. */
export function nowPlaying(now = Date.now()) {
  for (const [key, entry] of entries) if (entry.until <= now) entries.delete(key);
  return [...entries.values()].map(({ timeline, ...entry }) => ({ ...entry, timeline: timeline && { ...timeline, positionMs: positionAt(timeline, now - entry.at) } }));
}

/** Where a timeline is `elapsedMs` after it was reported: moved on while it plays, never past the end. */
function positionAt({ state, positionMs, rate, durationMs }: Timeline, elapsedMs: number) {
  if (state !== "playing") return positionMs;
  const position = Math.round(positionMs + elapsedMs * rate);
  return durationMs ? Math.min(position, Math.max(durationMs, positionMs)) : position;
}

/** Whether a track left at `positionMs` was played: past half of it, or four minutes in. */
export const heardEnough = (positionMs: number, durationMs: number) => positionMs >= Math.min(durationMs / 2 || Infinity, 4 * 60_000);

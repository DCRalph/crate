// What each person's apps are playing right now. In memory: it only matters
// while it lasts, and Crate runs as one server.

/** What a client can say it is doing with a track. A stopped one is no longer listed. */
export const playStates = ["starting", "playing", "paused", "stopped"] as const;
export type PlayState = (typeof playStates)[number];

/** Where a client said it was in a track, from which its position now is worked out. */
export type Timeline = { state: Exclude<PlayState, "stopped">; positionMs: number; rate: number; durationMs: number };

type Player = { userId: string; username: string; client: string | null };
/** `reported` is false when it was only guessed from a stream. `until` is when it no longer counts. */
type Entry = Player & { trackId: number; at: number; until: number; reported: boolean; timeline?: Timeline };

/** How long a client that gives no position counts as playing what it last named. */
const NAMED_MS = 10 * 60_000;
/** How long after a track should have ended its client may still be on it. */
const OVERRUN_MS = 30 * 60_000;

const entries = new Map<string, Entry>();
const keyOf = ({ userId, client }: Player) => `${userId}\0${client}`;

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
  entries.set(keyOf(player), { ...player, trackId, at: now, until: now + NAMED_MS, reported: false });
}

/** Notes what a client says it is playing, and where it is in it when it says. */
export function notePlaying(player: Player, trackId: number, timeline?: Timeline, now = Date.now()) {
  const last = current(player, now);
  // The same track named without a position doesn't lose the one it has.
  if (!timeline && last?.timeline && last.trackId === trackId) return;
  const until = timeline ? now + Math.max(timeline.durationMs - timeline.positionMs, 0) / timeline.rate + OVERRUN_MS : now + NAMED_MS;
  entries.set(keyOf(player), { ...player, trackId, at: now, until, reported: true, timeline });
}

/** Notes that a client stopped a track. One that has already gone on to another stays on it: reports can arrive out of order. */
export function noteStopped(player: Player, trackId: number) {
  if (entries.get(keyOf(player))?.trackId === trackId) entries.delete(keyOf(player));
}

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

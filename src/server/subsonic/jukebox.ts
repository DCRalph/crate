import "server-only";

import type { Scope } from "~/server/access";
import { decksOf, nowOf, sendToDeck, type Deck, type DeckCommand, type DeckNow } from "~/server/decks";
import { visibleTrackIds } from "~/server/library/queries";
import { SubsonicError } from "./respond";

// Subsonic's jukebox is the server's own loudspeaker, which Crate doesn't
// have. Its players are the next best thing: an app in jukebox mode controls
// whichever browser or iOS app of the person's is playing.

export const jukeboxActions = ["get", "status", "set", "start", "stop", "skip", "add", "clear", "remove", "shuffle", "setGain"] as const;
type Action = (typeof jukeboxActions)[number];
type Asked = { trackIds: number[]; index: number | undefined; offsetSeconds: number; gain: number | undefined };

/** The player an app in jukebox mode controls: one that is playing, else the one last controlled, else the one last used. */
export function jukeboxDeck(decks: Deck[]): Deck | undefined {
  const rank = (deck: Deck) => [Number(deck.now.playing), deck.sentAt, Number(deck.used), deck.at];
  return decks
    .filter((deck) => !deck.asleep && !deck.linkedTo)
    .sort((a, b) => {
      const [x, y] = [rank(a), rank(b)];
      const differs = x.findIndex((value, i) => value !== y[i]);
      return differs < 0 ? 0 : y[differs]! - x[differs]!;
    })[0];
}

/** What a jukebox action comes to for the player: null when it changes nothing. */
export function jukeboxCommand(now: DeckNow, action: Action, { trackIds, index, offsetSeconds, gain }: Asked): DeckCommand | null {
  /** Queues other tracks around the one that is on, which plays on if it is among them. */
  const queue = (ids: number[], at: number): DeckCommand => (ids.length ? { type: "queue", trackIds: ids, index: at } : { type: "clear" });
  switch (action) {
    case "get":
    case "status":
      return null;
    case "start":
      return { type: "play" };
    case "stop":
      return { type: "pause" };
    case "clear":
      return { type: "clear" };
    case "set":
      if (!now.trackIds.length && trackIds.length) return { type: "load", trackIds, index: 0, positionMs: 0, playing: false };
      return queue(trackIds, Math.max(trackIds.indexOf(now.trackIds[now.index] ?? -1), 0));
    case "add":
      if (!trackIds.length) return null;
      return now.trackIds.length ? queue([...now.trackIds, ...trackIds], now.index) : { type: "load", trackIds, index: 0, positionMs: 0, playing: false };
    case "skip":
      if (index === undefined || now.trackIds[index] === undefined) throw new SubsonicError(10, "index must be a place in the jukebox's playlist.");
      return { type: "jump", index, positionMs: Math.max(0, offsetSeconds) * 1000, playing: now.playing };
    case "remove": {
      if (index === undefined || now.trackIds[index] === undefined) throw new SubsonicError(10, "index must be a place in the jukebox's playlist.");
      const rest = now.trackIds.toSpliced(index, 1);
      return queue(rest, Math.min(index < now.index ? now.index - 1 : now.index, Math.max(rest.length - 1, 0)));
    }
    case "shuffle": {
      // What has played stays; what is to come is mixed.
      const played = now.trackIds.slice(0, now.index + 1);
      const mixed = now.trackIds.slice(now.index + 1).map((id) => ({ id, by: Math.random() })).sort((a, b) => a.by - b.by);
      return now.trackIds.length ? queue([...played, ...mixed.map(({ id }) => id)], now.index) : null;
    }
    case "setGain":
      if (gain === undefined || !(gain >= 0 && gain <= 1)) throw new SubsonicError(10, "gain must be between 0 and 1.");
      return { type: "volume", volume: gain };
  }
}

/** Does a jukebox action on the person's player, and returns what it has on after it. */
export async function runJukebox(scope: Scope, action: Action, asked: Asked) {
  const deck = jukeboxDeck(decksOf(scope.user.id));
  if (!deck) {
    if (action === "get" || action === "status") return { trackIds: [], status: { currentIndex: -1, playing: false, gain: 1, position: 0 } };
    throw new SubsonicError(0, "Open Crate in a browser or the iOS app first. The jukebox plays through it.");
  }
  const command = jukeboxCommand(nowOf(deck), action, { ...asked, trackIds: await visibleTrackIds(scope, asked.trackIds) });
  if (command) sendToDeck(scope.user.id, deck.id, command);
  const now = nowOf(deck);
  return {
    trackIds: now.trackIds,
    status: { currentIndex: now.trackIds.length ? now.index : -1, playing: now.playing, gain: now.volume, position: Math.floor(now.positionMs / 1000) },
  };
}

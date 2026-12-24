// The rack: every player of Crate's own that is open now (a browser tab, the
// iOS app), what each has on, and what has been asked of it. A player reports
// what it does and holds a request open, which is answered when anything on
// its person's rack changes or another device asks something of it. In
// memory: it only matters while the players are there, and Crate runs as one
// server. Subsonic apps aren't here, since they can't be told anything; what
// they say they play is in `now-playing.ts`.

/** What one device can ask of another's player. Queues are named by track id. */
export type DeckCommand =
  | { type: "play" }
  | { type: "pause" }
  | { type: "next" }
  | { type: "previous" }
  | { type: "seek"; positionMs: number }
  | { type: "volume"; volume: number }
  /** Goes to a place in the queue it has. */
  | { type: "jump"; index: number; positionMs: number; playing: boolean }
  /** Puts another queue on. */
  | { type: "load"; trackIds: number[]; index: number; positionMs: number; playing: boolean }
  /** Changes what is queued around the track that is on, which carries on. */
  | { type: "queue"; trackIds: number[]; index: number }
  | { type: "clear" };

/** What a player has on. */
export type DeckNow = {
  trackIds: number[];
  index: number;
  positionMs: number;
  durationMs: number;
  playing: boolean;
  /** 0 to 1. */
  volume: number;
  /** Whether Next has anywhere to go. */
  canSkip: boolean;
  /** Whether the browser refused to start the sound without a click there. */
  blocked: boolean;
};

export type DeckOwner = { userId: string; username: string };
type Identity = DeckOwner & {
  id: string;
  name: string;
  kind: "browser" | "phone";
  /** Which browser a tab is in, so that its tabs count as one device. */
  browser: string | null;
  /** Whether anything has been played on it since it was opened. */
  used: boolean;
};
export type Deck = Identity & {
  now: DeckNow;
  /** When `now` was true. */
  at: number;
  /** A phone whose app has been put to sleep: it can be picked up from, not told anything. */
  asleep: boolean;
  /** When its queue was last saved as the person's queue. */
  savedAt: Date | null;
  orders: { seq: number; command: DeckCommand }[];
  /** The number of the last thing asked of it, and when. */
  sent: number;
  sentAt: number;
  listening: number;
  leaving?: ReturnType<typeof setTimeout>;
};
type Room = { version: number; decks: Map<string, Deck>; wake: Set<() => void> };

/** How long a request is held with nothing to say. Under the minute many proxies allow. */
const HOLD_MS = 25_000;
/** How long after a player stops listening it is gone: enough to ask again on a poor connection. */
const GRACE_MS = 8_000;
/** How long a sleeping phone can still be picked up from. */
const ASLEEP_MS = 60 * 60_000;
/** How long a player has to do what it was asked before its own account of itself is believed again. */
const DOING_MS = 4_000;
/** Previous goes back a track only this early in one. The players' own rule. */
const RESTART_AFTER_MS = 3_000;

// Routes are bundled apart and may each load this file, so what they share is on globalThis.
const state = globalThis as unknown as { crateRacks?: Map<string, Room> };
const rooms: Map<string, Room> = (state.crateRacks ??= new Map());

function roomOf(userId: string): Room {
  let room = rooms.get(userId);
  // Counted from the time, so a restarted server never repeats a version a player has seen.
  if (!room) rooms.set(userId, (room = { version: Date.now(), decks: new Map(), wake: new Set() }));
  return room;
}

/** Says that something on a person's rack changed, to every player of theirs that is listening. */
export function rackChanged(userId: string) {
  const room = rooms.get(userId);
  if (!room) return;
  room.version++;
  for (const wake of [...room.wake]) wake();
}

/** Takes a player off the rack. A phone with something on is only asleep: its queue can still be picked up. */
function leave(room: Room, deck: Deck) {
  if (deck.kind === "phone" && !deck.asleep && deck.now.trackIds.length) {
    deck.now = { ...nowOf(deck), playing: false };
    deck.asleep = true;
    deck.orders = [];
    leaveAfter(room, deck, ASLEEP_MS);
  } else room.decks.delete(deck.id);
  rackChanged(deck.userId);
  if (!room.decks.size && !room.wake.size) rooms.delete(deck.userId);
}

function leaveAfter(room: Room, deck: Deck, ms: number) {
  clearTimeout(deck.leaving);
  deck.leaving = setTimeout(() => leave(room, deck), ms);
  // Never the reason the process stays up.
  deck.leaving.unref?.();
}

/** What a deck has on at this moment: as it said, moved on while it plays. */
export function nowOf({ now, at }: Pick<Deck, "now" | "at">, time = Date.now()): DeckNow {
  if (!now.playing) return now;
  const positionMs = Math.round(now.positionMs + time - at);
  return { ...now, positionMs: now.durationMs ? Math.min(positionMs, now.durationMs) : positionMs };
}

/**
 * Takes a player's account of itself, putting it on the rack if it is new.
 * `trackIds` is left out when the queue is the one it last told of; undefined
 * is returned when that isn't known here, and the player then says it all.
 * `done` is the last thing it has done of what was asked: until it catches
 * up, what was asked is shown rather than what it was doing before.
 */
export function reportDeck(identity: Identity, report: Omit<DeckNow, "trackIds"> & { trackIds?: number[] }, done: number, time = Date.now()) {
  const room = roomOf(identity.userId);
  const known = room.decks.get(identity.id);
  const trackIds = report.trackIds ?? known?.now.trackIds;
  if (!trackIds) return undefined;
  const now = { ...report, trackIds };
  if (known) {
    Object.assign(known, identity);
    if (done < known.sent && time - known.sentAt < DOING_MS) return known;
    known.now = now;
    known.at = time;
  }
  const deck: Deck = known ?? { ...identity, now, at: time, asleep: false, savedAt: null, orders: [], sent: done, sentAt: 0, listening: 0 };
  room.decks.set(deck.id, deck);
  deck.asleep = false;
  if (!deck.listening) leaveAfter(room, deck, GRACE_MS);
  rackChanged(identity.userId);
  return deck;
}

/**
 * Waits until a person's rack is newer than `seen` or something has been
 * asked of the player `id`, for up to `holdMs`. While it waits, the player is
 * there. Returns the rack's version, and what the player has still to do.
 */
export async function listenOnRack(userId: string, id: string, { seen, done }: { seen: number; done: number }, signal?: AbortSignal, holdMs = HOLD_MS) {
  const room = roomOf(userId);
  const deck = room.decks.get(id);
  if (deck) {
    deck.orders = deck.orders.filter(({ seq }) => seq > done);
    deck.listening++;
    deck.asleep = false;
    clearTimeout(deck.leaving);
  }
  if (room.version === seen && !deck?.orders.length && !signal?.aborted) {
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        room.wake.delete(finish);
        signal?.removeEventListener("abort", finish);
        resolve();
      };
      const timer = setTimeout(finish, holdMs);
      room.wake.add(finish);
      signal?.addEventListener("abort", finish);
    });
  }
  if (deck && --deck.listening === 0 && room.decks.get(id) === deck) leaveAfter(room, deck, GRACE_MS);
  return { version: room.version, known: !!deck, orders: deck ? [...deck.orders] : [], savedAt: deck?.savedAt ?? null };
}

/** A person's players, as they are now. */
export const decksOf = (userId: string) => [...(rooms.get(userId)?.decks.values() ?? [])];

/** Every player that is sounding, whoever's it is. */
export const playingDecks = () => [...rooms.values()].flatMap((room) => [...room.decks.values()]).filter((deck) => deck.now.playing);

/**
 * Asks something of a player, and shows it as done at once: everyone looking
 * at the rack sees the key go down without waiting for the player to answer.
 * False when it isn't there to be asked.
 */
export function sendToDeck(userId: string, id: string, command: DeckCommand, time = Date.now()) {
  const deck = rooms.get(userId)?.decks.get(id);
  if (!deck || deck.asleep) return false;
  deck.now = afterCommand(nowOf(deck, time), command);
  deck.at = time;
  deck.sentAt = time;
  // Only the last of a run of volumes or seeks matters, as when a fader is dragged.
  const last = deck.orders.at(-1);
  if (last?.command.type === command.type && (command.type === "volume" || command.type === "seek")) deck.orders.pop();
  deck.orders.push({ seq: ++deck.sent, command });
  rackChanged(userId);
  return true;
}

/**
 * `sendToDeck`, once the player is known to be there: one that has stopped
 * listening is given a moment to ask again, which it does between any two
 * requests. If it doesn't it has gone, and leaves the rack at once.
 */
export async function reachDeck(userId: string, id: string, command: DeckCommand, waitMs = 2_500) {
  const deck = rooms.get(userId)?.decks.get(id);
  const until = Date.now() + waitMs;
  while (deck && !deck.asleep && !deck.listening) {
    if (Date.now() >= until) {
      clearTimeout(deck.leaving);
      leave(roomOf(userId), deck);
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return sendToDeck(userId, id, command);
}

/** What a player will have on once it has done what it was asked. */
export function afterCommand(now: DeckNow, command: DeckCommand): DeckNow {
  const last = now.trackIds.length - 1;
  // One that can skip from the last track is going round.
  const goTo = (index: number, positionMs = 0, playing = true) => ({ ...now, index, positionMs, playing, canSkip: index < last || (now.canSkip && now.index === last) });
  switch (command.type) {
    case "play":
      return { ...now, playing: now.trackIds.length > 0 };
    case "pause":
      return { ...now, playing: false };
    case "next":
      return now.canSkip ? goTo(now.index < last ? now.index + 1 : 0) : now;
    case "previous":
      return now.positionMs <= RESTART_AFTER_MS && now.index > 0 ? goTo(now.index - 1) : { ...now, positionMs: 0, playing: true };
    case "seek":
      return { ...now, positionMs: now.durationMs ? Math.min(command.positionMs, now.durationMs) : command.positionMs };
    case "volume":
      return { ...now, volume: command.volume };
    case "jump":
      return now.trackIds[command.index] === undefined ? now : goTo(command.index, command.positionMs, command.playing);
    case "load": {
      const { trackIds, index, positionMs, playing } = command;
      return { ...now, trackIds, index, positionMs, playing, durationMs: 0, canSkip: index < trackIds.length - 1 };
    }
    case "queue": {
      const { trackIds, index } = command;
      const isSame = trackIds[index] === now.trackIds[now.index];
      return { ...now, trackIds, index, canSkip: index < trackIds.length - 1, ...(isSame ? {} : { positionMs: 0, durationMs: 0 }) };
    }
    case "clear":
      return { ...now, trackIds: [], index: 0, positionMs: 0, durationMs: 0, playing: false, canSkip: false };
  }
}

/** Notes when a deck's queue was saved as the person's queue, so the browser that made it doesn't offer to carry on from itself. */
export function deckSaved(deck: Deck, at: Date) {
  deck.savedAt = at;
  rackChanged(deck.userId);
}

/**
 * The decks a player shows beside its own. Every phone is one, and every
 * browser tab something has been played in. A browser with none of those
 * shows as one deck, its newest tab, unless it is the browser looking.
 */
export function shownTo(decks: Deck[], viewer: { id: string; browser: string | null }) {
  const others = decks.filter((deck) => deck.id !== viewer.id);
  return others.filter((deck) => {
    if (deck.kind === "phone" || deck.used) return true;
    if (deck.browser === viewer.browser) return false;
    const tabs = others.filter((tab) => tab.browser === deck.browser);
    return !tabs.some((tab) => tab.used) && tabs.reduce((best, tab) => (tab.at > best.at ? tab : best)) === deck;
  });
}

const browsers: [RegExp, string][] = [
  [/Edg/, "Edge"],
  [/OPR\//, "Opera"],
  [/Firefox|FxiOS/, "Firefox"],
  [/Chrome|CriOS/, "Chrome"],
  [/Safari/, "Safari"],
];
const systems: [RegExp, string][] = [
  [/iPhone/, "iPhone"],
  [/iPad/, "iPad"],
  [/Android/, "Android"],
  [/CrOS/, "Chromebook"],
  [/Mac OS X/, "Mac"],
  [/Windows/, "Windows"],
  [/Linux/, "Linux"],
];

/** What a browser is called on the rack, from its user agent: "Chrome on Mac". */
export function browserName(userAgent: string | null) {
  const find = (names: [RegExp, string][]) => names.find(([pattern]) => pattern.test(userAgent ?? ""))?.[1];
  const [browser, system] = [find(browsers), find(systems)];
  return browser && system ? `${browser} on ${system}` : (browser ?? "Browser");
}

import { expect, mock, test } from "bun:test";

import { afterCommand, type Deck, type DeckNow } from "~/server/decks";

void mock.module("server-only", () => ({}));
const { jukeboxCommand, jukeboxDeck } = await import("./jukebox");

const now: DeckNow = { trackIds: [1, 2, 3], index: 1, positionMs: 60_000, durationMs: 200_000, playing: true, loading: false, repeat: "off", volume: 1, canSkip: true, blocked: false };
const none = { trackIds: [], index: undefined, offsetSeconds: 0, gain: undefined };
const after = (from: DeckNow, action: Parameters<typeof jukeboxCommand>[1], asked: Partial<typeof none> | object = {}) => {
  const command = jukeboxCommand(from, action, { ...none, ...asked });
  return command ? afterCommand(from, command) : from;
};

test("the way Feishin puts a track on: set, skip to it, start", () => {
  const idle = { ...now, trackIds: [], index: 0, playing: false, positionMs: 0 };
  const set = after(idle, "set", { trackIds: [7, 8] });
  expect(set).toMatchObject({ trackIds: [7, 8], index: 0, playing: false });
  expect(after(after(set, "skip", { index: 0 }), "start")).toMatchObject({ index: 0, positionMs: 0, playing: true });
});

test("set and remove leave the track that is on playing", () => {
  expect(after(now, "set", { trackIds: [9, 2] })).toMatchObject({ index: 1, positionMs: 60_000, playing: true });
  expect(after(now, "remove", { index: 0 })).toMatchObject({ trackIds: [2, 3], index: 0, positionMs: 60_000 });
  expect(after(now, "remove", { index: 1 })).toMatchObject({ trackIds: [1, 3], index: 1, positionMs: 0 });
  expect(after({ ...now, trackIds: [2], index: 0 }, "remove", { index: 0 })).toMatchObject({ trackIds: [], playing: false });
});

test("shuffle keeps what has played and the track that is on", () => {
  const mixed = after({ ...now, trackIds: [1, 2, 3, 4, 5] }, "shuffle");
  expect(mixed.trackIds.slice(0, 2)).toEqual([1, 2]);
  expect([...mixed.trackIds].sort()).toEqual([1, 2, 3, 4, 5]);
});

test("a place that isn't in the playlist, or a gain that isn't one, is refused", () => {
  expect(() => after(now, "skip", { index: 3 })).toThrow();
  expect(() => after(now, "setGain", { gain: 1.5 })).toThrow();
});

test("it controls what is playing, then what it last controlled, and never a sleeping phone", () => {
  const deck = (id: string, over: Partial<Deck>) => ({ id, now: { ...now, playing: false }, at: 0, sentAt: 0, used: true, asleep: false, ...over }) as Deck;
  expect(jukeboxDeck([deck("a", { sentAt: 5 }), deck("b", { now })])?.id).toBe("b");
  expect(jukeboxDeck([deck("a", { at: 9 }), deck("b", { sentAt: 5 })])?.id).toBe("b");
  expect(jukeboxDeck([deck("a", { asleep: true })])).toBeUndefined();
});

import { describe, expect, test } from "bun:test";

import { afterCommand, browserName, decksOf, listenOnRack, nowOf, reachDeck, reportDeck, sendToDeck, shownTo, type Deck, type DeckNow } from "./decks";

const now: DeckNow = { trackIds: [1, 2, 3], index: 1, positionMs: 60_000, durationMs: 200_000, playing: true, loading: false, repeat: "off", volume: 1, canSkip: true, blocked: false };
let people = 0;
const player = (id = "a") => ({ id, userId: `u${people}`, username: "ann", name: "Chrome on Mac", kind: "browser" as const, browser: "b1", used: true, linkedTo: null });
const someone = (id?: string) => (people++, player(id));

describe("what a deck will have on", () => {
  test("next moves on, and stays on the last track unless the player goes round", () => {
    expect(afterCommand(now, { type: "next" })).toMatchObject({ index: 2, positionMs: 0, canSkip: false });
    expect(afterCommand({ ...now, index: 2, canSkip: false }, { type: "next" }).index).toBe(2);
    expect(afterCommand({ ...now, index: 2 }, { type: "next" })).toMatchObject({ index: 0, canSkip: true });
  });

  test("previous starts the track over, or goes back from the start of one", () => {
    expect(afterCommand(now, { type: "previous" })).toMatchObject({ index: 1, positionMs: 0 });
    expect(afterCommand({ ...now, positionMs: 1_000 }, { type: "previous" })).toMatchObject({ index: 0, positionMs: 0 });
  });

  test("a queue changed around the track that is on leaves it where it is", () => {
    expect(afterCommand(now, { type: "queue", trackIds: [2, 9], index: 0 })).toMatchObject({ index: 0, positionMs: 60_000, playing: true, canSkip: true });
    expect(afterCommand(now, { type: "queue", trackIds: [1, 3], index: 1 })).toMatchObject({ index: 1, positionMs: 0 });
  });
});

test("a deck moves on while it plays, never past the end", () => {
  expect(nowOf({ now, at: 1_000 }, 6_000).positionMs).toBe(65_000);
  expect(nowOf({ now, at: 1_000 }, 1_000_000).positionMs).toBe(200_000);
  expect(nowOf({ now: { ...now, playing: false }, at: 1_000 }, 6_000).positionMs).toBe(60_000);
});

test("a track on its way stands still until it sounds", () => {
  const next = afterCommand(now, { type: "next" });
  expect(next.loading).toBe(true);
  expect(nowOf({ now: next, at: 1_000 }, 6_000).positionMs).toBe(0);
});

describe("the rack", () => {
  test("numbers a player's queue anew only when the tracks in it change", () => {
    const me = someone();
    const first = reportDeck(me, now, 0)!.queue;
    expect(sendToDeck(me.userId, "a", { type: "next" })?.queue).toBe(first);
    const second = sendToDeck(me.userId, "a", { type: "queue", trackIds: [3, 4], index: 0 })!.queue;
    expect(second).toBeGreaterThan(first);
    // The player's own account of the same change.
    expect(reportDeck(me, { ...now, trackIds: [3, 4], index: 0 }, 2)?.queue).toBe(second);
  });

  test("takes no order for a player that is linked to another", () => {
    const me = someone();
    reportDeck({ ...me, linkedTo: "b" }, { ...now, trackIds: [], playing: false }, 0);
    expect(sendToDeck(me.userId, "a", { type: "play" })).toBeNull();
  });

  test("shows what was asked until the player has done it", () => {
    const me = someone();
    reportDeck(me, now, 0, 1_000);
    expect(sendToDeck(me.userId, "a", { type: "pause" }, 2_000)).not.toBeNull();
    // Sent before the player heard.
    reportDeck(me, now, 0, 2_100);
    expect(decksOf(me.userId)[0]?.now).toMatchObject({ playing: false, positionMs: 61_000 });
    reportDeck(me, { ...now, playing: false, positionMs: 61_200 }, 1, 2_300);
    expect(decksOf(me.userId)[0]?.now.positionMs).toBe(61_200);
    // One that never does it is believed again after a while.
    sendToDeck(me.userId, "a", { type: "play" }, 3_000);
    reportDeck(me, { ...now, playing: false }, 1, 9_000);
    expect(decksOf(me.userId)[0]?.now.playing).toBe(false);
  });

  test("asks for the queue when it doesn't know it", () => {
    const me = someone();
    const rest = { ...now, trackIds: undefined };
    expect(reportDeck(me, rest, 0)).toBeUndefined();
    reportDeck(me, now, 0);
    expect(reportDeck(me, rest, 0)?.now.trackIds).toEqual([1, 2, 3]);
  });

  test("is one person's: nobody else can ask anything of it", () => {
    const me = someone();
    reportDeck(me, now, 0);
    expect(sendToDeck("someone else", "a", { type: "pause" })).toBeNull();
  });

  test("answers a waiting player as soon as something is asked of it, and again until it is done", async () => {
    const me = someone();
    reportDeck(me, now, 0);
    const { version } = await listenOnRack(me.userId, "a", { seen: 0, done: 0 });
    const waiting = listenOnRack(me.userId, "a", { seen: version, done: 0 });
    sendToDeck(me.userId, "a", { type: "volume", volume: 0.4 });
    sendToDeck(me.userId, "a", { type: "volume", volume: 0.2 });
    expect((await waiting).orders).toEqual([{ seq: 2, command: { type: "volume", volume: 0.2 } }]);
    expect((await listenOnRack(me.userId, "a", { seen: version, done: 0 })).orders).toHaveLength(1);
    expect((await listenOnRack(me.userId, "a", { seen: version, done: 2 })).orders).toHaveLength(0);
  });

  test("doesn't take an order for a player that has gone, and lets go of it", async () => {
    const me = someone();
    reportDeck(me, now, 0);
    expect(await reachDeck(me.userId, "a", { type: "pause" }, 20)).toBeNull();
    expect(decksOf(me.userId)).toHaveLength(0);
    reportDeck(me, now, 0);
    const { version } = await listenOnRack(me.userId, "a", { seen: 0, done: 0 });
    const reached = reachDeck(me.userId, "a", { type: "pause" }, 1_000);
    const { orders } = await listenOnRack(me.userId, "a", { seen: version, done: 0 });
    expect(await reached).not.toBeNull();
    expect(orders).toHaveLength(1);
  });

  test("answers after a while with nothing to say, and at once when the player hangs up", async () => {
    const me = someone();
    reportDeck(me, now, 0);
    const { version } = await listenOnRack(me.userId, "a", { seen: 0, done: 0 });
    expect((await listenOnRack(me.userId, "a", { seen: version, done: 0 }, undefined, 5)).version).toBe(version);
    const hangUp = new AbortController();
    const waiting = listenOnRack(me.userId, "a", { seen: version, done: 0 }, hangUp.signal);
    hangUp.abort();
    expect((await waiting).version).toBe(version);
  });
});

test("a browser's tabs that nothing was played in come down to one, and to none for the browser itself", () => {
  const deck = (id: string, browser: string | null, used: boolean, at = 0) => ({ ...player(id), browser, used, kind: browser ? "browser" : "phone", now, at }) as Deck;
  const shown = (decks: Deck[], linkedTo: string | null = null) => shownTo(decks, { id: "me", browser: "here", linkedTo }).map(({ id }) => id);
  expect(shown([deck("me", "here", true), deck("spare", "here", false), deck("paused", "here", true)])).toEqual(["paused"]);
  expect(shown([deck("me", "here", true), deck("spare", "here", false)], "spare")).toEqual(["spare"]);
  expect(shown([deck("x1", "x", false, 9), deck("x2", "x", false, 1), deck("phone", null, false)])).toEqual(["x1", "phone"]);
  expect(shown([deck("x1", "x", false, 9), deck("x2", "x", true)])).toEqual(["x2"]);
});

test("names a browser from its user agent", () => {
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)";
  expect(browserName(`${mac} Chrome/141.0 Safari/537.36`)).toBe("Chrome on Mac");
  expect(browserName(`${mac} Chrome/141.0 Safari/537.36 Edg/141.0`)).toBe("Edge on Mac");
  expect(browserName("Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile Safari/604.1")).toBe("Safari on iPhone");
  expect(browserName(null)).toBe("Browser");
});

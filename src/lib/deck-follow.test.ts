import { afterEach, describe, expect, test } from "bun:test";

import { afterCommand, type DeckNow } from "~/server/decks";
import { commandsFor, followDeck, type DeckCommand, type Followed } from "./deck-follow";
import type { RackDeck, RackNews } from "./deck-link";

type Track = Followed["queue"][number];
const tracks = (...ids: number[]) => ids.map((id) => ({ id, title: `Track ${id}` }) as Track);
const here: Followed = { queue: tracks(1, 2, 3), index: 0, turn: 5, playing: true, volume: 1, repeat: "off" };

describe("what a change here asks of the other device", () => {
  const asked = (now: Partial<Followed>, startMs = 0) => commandsFor(here, { ...here, ...now }, startMs);

  test("a choice within the queue is a jump, and another queue is put on", () => {
    expect(asked({ index: 2, turn: 6 })).toEqual([{ type: "jump", index: 2, positionMs: 0, playing: true }]);
    expect(asked({ queue: tracks(8, 9), index: 1, turn: 6 }, 30_000)).toEqual([{ type: "load", trackIds: [8, 9], index: 1, positionMs: 30_000, playing: true }]);
  });

  test("an edit leaves the track that is on alone, and a like asks nothing", () => {
    expect(asked({ queue: tracks(1, 3) })).toEqual([{ type: "queue", trackIds: [1, 3], index: 0 }]);
    expect(asked({ queue: tracks(1, 2, 3) })).toEqual([]);
    expect(asked({ queue: [], playing: false })).toEqual([{ type: "clear" }]);
  });

  test("play, volume and repeat go by themselves", () => {
    expect(asked({ playing: false, volume: 0.5, repeat: "all" })).toEqual([{ type: "pause" }, { type: "volume", volume: 0.5 }, { type: "repeat", repeat: "all" }]);
  });
});

/** Another device as the server has it, and a player here linked to it. */
function linked({ there, bring = false, player = {} }: { there: Partial<DeckNow>; bring?: boolean; player?: Partial<Followed> }) {
  const deck = { now: { trackIds: [], index: 0, positionMs: 0, durationMs: 0, playing: false, loading: false, repeat: "off", volume: 1, canSkip: false, blocked: false, ...there } as DeckNow, queue: 1, version: 1, isThere: true };
  const my: Followed = { queue: [], index: 0, turn: 0, playing: false, volume: 0.3, repeat: "off", ...player };
  const asked: DeckCommand[] = [];
  const events: string[] = [];
  const news = (): RackNews => {
    const { trackIds, index, positionMs, durationMs, playing, ...controls } = deck.now;
    const on = trackIds[index];
    const shown = { id: "x", name: "Desk", track: on === undefined ? null : tracks(on)[0], positionMs, durationMs, playing, linkedTo: null, controls: { ...controls, index, queue: deck.queue } };
    return { rack: deck.isThere ? [shown as unknown as RackDeck] : [], version: deck.version, at: Date.now() };
  };
  const link = followDeck({
    id: "x",
    bring,
    send: async ({ command }) => {
      await Bun.sleep(1);
      if (!deck.isThere) throw Object.assign(new Error("gone"), { data: { code: "NOT_FOUND" } });
      asked.push(command);
      deck.now = afterCommand(deck.now, command);
      if (command.type === "load" || command.type === "queue") deck.queue++;
      return { version: ++deck.version, queue: deck.queue };
    },
    queue: async () => {
      events.push("fetched");
      return { queue: deck.queue, tracks: tracks(...deck.now.trackIds) };
    },
    read: () => ({ ...my }),
    startMs: () => 0,
    draw: (now) => Object.assign(my, now),
    lost: () => events.push("lost"),
    failed: (message) => events.push(message),
  });
  stops.push(link.stop);
  const change = (to: Partial<Followed>) => {
    Object.assign(my, to);
    link.changed();
  };
  return { deck, my, asked, events, news, link, change };
}
const stops: (() => void)[] = [];
afterEach(() => stops.splice(0).forEach((stop) => stop()));
const settled = () => Bun.sleep(12);

describe("a player linked to another", () => {
  test("takes up what is on there, asking nothing of it", async () => {
    const { my, asked, link, news } = linked({ there: { trackIds: [4, 5], index: 1, playing: true, positionMs: 60_000, volume: 0.8 } });
    link.hear(news());
    await settled();
    expect(my).toMatchObject({ index: 1, playing: true, volume: 0.8 });
    expect(my.queue.map(({ id }) => id)).toEqual([4, 5]);
    expect(link.position()).toBeCloseTo(60, 0);
    expect(asked).toEqual([]);
  });

  test("brings what is on here, leaving the volume there as it is", async () => {
    const { my, asked, link, news } = linked({ there: { volume: 0.8 }, bring: true, player: { queue: tracks(1, 2), index: 1, playing: true } });
    link.hear(news());
    await settled();
    expect(asked).toEqual([{ type: "load", trackIds: [1, 2], index: 1, positionMs: 0, playing: true }]);
    link.hear(news());
    expect(my).toMatchObject({ index: 1, playing: true, volume: 0.8 });
  });

  test("isn't put back by news from before what was just done", async () => {
    const { my, asked, events, link, news, change } = linked({ there: { trackIds: [4, 5], playing: true } });
    link.hear(news());
    await settled();
    const old = news();
    change({ queue: tracks(8, 9), index: 0, turn: 1, playing: true });
    link.hear(old);
    await settled();
    link.hear(old);
    expect(my.queue.map(({ id }) => id)).toEqual([8, 9]);
    link.hear(news());
    expect(my.queue.map(({ id }) => id)).toEqual([8, 9]);
    expect(asked).toHaveLength(1);
    // Its queue is the one sent from here, so it was only fetched to begin with.
    expect(events).toEqual(["fetched"]);
  });

  test("only sends where a dragged fader ended up", async () => {
    const { asked, link, news, change } = linked({ there: { trackIds: [4] } });
    link.hear(news());
    await settled();
    for (const volume of [0.9, 0.7, 0.5, 0.4]) {
      change({ volume });
      await Promise.resolve();
    }
    await settled();
    expect(asked.map((command) => command.type === "volume" && command.volume)).toEqual([0.9, 0.4]);
  });

  test("stops showing it as playing while it is missing, says so when asked for something, and carries on once it is back", async () => {
    const { deck, my, events, link, news, change } = linked({ there: { trackIds: [4, 5], playing: true } });
    link.hear(news());
    await settled();
    deck.isThere = false;
    link.hear(news());
    expect(my.playing).toBe(false);
    change({ playing: true });
    await settled();
    expect(events).toEqual(["fetched", "That device isn't there right now."]);
    deck.isThere = true;
    link.hear(news());
    expect(my.playing).toBe(true);
  });
});

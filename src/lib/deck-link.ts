import type { inferRouterInputs, inferRouterOutputs } from "@trpc/server";

import type { AppRouter } from "~/server/api/root";

// How a player of Crate's own (the website, the iOS app) keeps its deck on the
// server's rack. Plain code, shared by both: each says how to reach the server
// and how to read and work its player.

type Inputs = inferRouterInputs<AppRouter>["decks"];
type Outputs = inferRouterOutputs<AppRouter>["decks"];
type News = Outputs["listen"];
/** Something another device asked this player to do, with the tracks it needs. */
export type DeckOrder = News["orders"][number]["order"];
/** Another device's deck, as the rack shows it. */
export type RackDeck = News["rack"][number];
/** The rest of the rack, as of a version of it and `at` by this device's clock. */
export type RackNews = { rack: RackDeck[]; version: number; at: number };
/** What a player says about itself. */
export type DeckState = Omit<Inputs["report"], "id" | "done" | "trackIds">;

/** The most tracks of a queue the server is told of. */
export const longestQueue = 10_000;
/** How often a playing deck says where it is without being asked, in milliseconds. */
const heartbeatMs = 20_000;
/** Changes this close together go as one report, in milliseconds. */
const gatherMs = 120;
/** The longest wait before trying a server that can't be reached again, in milliseconds: how soon a deck is back after a restart. */
const retryMs = 5_000;

/** What the server is told of a queue: all of it, or for a very long one the part around the track that is on. `from` is where that part starts. */
export function reportedQueue(length: number, index: number) {
  const from = length <= longestQueue ? 0 : Math.min(Math.max(index - 500, 0), length - longestQueue);
  return { from, to: Math.min(from + longestQueue, length) };
}

/** Kept by deck, for one that leaves the rack and comes back to it. */
const lastDone = new Map<string, number>();

type Link = {
  id: string;
  report: (input: Inputs["report"]) => Promise<Outputs["report"]>;
  listen: (input: Inputs["listen"], signal: AbortSignal) => Promise<News>;
  /** The player now. `queue` is compared by identity, and its ids are only sent when it is another one. */
  read: () => { state: DeckState; queue: readonly { id: number }[] };
  /** Does what another device asked. */
  act: (order: DeckOrder) => void;
  /** The rest of the rack, each time it changes. Null once the server can't be reached. */
  onRack: (news: (RackNews & { savedAt: Date | null }) | null) => void;
};

/**
 * Puts a player on the rack and keeps it there until `stop`. It holds one
 * request open, which the server answers when a deck changes or something is
 * asked of this one. Call `changed` whenever the player does something, so
 * the others see it.
 */
export function linkDeck({ id, report, listen, read, act, onRack }: Link) {
  const stopped = new AbortController();
  /** The last order done, so one delivered twice is done once. */
  let done = lastDone.get(id) ?? 0;
  let toldQueue: readonly unknown[] | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sending = false;
  let again = false;

  const tell = async () => {
    clearTimeout(timer);
    timer = undefined;
    if (stopped.signal.aborted) return;
    // One at a time, so an older report never lands after a newer one.
    if (sending) return void (again = true);
    const now = read();
    sending = true;
    try {
      const { from, to } = reportedQueue(now.queue.length, now.state.index);
      const part = { id, done, ...now.state, index: now.state.index - from };
      const trackIds = () => now.queue.slice(from, to).map((track) => track.id);
      const isTold = toldQueue === now.queue && now.queue.length <= longestQueue;
      const answer = await report(isTold ? part : { ...part, trackIds: trackIds() });
      // A server that has restarted has forgotten the queue.
      if (!answer.known) await report({ ...part, trackIds: trackIds() });
      toldQueue = now.queue;
    } catch {
      // The listening side notices too, and reports again once the server is back.
    } finally {
      sending = false;
    }
    if (again) {
      again = false;
      return tell();
    }
    if (now.state.playing && !timer && !stopped.signal.aborted) timer = setTimeout(() => void tell(), heartbeatMs);
  };

  const run = async () => {
    let seen = 0;
    let failures = 0;
    await tell();
    while (!stopped.signal.aborted) {
      try {
        const news = await listen({ id, seen, done }, stopped.signal);
        if (stopped.signal.aborted) return;
        failures = 0;
        seen = news.version;
        const orders = news.orders.filter(({ seq }) => seq > done);
        for (const { seq, order } of orders) {
          done = seq;
          lastDone.set(id, done);
          act(order);
        }
        // A page loaded again keeps its deck and has forgotten what it did. All that was left to do is done now.
        const isBehind = news.known && done < news.sent;
        if (isBehind) lastDone.set(id, (done = news.sent));
        onRack({ rack: news.rack, version: news.version, at: Date.now(), savedAt: news.savedAt });
        if (!news.known) {
          done = 0;
          toldQueue = undefined;
        }
        // Straight away rather than on a timer, which a browser slows down in a tab that isn't showing.
        if (orders.length || isBehind || !news.known) await tell();
      } catch {
        if (stopped.signal.aborted) return;
        if (++failures === 2) onRack(null);
        await new Promise((resolve) => setTimeout(resolve, Math.min(retryMs, 500 * 2 ** failures)));
      }
    }
  };
  void run();

  return {
    changed: () => {
      if (sending) again = true;
      else {
        clearTimeout(timer);
        timer = setTimeout(() => void tell(), gatherMs);
      }
    },
    stop: () => {
      stopped.abort();
      clearTimeout(timer);
    },
  };
}

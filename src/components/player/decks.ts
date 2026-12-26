"use client";

import { useEffect } from "react";
import { create } from "zustand";

import { linkDeck, reportedQueue, type DeckOrder, type RackDeck, type RackNews } from "~/lib/deck-link";
import { useTRPCClient } from "~/trpc/react";
import { followLink } from "./link";
import { skip } from "./mix-desk";
import { restartAfter, startTrackAt, usePlayhead } from "./playhead";
import { usePlayer } from "./store";

type Rack = {
  /** The person's other devices. Null before the server has said, and while it can't be reached. */
  decks: RackDeck[] | null;
  /** When `decks` was true, by this browser's clock. */
  at: number;
};

/** What is on the person's other devices, kept up to date by `useDeckLink`. */
export const useRack = create<Rack>()(() => ({ decks: null, at: 0 }));

/** An id that no other player has. Not `randomUUID`, which a browser only has over https. */
const newDeckId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");

/** This tab's deck: one for as long as it is open, also when its page is loaded again, so what is linked to it still is. */
let pageDeck: string | undefined;

/**
 * Kept in the tab only while its page is going away. A tab that is
 * duplicated takes a copy of what is kept, and must not get the same deck.
 */
function tabDeck() {
  const key = "crate-deck";
  const id = sessionStorage.getItem(key) ?? newDeckId();
  sessionStorage.removeItem(key);
  window.addEventListener("pagehide", () => sessionStorage.setItem(key, id));
  window.addEventListener("pageshow", () => sessionStorage.removeItem(key));
  return id;
}

/** Which browser this is, the same for all its tabs. */
function browserId() {
  const key = "crate-browser";
  const known = localStorage.getItem(key);
  if (known) return known;
  const id = newDeckId();
  localStorage.setItem(key, id);
  return id;
}

/** Does what another device asked of this player. */
function act(order: DeckOrder) {
  const player = usePlayer.getState();
  const { seek, position } = usePlayhead.getState();
  switch (order.type) {
    case "play":
      return player.setPlaying(true);
    case "pause":
      return player.setPlaying(false);
    case "next":
      return skip();
    case "previous":
      if (player.index > 0 && position() <= restartAfter) return player.previous();
      seek?.(0);
      return player.setPlaying(true);
    case "seek":
      return seek?.(order.positionMs / 1000);
    case "volume":
      return player.setVolume(order.volume);
    case "repeat":
      return usePlayer.setState({ repeat: order.repeat });
    case "jump": {
      // Counted in the queue as it was reported, which for a very long one is only part of it.
      const index = order.index + reportedQueue(player.queue.length, player.index).from;
      const track = player.queue[index];
      if (!track) return;
      startTrackAt(track.id, order.positionMs / 1000);
      player.jump(index);
      return player.setPlaying(order.playing);
    }
    case "load": {
      const track = order.tracks[order.index];
      if (!track) return;
      startTrackAt(track.id, order.positionMs / 1000);
      return player.carryOn(order.tracks, order.index, order.playing);
    }
    case "queue":
      return player.arrange(order.tracks, order.index);
    case "clear":
      return usePlayer.setState({ queue: [], index: 0, lineup: player.lineup && [], playing: false, from: null });
  }
}

const nothing: { id: number }[] = [];
/** What a tab linked to another device says of itself: nothing is on it. */
const linkedState = { index: 0, positionMs: 0, durationMs: 0, playing: false, loading: false, repeat: "off", volume: 1, canSkip: false, blocked: false } as const;

/**
 * Keeps this tab's player on the rack (see `~/lib/deck-link`), so the
 * person's other devices can see and control it, and keeps `useRack` up to
 * date with theirs. While the tab is linked to one of them it follows that
 * one (`link.ts`). A tab out of sight that nothing was ever played in isn't
 * kept there: a browser wouldn't let it start by itself, and it would hold a
 * connection to the server for nothing.
 */
export function useDeckLink() {
  const client = useTRPCClient();
  useEffect(() => {
    const id = (pageDeck ??= tabDeck());
    const browser = browserId();
    let latest: RackNews | null = null;
    const linked = followLink(client, () => latest);
    let used = usePlayer.getState().playing || usePlayer.getState().link !== null;
    let link: ReturnType<typeof linkDeck> | undefined;

    const start = () => {
      link ??= linkDeck({
        id,
        report: (input) => client.decks.report.mutate(input),
        listen: (input, signal) => client.decks.listen.mutate(input, { signal }),
        act,
        read: () => {
          const { link, queue, index, playing, volume, repeat } = usePlayer.getState();
          if (link) return { queue: nothing, state: { ...linkedState, used, browser, linkedTo: link.id } };
          const { position, blocked, loading } = usePlayhead.getState();
          return {
            queue,
            state: {
              index,
              positionMs: Math.max(0, position() * 1000),
              durationMs: (queue[index]?.duration ?? 0) * 1000,
              playing,
              loading: playing && loading !== null,
              volume,
              repeat,
              canSkip: index < queue.length - 1 || (repeat !== "off" && queue.length > 0),
              blocked,
              used,
              browser,
              linkedTo: null,
            },
          };
        },
        onRack: (news) => {
          latest = news;
          if (news) linked.hear(news);
          useRack.setState(news ? { decks: news.rack, at: news.at } : { decks: null });
          // The queue the server saved is this one, so it isn't offered back to the browser it came from.
          const savedAt = news?.savedAt?.getTime() ?? 0;
          if (savedAt > (usePlayer.getState().queuedAt ?? 0)) usePlayer.setState({ queuedAt: savedAt });
        },
      });
    };
    const settle = () => {
      if (used || document.visibilityState === "visible") return start();
      link?.stop();
      link = undefined;
    };

    settle();
    document.addEventListener("visibilitychange", settle);
    const offPlayer = usePlayer.subscribe((now, was) => {
      used ||= now.playing || now.link !== null;
      // Linked, all of it is another deck's.
      if (now.link && now.link === was.link) return;
      const isSame = now.queue === was.queue && now.index === was.index && now.turn === was.turn && now.playing === was.playing && now.volume === was.volume && now.repeat === was.repeat && now.link === was.link;
      if (!isSame) link?.changed();
    });
    const offPlayhead = usePlayhead.subscribe((now, was) => {
      if (usePlayer.getState().link) return;
      // A jump in time is a seek; the sound starting late or stalling moves where the track is too.
      const jumped = now.trackId === was.trackId && Math.abs(now.time - was.time) > 1.5;
      if (jumped || (now.loading === null) !== (was.loading === null) || now.blocked !== was.blocked) link?.changed();
    });
    return () => {
      link?.stop();
      linked.stop();
      document.removeEventListener("visibilitychange", settle);
      offPlayer();
      offPlayhead();
    };
  }, [client]);
}

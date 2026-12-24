"use client";

import { useEffect } from "react";
import { create } from "zustand";

import { linkDeck, reportedQueue, type DeckOrder, type RackDeck } from "~/lib/deck-link";
import { useTRPCClient } from "~/trpc/react";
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

/** This page's deck: one for as long as it is open. */
let pageDeck: string | undefined;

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
      return player.next();
    case "previous":
      if (player.index > 0 && position() <= restartAfter) return player.previous();
      seek?.(0);
      return player.setPlaying(true);
    case "seek":
      return seek?.(order.positionMs / 1000);
    case "volume":
      return player.setVolume(order.volume);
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

/**
 * Keeps this tab's player on the rack (see `~/lib/deck-link`), so the
 * person's other devices can see and control it, and keeps `useRack` up to
 * date with theirs. A tab out of sight that nothing was ever played in isn't
 * kept there: a browser wouldn't let it start by itself, and it would hold a
 * connection to the server for nothing.
 */
export function useDeckLink() {
  const client = useTRPCClient();
  useEffect(() => {
    const id = (pageDeck ??= newDeckId());
    const browser = browserId();
    let used = usePlayer.getState().playing;
    let link: ReturnType<typeof linkDeck> | undefined;

    const start = () => {
      link ??= linkDeck({
        id,
        report: (input) => client.decks.report.mutate(input),
        listen: (input, signal) => client.decks.listen.mutate(input, { signal }),
        act,
        read: () => {
          const { queue, index, playing, volume, repeat } = usePlayer.getState();
          const { position, blocked } = usePlayhead.getState();
          return {
            queue,
            state: {
              index,
              positionMs: Math.max(0, position() * 1000),
              durationMs: (queue[index]?.duration ?? 0) * 1000,
              playing,
              volume,
              canSkip: index < queue.length - 1 || (repeat !== "off" && queue.length > 0),
              blocked,
              used,
              browser,
            },
          };
        },
        onRack: (news) => {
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
      used ||= now.playing;
      const isSame = now.queue === was.queue && now.index === was.index && now.turn === was.turn && now.playing === was.playing && now.volume === was.volume && now.repeat === was.repeat;
      if (!isSame) link?.changed();
    });
    const offPlayhead = usePlayhead.subscribe((now, was) => {
      // A jump in time is a seek; the sound starting late or stalling moves where the track is too.
      const jumped = now.trackId === was.trackId && Math.abs(now.time - was.time) > 1.5;
      if (jumped || now.waiting !== was.waiting || now.blocked !== was.blocked) link?.changed();
    });
    return () => {
      link?.stop();
      document.removeEventListener("visibilitychange", settle);
      offPlayer();
      offPlayhead();
    };
  }, [client]);
}

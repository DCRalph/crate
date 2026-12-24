"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { Smartphone } from "lucide-react";
import { create } from "zustand";
import { persist } from "zustand/middleware";

import { Button } from "~/components/ui/button";
import { count, formatDuration, formatLength } from "~/lib/format";
import { useTRPC } from "~/trpc/react";
import { carryOnOffer } from "./carry-on";
import { useFromLabel } from "./now-playing-view";
import { startTrackAt } from "./playhead";
import { QueueList } from "./queue-list";
import { useCurrentTrack, usePlayer } from "./store";

type Side = "queue" | "decks";

/** What is docked beside the page on a wide screen: the queue, the rack of decks, or nothing. Kept in this browser; rehydrated by `QueueDock` after mount. */
export const useDock = create<{ side: Side | null; flip: (side: Side) => void }>()(
  persist((set, get) => ({ side: null, flip: (side) => set({ side: get().side === side ? null : side }) }), {
    name: "crate-queue-dock",
    skipHydration: true,
    version: 1,
    // Before there were decks it only said whether the queue was open.
    migrate: (saved) => ({ side: (saved as { open?: boolean } | undefined)?.open ? ("queue" as const) : null }),
  }),
);

/** Wide enough for the dock beside the page. Narrower screens keep the queue in its sheet. */
const wideQuery = "(min-width: 64rem)";
const subscribeWide = (onChange: () => void) => {
  const query = window.matchMedia(wideQuery);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

/** Whether the screen is wide enough for the dock. False on the server and the first render. */
export const useWide = () =>
  useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(wideQuery).matches,
    () => false,
  );

/** What the queue and decks keys do: dock or undock theirs where there is room for it, and otherwise open or close its sheet. */
export function toggleDock(side: Side, toggleSheet: () => void) {
  if (window.matchMedia(wideQuery).matches) useDock.getState().flip(side);
  else toggleSheet();
}

/**
 * The queue as a column of print down the right of the glass, beside the
 * page: a queue saved on another device to carry on with, the track that is
 * playing, and what comes after it. Only on a wide screen, and only while
 * docked.
 */
export function QueueDock() {
  useEffect(() => void useDock.persist.rehydrate(), []);
  const open = useDock((state) => state.side === "queue");
  const wide = useWide();
  if (!open || !wide) return null;
  return (
    <aside aria-label="Queue" className="print animate-arrive flex w-72 shrink-0 flex-col border-l border-l-(--ink) pt-3 text-[13px]">
      <CarryOn />
      <Playing />
      <QueueList upNext />
    </aside>
  );
}

/**
 * A queue saved on another device since this one was chosen, with a key to
 * take it on here: its tracks, the track it was on and how far in. Asked for
 * again whenever the window comes back into focus, as that is when the phone
 * has been in use.
 */
function CarryOn() {
  const trpc = useTRPC();
  const saved = useQuery(trpc.queue.get.queryOptions(undefined, { refetchOnWindowFocus: true }));
  const queue = usePlayer((state) => state.queue);
  const index = usePlayer((state) => state.index);
  const queuedAt = usePlayer((state) => state.queuedAt);
  const linked = usePlayer((state) => state.link !== null);
  const offer = carryOnOffer(saved.data, { queue, index, queuedAt });
  // The queue here is then the other device's already.
  if (!offer || linked) return null;
  const track = offer.tracks[offer.index];
  const device = offer.device ?? "another device";
  const carryOn = () => {
    if (track) startTrackAt(track.id, offer.seconds);
    usePlayer.getState().carryOn(offer.tracks, offer.index);
  };
  return (
    <div className="bg-secondary mx-3 mb-2.5 flex items-center gap-2.5 rounded-md px-2.5 py-2">
      <Smartphone aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block truncate text-[12.5px] font-semibold">From {device}</span>
        {track ? (
          <span className="text-muted-foreground block truncate text-xs">
            {track.title}
            {offer.seconds >= 1 ? `, ${formatDuration(offer.seconds)} in` : ""}
          </span>
        ) : null}
      </span>
      <Button size="xs" aria-label={`Carry on from ${device}`} onClick={carryOn}>
        Carry on
      </Button>
    </div>
  );
}

/** The track that is playing, its lamp lit while it sounds, then the head of what comes after it with the way to clear it. */
function Playing() {
  const track = useCurrentTrack();
  const playing = usePlayer((state) => state.playing);
  const from = usePlayer((state) => state.from);
  const fromLabel = useFromLabel(from);
  const after = usePlayer((state) => state.queue.slice(state.index + 1).reduce((sum, item) => sum + item.duration, 0));
  const rest = usePlayer((state) => Math.max(state.queue.length - state.index - 1, 0));
  if (!track) return null;
  return (
    <>
      <div className="bg-secondary flex h-11 shrink-0 items-center gap-2.5 border-y px-3.5">
        <span className="lamp" data-lit={playing} />
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-[13px] font-medium">{track.title}</span>
          <span className="text-muted-foreground block truncate text-xs">{track.artistName}</span>
        </span>
        <span className="text-muted-foreground text-xs tabular-nums">{formatDuration(track.duration)}</span>
      </div>
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 px-3.5 pt-3 pb-2">
        <h2 className="t-label text-[11px]">Up next</h2>
        {rest ? (
          <span className="text-muted-foreground text-xs">
            {from ? `from ${fromLabel}, ` : ""}
            {count(rest, "track")}, {formatLength(after)}
          </span>
        ) : null}
        {rest ? (
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground focus-visible:text-foreground ml-auto text-xs underline underline-offset-3 outline-none"
            onClick={usePlayer.getState().clear}
          >
            Clear
          </button>
        ) : null}
      </div>
    </>
  );
}

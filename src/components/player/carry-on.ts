import type { WebTrack } from "~/server/api/routers/library";
import type { RouterOutputs } from "~/trpc/react";

/** The queue another device last saved to the server, as `queue.get` returns it. */
export type SavedQueue = NonNullable<RouterOutputs["queue"]["get"]>;

/** What this browser's player holds, as far as an offer cares. */
type Here = { queue: WebTrack[]; index: number; queuedAt: number | null };

/** A saved queue worth offering: its tracks, where it was, how far in (seconds), and the device that left it. */
export type CarryOn = { tracks: WebTrack[]; index: number; seconds: number; device: string | null };

/**
 * Whether the queue saved on the server is worth carrying on with here: it
 * was saved after this browser chose its own queue, and it isn't the queue
 * already here (the same tracks in the same order, on the same track). How
 * far into the track each one is doesn't count. Null when there is nothing
 * to offer.
 */
export function carryOnOffer(saved: SavedQueue | null | undefined, here: Here): CarryOn | null {
  if (!saved?.tracks.length) return null;
  if (here.queuedAt !== null && saved.changedAt.getTime() <= here.queuedAt) return null;
  const index = Math.max(0, saved.tracks.findIndex((track) => track.id === saved.currentId));
  const same =
    saved.tracks.length === here.queue.length &&
    saved.tracks.every((track, i) => track.id === here.queue[i]?.id) &&
    saved.tracks[index]?.id === here.queue[here.index]?.id;
  if (same) return null;
  return { tracks: saved.tracks, index, seconds: saved.positionMs / 1000, device: saved.changedBy };
}

import "server-only";
import { eq, inArray } from "drizzle-orm";

import type { Scope } from "~/server/access";
import { db } from "~/server/db";
import { playQueue, track } from "~/server/db/app-schema";
import { placeInQueue } from "./play-queue-place";
import { listTracks, visibleTrackIds } from "./queries";

// The play queue a person last saved, one per user, so that playback can move
// between their devices. The iOS app saves and reads it through tRPC and
// Subsonic clients through their own calls; all of them share the one row.
// The website's is saved for it as it reports what it plays (`decks` router).

/**
 * The saved queue, with the tracks the person can still see in the order they
 * were saved, and which of them was playing how far in (`placeInQueue`). Null
 * when nothing is saved, or none of it is theirs to play now.
 */
export async function readPlayQueue(scope: Scope) {
  const [saved] = await db.select().from(playQueue).where(eq(playQueue.userId, scope.user.id));
  if (!saved) return null;
  const { tracks, currentIndex, positionMs } = await loadQueue(scope, saved);
  if (!tracks.length) return null;
  return { tracks, currentId: currentIndex === null ? null : tracks[currentIndex]!.id, currentIndex, positionMs, changedBy: saved.changedBy, changedAt: saved.updatedAt };
}

/** The tracks of a queue the person can see, in its order, and the place in them that is playing (`placeInQueue`). */
export async function loadQueue(scope: Scope, queue: Parameters<typeof placeInQueue>[0]) {
  const found = queue.trackIds.length ? await listTracks(scope, { where: inArray(track.id, queue.trackIds), limit: 10_000 }) : [];
  const rows = new Map(found.map((row) => [row.id, row]));
  const { trackIds, currentIndex, positionMs } = placeInQueue(queue, new Set(rows.keys()));
  return { tracks: trackIds.map((id) => rows.get(id)!), currentIndex, positionMs };
}

/**
 * Saves a queue as the person's one saved queue, and returns when. Tracks they
 * can't see are left out. `currentIndex` is for a client that knows which of a
 * track's places in the queue is playing. `client` names the device it came from.
 */
export async function savePlayQueue(
  scope: Scope,
  queue: { trackIds: number[]; currentId: number | null; currentIndex?: number | null; positionMs: number },
  client: string | null,
) {
  const placed = placeInQueue({ ...queue, currentIndex: queue.currentIndex ?? null }, new Set(await visibleTrackIds(scope, queue.trackIds)));
  const { trackIds, currentIndex, positionMs } = placed;
  const currentId = currentIndex === null ? null : trackIds[currentIndex]!;
  const values = { trackIds, currentId, currentIndex, positionMs, changedBy: client, updatedAt: new Date() };
  await db
    .insert(playQueue)
    .values({ userId: scope.user.id, ...values })
    .onConflictDoUpdate({ target: playQueue.userId, set: values });
  return values.updatedAt;
}

import { and, count, countDistinct, desc, eq, gte, notLike } from "drizzle-orm";
import { z } from "zod";

import { db } from "~/server/db";
import { accessLog, activity, playEvent, track } from "~/server/db/app-schema";
import { adminProcedure, router } from "../../trpc";

/** A stream counts as still playing for its track's length plus this, to cover a pause or a slow start. */
const graceMs = 60_000;

export const overviewRouter = router({
  /**
   * The Admin overview's live part: who is listening now, how many plays and
   * listeners since `dayStart` (the viewer's midnight), and the last few
   * changes from the activity log. Sign-ins are left out; Activity has them.
   */
  now: adminProcedure.input(z.object({ dayStart: z.date() })).query(async ({ input }) => {
    const now = Date.now();
    const [streams, [today], changes] = await Promise.all([
      db
        .selectDistinctOn([accessLog.username], {
          username: accessLog.username,
          client: accessLog.client,
          at: accessLog.at,
          title: track.title,
          artist: track.artistCredit,
          duration: track.duration,
        })
        .from(accessLog)
        .innerJoin(track, eq(track.id, accessLog.trackId))
        // No track is hours long, so an hour back finds every play still going.
        .where(and(eq(accessLog.endpoint, "stream"), eq(accessLog.ok, true), gte(accessLog.at, new Date(now - 3_600_000))))
        .orderBy(accessLog.username, desc(accessLog.at)),
      db
        .select({ plays: count(), listeners: countDistinct(playEvent.userId) })
        .from(playEvent)
        .where(gte(playEvent.at, input.dayStart)),
      db
        .select({ id: activity.id, at: activity.at, actorName: activity.actorName, action: activity.action, target: activity.target })
        .from(activity)
        .where(notLike(activity.action, "auth.%"))
        .orderBy(desc(activity.id))
        .limit(5),
    ]);
    return {
      // Listening: someone's latest stream, while the track it started would still be playing. A stream is logged once per play, not per seek.
      listening: streams.filter((stream) => stream.at.getTime() + stream.duration * 1000 + graceMs > now),
      plays: today?.plays ?? 0,
      listeners: today?.listeners ?? 0,
      changes,
    };
  }),
});

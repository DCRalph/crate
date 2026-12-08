import { and, desc, eq, ilike, isNotNull, or } from "drizzle-orm";
import { z } from "zod";

import { db } from "~/server/db";
import { track, trackWaveform } from "~/server/db/app-schema";
import { adminProcedure, router } from "../../trpc";

/** The visualiser lab (Admin > Visualisers), for trying visualisers on analysed tracks. */
export const visualisersRouter = router({
  /** Up to 60 tracks the music model has listened to, matching `search` in title or artist, longest first so there is plenty to watch. */
  tracks: adminProcedure.input(z.object({ search: z.string().max(200) })).query(async ({ input }) => {
    const words = `%${input.search.trim()}%`;
    return db
      .select({ id: track.id, title: track.title, artist: track.artistCredit, duration: track.duration, bpm: trackWaveform.bpm })
      .from(track)
      .innerJoin(trackWaveform, eq(trackWaveform.trackId, track.id))
      .where(and(isNotNull(trackWaveform.structure), input.search.trim() ? or(ilike(track.title, words), ilike(track.artistCredit, words)) : undefined))
      .orderBy(desc(track.duration))
      .limit(60);
  }),
});

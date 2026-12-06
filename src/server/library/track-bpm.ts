import { sql } from "drizzle-orm";

import { track, trackWaveform } from "~/server/db/app-schema";

/**
 * A track's tempo: what the beat grid model measured of the file as it is now
 * when it heard a beat, otherwise its BPM tag. Null when neither knows.
 */
export const trackBpm = sql<number | null>`coalesce(nullif((
  select ${trackWaveform.bpm} from ${trackWaveform}
  where ${trackWaveform.trackId} = ${track.id} and ${trackWaveform.size} = ${track.size} and ${trackWaveform.mtimeMs} = ${track.mtimeMs}
), 0), ${track.tagBpm})`;

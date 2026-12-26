import { sql } from "drizzle-orm";

import type { Camelot } from "~/lib/musical-key";
import { track, trackWaveform } from "~/server/db/app-schema";

/**
 * A track's key: what its file says (a tag, or its name), which a DJ's tools
 * put there, otherwise what was heard in the file as it is now. Null when
 * neither knows.
 */
export const trackKey = sql<Camelot | null>`coalesce(${track.tagKey}, nullif((
  select ${trackWaveform.key} from ${trackWaveform}
  where ${trackWaveform.trackId} = ${track.id} and ${trackWaveform.size} = ${track.size} and ${trackWaveform.mtimeMs} = ${track.mtimeMs}
), ''))`;

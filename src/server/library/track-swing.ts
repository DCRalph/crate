import { sql } from "drizzle-orm";

import type { Swing } from "~/lib/swing";
import { track, trackWaveform } from "~/server/db/app-schema";

/** A track's swing profile, measured of the file as it is now. Null until it has been. */
export const trackSwing = sql<Swing | null>`(
  select ${trackWaveform.swing} from ${trackWaveform}
  where ${trackWaveform.trackId} = ${track.id} and ${trackWaveform.size} = ${track.size} and ${trackWaveform.mtimeMs} = ${track.mtimeMs}
)`;

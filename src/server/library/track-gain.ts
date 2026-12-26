import { inArray, sql, type SQL } from "drizzle-orm";

import { referenceLoudness } from "~/lib/replay-gain";
import { db } from "~/server/db";
import { track, trackWaveform } from "~/server/db/app-schema";

/** How loud a track is, in LUFS, as measured of the file as it is now. Null until it has been. */
const loudness = sql<number | null>`(
  select (${trackWaveform.quality}->>'loudness')::float8 from ${trackWaveform}
  where ${trackWaveform.trackId} = ${track.id} and ${trackWaveform.size} = ${track.size} and ${trackWaveform.mtimeMs} = ${track.mtimeMs}
)`;

/** How far a loudness is from the one everything is brought to, in dB. */
const gainOf = (lufs: SQL) => sql<number>`round((${sql.raw(String(referenceLoudness))} - ${lufs})::numeric, 2)::float8`;

/**
 * How far a track is from the loudness everything is brought to, in dB, or
 * null when nothing says: what was measured, otherwise its ReplayGain tag. The
 * tag comes second because most files have none, and those that do were tagged
 * by different tools to different levels.
 */
export const trackGain = sql<number | null>`coalesce(${gainOf(loudness)}, ${track.trackGain})`;

/**
 * The same of each album as a whole, as far as its tracks have been measured:
 * their loudness averaged as sound adds up, each for as long as it lasts.
 * Albums with none measured are left out, and their tracks go by the tag.
 */
async function albumGains(albumIds: number[]) {
  if (!albumIds.length) return new Map<number, number>();
  const measured = db
    .select({ albumId: track.albumId, seconds: sql`greatest(${track.duration}, 1)`.as("seconds"), lufs: sql`${loudness}`.as("lufs") })
    .from(track)
    .where(inArray(track.albumId, albumIds))
    .as("measured");
  const rows = await db
    .select({ albumId: measured.albumId, gain: gainOf(sql`10 * log(sum(${measured.seconds} * power(10::float8, ${measured.lufs} / 10)) / sum(${measured.seconds}))`) })
    .from(measured)
    .where(sql`${measured.lufs} is not null`)
    .groupBy(measured.albumId);
  return new Map(rows.map((row) => [row.albumId, row.gain]));
}

/** Rows of tracks with their album's measured gain in place of the tag's. Asked for once an album, where a column would add the album up again for each of its tracks. */
export async function withAlbumGain<Row extends { albumId: number; albumGain: number | null }>(rows: Row[]) {
  const gains = await albumGains([...new Set(rows.map((row) => row.albumId))]);
  return rows.map((row) => ({ ...row, albumGain: gains.get(row.albumId) ?? row.albumGain }));
}

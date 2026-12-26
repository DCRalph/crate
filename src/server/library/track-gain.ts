import { sql } from "drizzle-orm";

import { referenceLufs } from "~/lib/replay-gain";
import { track, trackWaveform } from "~/server/db/app-schema";

// ReplayGain for every track, in dB, and its peak as a ratio of full scale.
// Worked out from how loud the file was measured to be, so that every track is
// levelled against the same mark; the file's own tags, which few files have
// and which come from all sorts of tools, only until it has been.

/** One thing measured of the file as it is now. Null when it hasn't been. */
const measured = (name: "lufs" | "peak") => sql`(
  select (${trackWaveform.loudness}->>${sql.raw(`'${name}'`)})::float8 from ${trackWaveform}
  where ${trackWaveform.trackId} = ${track.id} and ${trackWaveform.size} = ${track.size} and ${trackWaveform.mtimeMs} = ${track.mtimeMs}
)`;

/**
 * Something worked out over the numbered tracks of a track's album. An album
 * is often only a folder of singles, which have no numbers and no level in
 * common: they have no album gain, and players then use the track's own.
 */
const overAlbum = (value: ReturnType<typeof sql>) => sql`(
  select ${value} from ${track} as beside inner join ${trackWaveform} as heard
    on heard.track_id = beside.id and heard.size = beside.size and heard.mtime_ms = beside.mtime_ms
  where ${track.trackNumber} is not null and beside.album_id = ${track.albumId} and beside.track_number is not null and heard.loudness->>'lufs' is not null
)`;

export const trackGain = sql<number | null>`coalesce(${sql.raw(String(referenceLufs))} - ${measured("lufs")}, ${track.trackGain})`;
export const trackPeak = sql<number | null>`coalesce(${measured("peak")}, ${track.trackPeak})`;

/** The loudness of the album's tracks end to end: their energy, each for as long as it lasts. */
const albumLufs = overAlbum(sql`10 * log(sum(greatest(beside.duration, 1) * power(10, (heard.loudness->>'lufs')::float8 / 10)) / sum(greatest(beside.duration, 1)))`);
export const albumGain = sql<number | null>`case when ${measured("lufs")} is null then ${track.albumGain} else ${sql.raw(String(referenceLufs))} - ${albumLufs} end`;
export const albumPeak = sql<number | null>`case when ${measured("lufs")} is null then ${track.albumPeak} else ${overAlbum(sql`max((heard.loudness->>'peak')::float8)`)} end`;

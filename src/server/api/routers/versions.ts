import { inArray } from "drizzle-orm";
import { z } from "zod";

import type { Scope } from "~/server/access";
import { track } from "~/server/db/app-schema";
import { listTracks, songRows, versionsFor, type TrackRow } from "~/server/library/queries";
import { copiesOf, songsOf, versionOf } from "~/server/library/versions";
import { protectedProcedure, router } from "../trpc";
import { toWebTrack } from "./library";

/** A version of a song as the lists show it: the track, its version label (null for the original) and the folder it sits in. */
const toVersion = (scope: Scope, row: TrackRow) => ({
  ...toWebTrack(scope, row),
  label: versionOf(row.title).label,
  /** Its folder inside the library ("9/darby/kaden"), "" at the top. */
  folder: row.relPath.slice(0, Math.max(row.relPath.lastIndexOf("/"), 0)),
});
export type VersionTrack = ReturnType<typeof toVersion>;

/** Original first, then by label, length, and folder. */
const versionOrder = (a: VersionTrack, b: VersionTrack) =>
  (a.label ?? "").localeCompare(b.label ?? "") || a.duration - b.duration || a.folder.localeCompare(b.folder) || a.id - b.id;

/** Ids per query: well under postgres's 65,535 bind parameters, however many copies a library has. */
const idsPerQuery = 5_000;

/** The full rows for `ids`, in scope, as versions. Read a chunk of ids at a time. */
async function versionTracks(scope: Scope, ids: number[]) {
  const chunks = Array.from({ length: Math.ceil(ids.length / idsPerQuery) }, (_, i) => ids.slice(i * idsPerQuery, (i + 1) * idsPerQuery));
  const rows = await Promise.all(chunks.map((chunk) => listTracks(scope, { where: inArray(track.id, chunk), limit: chunk.length })));
  return rows.flat().map((row) => toVersion(scope, row));
}

/**
 * Versions of a song and copies of a recording, worked out from titles on
 * every read (see `versions.ts`), so nothing is stored. Read only: the files
 * on disk are the truth, so nothing here removes one.
 */
export const versionsRouter = router({
  /** Every version of a track's song, itself included, or none when it is the only one. */
  ofTrack: protectedProcedure.input(z.object({ trackId: z.number().int() })).query(async ({ ctx, input }) => {
    const song = (await versionsFor(ctx.scope, [input.trackId])).get(input.trackId) ?? [];
    return (await versionTracks(ctx.scope, song.map((row) => row.id))).sort(versionOrder);
  }),

  /** Every set of copies in scope (the same version of a song, the same length), by artist then title. */
  duplicates: protectedProcedure.query(async ({ ctx }) => {
    const sets = songsOf(await songRows(ctx.scope)).flatMap((song) => copiesOf(song));
    const byId = new Map((await versionTracks(ctx.scope, sets.flat().map((row) => row.id))).map((row) => [row.id, row]));
    return sets
      .map((set) => set.flatMap((row) => byId.get(row.id) ?? []).sort(versionOrder))
      .filter((set) => set.length > 1)
      .sort((a, b) => a[0]!.artistName.localeCompare(b[0]!.artistName) || a[0]!.title.localeCompare(b[0]!.title));
  }),
});

import { TRPCError } from "@trpc/server";
import { and, asc, between, count, desc, eq, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";

import { firstRecording, groupDecades, groupGenres } from "~/lib/browse";
import { playRanges } from "~/lib/most-played";
import { searchAllCap, searchKinds, type SearchKind } from "~/lib/search";
import { inScope, type Scope } from "~/server/access";
import { db } from "~/server/db";
import { album, annotation, annotationTypes, artist, track } from "~/server/db/app-schema";
import { drawLabel, labelFor } from "~/server/library/label-cover";
import {
  albumOrder,
  albumsHolding,
  albumsWith,
  albumYears,
  annotate,
  countAlbums,
  genreUses,
  libraryFolders,
  listAlbums,
  listAlbumsByPlays,
  listArtists,
  listMixes,
  listMostPlayed,
  listTracks,
  search,
  searchTotals,
  playCounts,
  tracksInGenre,
  tracksWith,
  versionsFor,
  type TrackRow,
} from "~/server/library/queries";
import { trackBpm } from "~/server/library/track-bpm";
import { trackKey } from "~/server/library/track-key";
import { copiesOf } from "~/server/library/versions";
import { structureOf, waveformBands, waveformDetail, waveformOf, waveformThumbs } from "~/server/library/waveform";
import { buildListQuery, listResult, type ListColumnMap } from "~/server/list/build-list-query";
import { createListInputSchema } from "~/server/list/list-input";
import { recordPlay } from "~/server/logs";
import { clientIp } from "~/server/request-origin";
import { protectedProcedure, router } from "../trpc";

/** A track as the web app shows it. */
export const toWebTrack = (scope: Scope, row: TrackRow) => ({
  id: row.id,
  title: row.title,
  albumId: row.albumId,
  albumName: row.albumName,
  // The full artist credit to show, and the first artist on it to link to.
  artistId: row.artistId,
  artistName: row.artistName,
  trackNumber: row.trackNumber,
  discNumber: row.discNumber,
  duration: row.duration,
  suffix: row.suffix,
  bitRate: row.bitRate,
  // ReplayGain in dB, for the player's volume levelling.
  trackGain: row.trackGain,
  albumGain: row.albumGain,
  bpm: row.bpm,
  key: row.key,
  swing: row.swing,
  starred: !!row.starredAt,
  canDownload: scope.downloadLibraryIds.has(row.libraryId),
});
export type WebTrack = ReturnType<typeof toWebTrack>;

const byAlbumName = asc(sql`lower(${album.name})`);
const albumSorts = {
  added: [desc(album.createdAt), desc(album.id)],
  name: [byAlbumName, asc(album.id)],
  artist: [asc(sql`lower(${album.artistCredit})`), byAlbumName, asc(album.id)],
  year: [desc(sql`coalesce(${album.year}, 0)`), byAlbumName, asc(album.id)],
};

/** Browsing by a genre (any spelling of it), a decade (its first year), or both. */
const browseFilter = z.object({
  genre: z.string().trim().min(1).max(200).optional(),
  decade: z.number().int().min(firstRecording).max(2990).multipleOf(10).optional(),
});

/**
 * What a browse filter comes to: a condition on albums, and one on tracks
 * (which `listTracks` joins to their album). A genre is every spelling of it
 * in scope (see `genreKey`); an album is in it when any of its tracks is.
 * A decade goes by the album's year.
 */
async function filterWhere(scope: Scope, { genre, decade }: z.infer<typeof browseFilter>) {
  const byGenre = genre === undefined ? undefined : await tracksInGenre(scope, genre);
  const byDecade = decade === undefined ? undefined : between(album.year, decade, decade + 9);
  return {
    albums: and(byGenre && albumsHolding(byGenre), byDecade),
    tracks: and(byGenre, byDecade),
  };
}

/** What the Tracks page can search, sort and filter on. */
const trackListColumns = {
  title: { column: track.title, type: "text", searchable: true, sortable: true },
  artistName: { column: track.artistCredit, type: "text", searchable: true, sortable: true, filterable: true },
  albumName: { column: album.name, type: "text", searchable: true, sortable: true, filterable: true },
  genre: { column: track.genre, type: "text", sortable: true, filterable: true },
  year: { column: track.year, type: "number", sortable: true, filterable: true },
  suffix: { column: track.suffix, type: "enum", sortable: true, filterable: true },
  bitRate: { column: track.bitRate, type: "number", sortable: true, filterable: true },
  duration: { column: track.duration, type: "number", sortable: true },
  bpm: { column: trackBpm, type: "number", sortable: true, filterable: true },
  key: { column: trackKey, type: "enum", sortable: true, filterable: true },
  createdAt: { column: track.createdAt, type: "date", sortable: true, filterable: true },
} satisfies ListColumnMap;

export const libraryRouter = router({
  /** Every track the user can reach, a page at a time, for the Tracks page's table. */
  tracks: protectedProcedure.input(createListInputSchema({ defaultPageSize: 50 })).query(async ({ ctx, input }) => {
    const query = buildListQuery(trackListColumns, input, { defaultSort: [asc(sql`lower(${track.title})`), asc(track.id)] });
    const [rows, [total]] = await Promise.all([
      listTracks(ctx.scope, { where: query.where, orderBy: query.orderBy, limit: query.limit, offset: query.offset }),
      db
        .select({ total: count() })
        .from(track)
        .innerJoin(album, eq(album.id, track.albumId))
        .where(and(inScope(track.libraryId, ctx.scope), query.where)),
    ]);
    return listResult(
      rows.map((row) => ({ ...toWebTrack(ctx.scope, row), genre: row.genre, year: row.year, createdAt: row.createdAt })),
      total?.total ?? 0,
      input,
    );
  }),


  /** A track and the tracks that mix with it: a key beside its key on the Camelot wheel, a tempo near its tempo. */
  /** The folders inside a library the user reaches that hold music, for picking one (a folder rule's, a smart playlist's). */
  folders: protectedProcedure.input(z.object({ id: z.number().int() })).query(({ ctx, input }) => libraryFolders(ctx.scope, input.id)),

  mixes: protectedProcedure.input(z.object({ id: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const found = await listMixes(ctx.scope, input.id);
    if (!found) throw new TRPCError({ code: "NOT_FOUND", message: "Track not found." });
    return { track: toWebTrack(ctx.scope, found.track), tracks: found.tracks.map((row) => toWebTrack(ctx.scope, row)) };
  }),

  /** A page of albums, of a genre or decade if one is given. `recent` and `frequent` follow the user's own plays. */
  albums: protectedProcedure
    .input(
      browseFilter.extend({
        sort: z.enum(["added", "name", "artist", "year", "recent", "frequent"]).default("added"),
        cursor: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(120).default(60),
      }),
    )
    .query(async ({ ctx, input }) => {
      const { albums: where } = await filterWhere(ctx.scope, input);
      const page = { limit: input.limit, offset: input.cursor, where };
      const items =
        input.sort === "recent" || input.sort === "frequent"
          ? await listAlbumsByPlays(ctx.scope, input.sort, page)
          : await listAlbums(ctx.scope, { orderBy: albumSorts[input.sort], ...page });
      return { items, nextCursor: items.length === input.limit ? input.cursor + input.limit : null };
    }),

  album: protectedProcedure.input(z.object({ id: z.number().int() })).query(async ({ ctx, input }) => {
    const [found] = await listAlbums(ctx.scope, { where: eq(album.id, input.id) });
    if (!found) throw new TRPCError({ code: "NOT_FOUND", message: "Album not found." });
    const tracks = await listTracks(ctx.scope, { where: eq(track.albumId, input.id), limit: 5000 });
    return { ...found, tracks: tracks.map((row) => toWebTrack(ctx.scope, row)) };
  }),

  /** Everyone credited on a track or album, joint credits split into their artists. */
  artists: protectedProcedure.query(({ ctx }) => listArtists(ctx.scope)),

  /** One artist with every album they are on, including other people's, and every track they are credited on. */
  artist: protectedProcedure.input(z.object({ id: z.number().int() })).query(async ({ ctx, input }) => {
    const [found] = await listArtists(ctx.scope, { where: eq(artist.id, input.id) });
    if (!found) throw new TRPCError({ code: "NOT_FOUND", message: "Artist not found." });
    const albums = await listAlbums(ctx.scope, {
      where: albumsWith(input.id),
      orderBy: [desc(sql`coalesce(${album.year}, 0)`), byAlbumName],
      limit: 2000,
    });
    const tracks = await listTracks(ctx.scope, {
      where: tracksWith(input.id),
      orderBy: [asc(sql`lower(${track.title})`), asc(track.id)],
      limit: 2000,
    });
    return { ...found, albums, tracks: tracks.map((row) => toWebTrack(ctx.scope, row)) };
  }),

  /**
   * Artists, albums and tracks matching a query, closest first, with how many
   * of each there are in all. `limit` is how many of each kind come back
   * (tracks get 50 without one); `all` names one kind to list in full, up to
   * `searchAllCap`.
   */
  search: protectedProcedure
    .input(
      z.object({
        query: z.string().trim().min(1).max(200),
        limit: z.number().int().min(1).max(50).optional(),
        all: z.enum(searchKinds).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const page = (kind: SearchKind, fallback = 20) => ({ limit: input.all === kind ? searchAllCap : (input.limit ?? fallback) });
      const [found, totals] = await Promise.all([
        search(ctx.scope, input.query, { artists: page("artists"), albums: page("albums"), tracks: page("tracks", 50) }),
        searchTotals(ctx.scope, input.query),
      ]);
      return { ...found, tracks: found.tracks.map((row) => toWebTrack(ctx.scope, row)), totals };
    }),

  /**
   * The Browse page: every genre (its tags folded together, biggest first)
   * with a record label drawn for it as albums without art get, every decade,
   * and how many albums there are in all. The Albums page's filters read it too.
   */
  browse: protectedProcedure.query(async ({ ctx }) => {
    const [uses, years, total] = await Promise.all([genreUses(ctx.scope), albumYears(ctx.scope), countAlbums(ctx.scope)]);
    return {
      total,
      genres: groupGenres(uses).map((genre) => {
        const label = labelFor("genre", genre.key);
        return { ...genre, cover: drawLabel(label, 400) };
      }),
      decades: groupDecades(years),
    };
  }),

  /** How many albums a genre or decade (or both) holds, and its tracks oldest album first, to play. */
  filtered: protectedProcedure.input(browseFilter).query(async ({ ctx, input }) => {
    const where = await filterWhere(ctx.scope, input);
    const [albumCount, tracks] = await Promise.all([
      countAlbums(ctx.scope, where.albums),
      listTracks(ctx.scope, {
        where: where.tracks,
        orderBy: [asc(sql`coalesce(${album.year}, 0)`), byAlbumName, asc(album.id), ...albumOrder],
        limit: 5000,
      }),
    ]);
    return { albumCount, tracks: tracks.map((row) => toWebTrack(ctx.scope, row)) };
  }),

  /** What the home page opens with: the albums this person last played, the newest in the library, and the ones they play most. */
  home: protectedProcedure.query(async ({ ctx }) => {
    const [recent, added, frequent] = await Promise.all([
      listAlbumsByPlays(ctx.scope, "recent", { limit: 12 }),
      listAlbums(ctx.scope, { orderBy: albumSorts.added, limit: 12 }),
      listAlbumsByPlays(ctx.scope, "frequent", { limit: 12 }),
    ]);
    return { recent, added, frequent };
  }),

  /** A track's loudness along its length, 0 to 255 a slice, for the deck's waveform. Null when the file can't be read. */
  waveform: protectedProcedure.input(z.object({ trackId: z.number().int() })).query(async ({ ctx, input }) => {
    const [found] = await listTracks(ctx.scope, { where: eq(track.id, input.trackId) });
    if (!found) throw new TRPCError({ code: "NOT_FOUND", message: "Track not found." });
    return waveformOf(found.id);
  }),

  /** A track's bass, mids and highs, to draw it beat by beat (`readBands`). Decoded now, so only ask for what is on screen or being downloaded. Null when it can't be read. */
  waveformBands: protectedProcedure.input(z.object({ trackId: z.number().int() })).query(async ({ ctx, input }) => {
    const [found] = await listTracks(ctx.scope, { where: eq(track.id, input.trackId) });
    if (!found) throw new TRPCError({ code: "NOT_FOUND", message: "Track not found." });
    return waveformBands(found.id, found.duration);
  }),

  /** The same in one, for the iOS app before 0.8. */
  waveformDetail: protectedProcedure.input(z.object({ trackId: z.number().int() })).query(async ({ ctx, input }) => {
    const [found] = await listTracks(ctx.scope, { where: eq(track.id, input.trackId) });
    if (!found) throw new TRPCError({ code: "NOT_FOUND", message: "Track not found." });
    return waveformDetail(found.id, found.duration);
  }),

  /** A track's beat grid and sections as the music model hears them, for visualisers. Null when it hasn't listened. */
  structure: protectedProcedure.input(z.object({ trackId: z.number().int() })).query(async ({ ctx, input }) => {
    const [found] = await listTracks(ctx.scope, { where: eq(track.id, input.trackId) });
    if (!found) throw new TRPCError({ code: "NOT_FOUND", message: "Track not found." });
    return structureOf(found.id);
  }),

  /**
   * What a page of track rows draws beside each track: its small waveform (64 numbers from 0 to 255, or null for
   * one with none yet or out of reach), how often this person has played it, and how many versions of its song
   * there are (0 when it is the only one; `copies` when they are all the same recording). Only what scans stored
   * is read; nothing is decoded on demand.
   */
  trackRows: protectedProcedure.input(z.object({ trackIds: z.array(z.number().int()).max(500) })).query(async ({ ctx, input }) => {
    const [thumbs, plays, versions] = await Promise.all([
      waveformThumbs(ctx.scope, input.trackIds),
      playCounts(ctx.scope, input.trackIds),
      versionsFor(ctx.scope, input.trackIds),
    ]);
    return Object.fromEntries(
      input.trackIds.map((id) => {
        const song = versions.get(id) ?? [];
        const copies = song.length > 1 && copiesOf(song)[0]?.length === song.length;
        return [id, { peaks: thumbs[id] ?? null, plays: plays.get(id) ?? 0, versions: song.length, copies }];
      }),
    );
  }),

  /** The user's liked tracks, most recently liked first. */
  liked: protectedProcedure.query(async ({ ctx }) => {
    const tracks = await listTracks(ctx.scope, {
      where: isNotNull(annotation.starredAt),
      orderBy: [desc(annotation.starredAt), desc(track.id)],
      limit: 5000,
    });
    return tracks.map((row) => toWebTrack(ctx.scope, row));
  }),

  /** The user's most played tracks over a range, each with its play count in that range, for the Most played page. */
  mostPlayed: protectedProcedure.input(z.object({ range: z.enum(playRanges) })).query(async ({ ctx, input }) => {
    const tracks = await listMostPlayed(ctx.scope, input.range);
    return tracks.map((row) => ({ ...toWebTrack(ctx.scope, row), plays: row.plays }));
  }),

  star: protectedProcedure
    .input(z.object({ type: z.enum(annotationTypes), id: z.number().int(), starred: z.boolean() }))
    .mutation(({ ctx, input }) => annotate(ctx.scope.user.id, input.type, input.id, { starred: input.starred })),

  /** Called by the website's player and the app's once a track has mostly played. */
  recordPlay: protectedProcedure.input(z.object({ trackId: z.number().int() })).mutation(async ({ ctx, input }) => {
    const [found] = await listTracks(ctx.scope, { where: eq(track.id, input.trackId) });
    if (!found) throw new TRPCError({ code: "NOT_FOUND", message: "Track not found." });
    await recordPlay({
      userId: ctx.scope.user.id,
      username: ctx.scope.user.username,
      trackId: found.id,
      title: found.title,
      artistName: found.artistName,
      client: ctx.caller.client,
      ip: clientIp(ctx.headers),
    });
  }),
});

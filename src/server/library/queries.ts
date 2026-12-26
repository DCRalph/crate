import "server-only";
import { and, asc, count, countDistinct, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, notInArray, or, sql, type AnyColumn, type SQL } from "drizzle-orm";

import { genreKey } from "~/lib/browse";
import { compatibleKeys } from "~/lib/musical-key";
import { playsSince, type PlayRange } from "~/lib/most-played";
import { inScope, type Scope } from "~/server/access";
import { db, type Db } from "~/server/db";
import {
  album,
  annotation,
  artist,
  folderRule,
  library,
  playEvent,
  playlist,
  playlistFolder,
  playlistPin,
  playlistTrack,
  ruleItemAudience,
  track,
  trackArtist,
  trackWaveform,
  type AnnotationType,
} from "~/server/db/app-schema";
import { user } from "~/server/db/schema";
import { seenBy } from "~/lib/audience";
import { audienceResolver, canListen, type AudienceResolver } from "~/server/playlists/resolve-audience";
import type { Heard } from "./analysis/quality";
import type { Sound } from "./sonic";
import { trackBpm } from "./track-bpm";
import { trackGain, withAlbumGain } from "./track-gain";
import { trackKey } from "./track-key";
import { songsOf, type SongRow } from "./versions";

// Every read of the library, for both the web API and the Subsonic API. Each
// takes a scope and only ever returns what that scope's libraries contain.

type Page = { limit?: number; offset?: number };

/** The current user's star and rating on a row of the given type. */
const annotationOf = (scope: Scope, itemType: AnnotationType, idColumn: typeof track.id | typeof album.id | typeof artist.id) =>
  and(eq(annotation.userId, scope.user.id), eq(annotation.itemType, itemType), eq(annotation.itemId, idColumn));

/** Everyone credited on a track, in the order the credit names them. */
const creditedArtists = sql<{ id: number; name: string }[]>`(
  select coalesce(json_agg(json_build_object('id', credited.id, 'name', credited.name) order by credit.position), '[]'::json)
  from ${trackArtist} as credit inner join ${artist} as credited on credited.id = credit.artist_id
  where credit.track_id = ${track.id}
)`;

/** Joins a track to its analysis, when that is of the file as it is now. */
const analysisOf = and(eq(trackWaveform.trackId, track.id), eq(trackWaveform.size, track.size), eq(trackWaveform.mtimeMs, track.mtimeMs));

const trackColumns = {
  id: track.id,
  title: track.title,
  albumId: track.albumId,
  albumName: album.name,
  /** The album artist as shown. */
  albumArtistName: album.artistCredit,
  /** The first credited artist. */
  artistId: track.artistId,
  /** The artist line as shown, joint credits and all. */
  artistName: track.artistCredit,
  artists: creditedArtists,
  trackNumber: track.trackNumber,
  discNumber: track.discNumber,
  year: track.year,
  genre: track.genre,
  duration: track.duration,
  bitRate: track.bitRate,
  /** How far to turn it, and its album, to play as loud as the rest, in dB (track-gain.ts). The album's is the tag's until `withAlbumGain`. */
  trackGain,
  albumGain: track.albumGain,
  trackPeak: track.trackPeak,
  albumPeak: track.albumPeak,
  bpm: trackBpm,
  /** The key as a Camelot code. */
  key: trackKey,
  size: track.size,
  suffix: track.suffix,
  contentType: track.contentType,
  relPath: track.relPath,
  libraryId: track.libraryId,
  createdAt: track.createdAt,
  starredAt: annotation.starredAt,
  rating: annotation.rating,
};

export type TrackRow = Awaited<ReturnType<typeof listTracks>>[number];

/** Album order: disc, then track number, then title. */
export const albumOrder = [asc(track.discNumber), asc(track.trackNumber), asc(track.title)];

export async function listTracks(scope: Scope, options: Page & { where?: SQL; orderBy?: SQL[] } = {}) {
  const rows = await db
    .select(trackColumns)
    .from(track)
    .innerJoin(album, eq(album.id, track.albumId))
    .leftJoin(annotation, annotationOf(scope, "track", track.id))
    .where(and(inScope(track.libraryId, scope), options.where))
    .orderBy(...(options.orderBy ?? albumOrder))
    .limit(options.limit ?? 500)
    .offset(options.offset ?? 0);
  return withAlbumGain(rows);
}

/** One track with the file and library source details the media routes need, or undefined when it isn't in scope. */
export async function findTrackFile(scope: Scope, id: number) {
  const [row] = await db
    .select({
      id: track.id,
      path: track.path,
      relPath: track.relPath,
      size: track.size,
      mtimeMs: track.mtimeMs,
      title: track.title,
      artistName: track.artistCredit,
      suffix: track.suffix,
      contentType: track.contentType,
      bitRate: track.bitRate,
      libraryId: track.libraryId,
      libraryPath: library.path,
      sourceType: library.sourceType,
      sourceConfig: library.sourceConfig,
      heard: trackWaveform.quality,
    })
    .from(track)
    .innerJoin(library, eq(library.id, track.libraryId))
    .leftJoin(trackWaveform, analysisOf)
    .where(and(eq(track.id, id), inScope(track.libraryId, scope)));
  return row;
}

export type TrackFile = NonNullable<Awaited<ReturnType<typeof findTrackFile>>>;

const albumColumns = {
  id: album.id,
  name: album.name,
  /** The first artist on the album artist credit. */
  artistId: album.artistId,
  /** The album artist as shown. */
  artistName: album.artistCredit,
  year: album.year,
  genre: album.genre,
  trackCount: album.trackCount,
  duration: album.duration,
  createdAt: album.createdAt,
  libraryId: album.libraryId,
  starredAt: annotation.starredAt,
  rating: annotation.rating,
};

export type AlbumRow = Awaited<ReturnType<typeof listAlbums>>[number];

export async function listAlbums(scope: Scope, options: Page & { where?: SQL; orderBy?: SQL[] } = {}) {
  return db
    .select(albumColumns)
    .from(album)
    .leftJoin(annotation, annotationOf(scope, "album", album.id))
    .where(and(inScope(album.libraryId, scope), options.where))
    .orderBy(...(options.orderBy ?? [asc(sql`lower(${album.name})`)]))
    .limit(options.limit ?? 50)
    .offset(options.offset ?? 0);
}

/** Albums by the user's own listening: most recently played, or most played. `where` narrows the albums, as `listAlbums` takes it. */
export async function listAlbumsByPlays(scope: Scope, by: "recent" | "frequent", page: Page & { where?: SQL } = {}) {
  const order = by === "recent" ? desc(sql`max(${playEvent.at})`) : desc(count());
  const ranked = await db
    .select({ albumId: track.albumId })
    .from(playEvent)
    .innerJoin(track, eq(track.id, playEvent.trackId))
    .innerJoin(album, eq(album.id, track.albumId))
    .where(and(eq(playEvent.userId, scope.user.id), inScope(track.libraryId, scope), page.where))
    .groupBy(track.albumId)
    .orderBy(order, asc(track.albumId))
    .limit(page.limit ?? 50)
    .offset(page.offset ?? 0);
  const ids = ranked.map((row) => row.albumId);
  if (!ids.length) return [];
  const albums = new Map((await listAlbums(scope, { where: inArray(album.id, ids), limit: ids.length })).map((row) => [row.id, row]));
  return ids.flatMap((id) => albums.get(id) ?? []);
}

export type MostPlayedRow = Awaited<ReturnType<typeof listMostPlayed>>[number];

/**
 * The user's own most played tracks over a range, each with how many times
 * they played it in that range and when they last did. Most plays first, then
 * the one played most recently. Worked out from their plays on every read, so
 * it is never stale and nothing is stored. Read by the Most played page and
 * the Subsonic playlist of the same name.
 */
export async function listMostPlayed(scope: Scope, range: PlayRange, limit = 50) {
  const since = playsSince(range);
  const plays = db
    .select({
      trackId: playEvent.trackId,
      plays: sql<number>`count(*)::int`.as("plays"),
      // Never null: every group has a play.
      lastPlayedAt: sql<Date>`max(${playEvent.at})`.mapWith(playEvent.at).as("last_played_at"),
    })
    .from(playEvent)
    .where(and(eq(playEvent.userId, scope.user.id), since ? gte(playEvent.at, since) : undefined))
    .groupBy(playEvent.trackId)
    .as("plays");

  const rows = await db
    .select({ ...trackColumns, plays: plays.plays, lastPlayedAt: plays.lastPlayedAt })
    .from(plays)
    .innerJoin(track, eq(track.id, plays.trackId))
    .innerJoin(album, eq(album.id, track.albumId))
    .leftJoin(annotation, annotationOf(scope, "track", track.id))
    .where(inScope(track.libraryId, scope))
    .orderBy(desc(plays.plays), desc(plays.lastPlayedAt), asc(track.id))
    .limit(limit);
  return withAlbumGain(rows);
}

/** How many times this person has played each of `trackIds`, all time, for the counts on track rows. Tracks they never played are left out. */
export async function playCounts(scope: Scope, trackIds: number[]) {
  if (!trackIds.length) return new Map<number, number>();
  const rows = await db
    .select({ trackId: playEvent.trackId, plays: sql<number>`count(*)::int` })
    .from(playEvent)
    .innerJoin(track, eq(track.id, playEvent.trackId))
    .where(and(eq(playEvent.userId, scope.user.id), inArray(playEvent.trackId, trackIds), inScope(track.libraryId, scope)))
    .groupBy(playEvent.trackId);
  return new Map(rows.map((row) => [row.trackId, row.plays]));
}

/** How often this person has played something, and when they last did. Null when they never have. */
export type Plays = { plays: number | null; lastPlayedAt: Date | null };
/** `heard` is what analysis heard in the file as it is now, null until it has. */
export type TrackDetails = Plays & { heard: Heard | null };

/** What Subsonic clients show of tracks beyond their rows, by track id. */
export async function trackDetails(scope: Scope, trackIds: number[]): Promise<Map<number, TrackDetails>> {
  if (!trackIds.length) return new Map();
  const plays = db
    .select({
      trackId: playEvent.trackId,
      plays: sql<number>`count(*)::int`.as("plays"),
      lastPlayedAt: sql<Date>`max(${playEvent.at})`.mapWith(playEvent.at).as("last_played_at"),
    })
    .from(playEvent)
    .where(and(eq(playEvent.userId, scope.user.id), inArray(playEvent.trackId, trackIds)))
    .groupBy(playEvent.trackId)
    .as("plays");
  const rows = await db
    .select({ id: track.id, plays: plays.plays, lastPlayedAt: plays.lastPlayedAt, heard: trackWaveform.quality })
    .from(track)
    .leftJoin(plays, eq(plays.trackId, track.id))
    .leftJoin(trackWaveform, analysisOf)
    .where(and(inArray(track.id, trackIds), inScope(track.libraryId, scope)));
  return new Map(rows.map((row) => [row.id, row]));
}

/** What is known of how every track in scope sounds, for telling which are alike (`sonic.ts`). */
export async function listSounds(scope: Scope): Promise<Sound[]> {
  const energy = sql<number | null>`(select avg((section->>'energy')::real) from jsonb_path_query(${trackWaveform.structure}, '$.sections[*]') as section)`;
  return db
    .select({ id: track.id, bpm: trackBpm, key: trackKey, energy, genre: track.genre })
    .from(track)
    .leftJoin(trackWaveform, analysisOf)
    .where(inScope(track.libraryId, scope));
}

/** Whether `client` already had a play of a track recorded for this person since `since`. */
export async function playedSince(scope: Scope, trackId: number, client: string | null, since: Date) {
  const [found] = await db
    .select({ id: playEvent.id })
    .from(playEvent)
    .where(and(eq(playEvent.userId, scope.user.id), eq(playEvent.trackId, trackId), client === null ? isNull(playEvent.client) : eq(playEvent.client, client), gte(playEvent.at, since)))
    .limit(1);
  return !!found;
}

/** How many plays each of `albumIds` has had from this person, all its tracks together, and the last of them. Albums they never played are left out. */
export async function albumPlays(scope: Scope, albumIds: number[]): Promise<Map<number, Plays>> {
  if (!albumIds.length) return new Map();
  const rows = await db
    .select({ albumId: track.albumId, plays: sql<number>`count(*)::int`, lastPlayedAt: sql<Date>`max(${playEvent.at})`.mapWith(playEvent.at) })
    .from(playEvent)
    .innerJoin(track, eq(track.id, playEvent.trackId))
    .where(and(eq(playEvent.userId, scope.user.id), inArray(track.albumId, albumIds), inScope(track.libraryId, scope)))
    .groupBy(track.albumId);
  return new Map(rows.map((row) => [row.albumId, row]));
}

/** What telling versions apart needs of each track in scope (see `versions.ts`). `where` narrows them. */
export async function songRows(scope: Scope, where?: SQL): Promise<SongRow[]> {
  return db
    .select({ id: track.id, artistId: track.artistId, title: track.title, duration: track.duration })
    .from(track)
    .where(and(inScope(track.libraryId, scope), where));
}

/**
 * For each of `trackIds` in scope that has other versions, every version of
 * its song, itself included. Only tracks by the same first artists are read.
 */
export async function versionsFor(scope: Scope, trackIds: number[]) {
  if (!trackIds.length) return new Map<number, SongRow[]>();
  const rows = await songRows(scope, inArray(track.artistId, db.select({ id: track.artistId }).from(track).where(inArray(track.id, trackIds))));
  const wanted = new Set(trackIds);
  return new Map(songsOf(rows).flatMap((song) => song.filter((row) => wanted.has(row.id)).map((row) => [row.id, song] as const)));
}

/** Each artist with each album they are on: as its album artist, or credited on one of its tracks. */
const appearance = db
  .select({ artistId: trackArtist.artistId, albumId: track.albumId })
  .from(trackArtist)
  .innerJoin(track, eq(track.id, trackArtist.trackId))
  .union(db.select({ artistId: album.artistId, albumId: album.id }).from(album))
  .as("appearance");

/** A filter for `listAlbums`: every album an artist is on, not only the ones filed under them. */
export const albumsWith = (artistId: number) =>
  inArray(album.id, db.select({ albumId: appearance.albumId }).from(appearance).where(eq(appearance.artistId, artistId)));

/** A filter for `listTracks`: every track an artist is credited on, alone or with others. */
export const tracksWith = (artistId: number) =>
  inArray(track.id, db.select({ trackId: trackArtist.trackId }).from(trackArtist).where(eq(trackArtist.artistId, artistId)));

/** The tracks by an artist (alone or with others) this person has played, most played first. */
export async function listTopTracks(scope: Scope, artistId: number, limit: number) {
  const plays = sql`(select count(*) from ${playEvent} where ${playEvent.userId} = ${scope.user.id} and ${playEvent.trackId} = ${track.id})`;
  return listTracks(scope, { where: and(tracksWith(artistId), sql`${plays} > 0`), orderBy: [desc(plays), asc(track.id)], limit });
}

export type ArtistRow = Awaited<ReturnType<typeof listArtists>>[number];

/**
 * Everyone credited on something in scope, each with the number of albums
 * they are on. A joint credit counts for each of its artists.
 */
export async function listArtists(scope: Scope, options: Page & { where?: SQL; orderBy?: SQL[] } = {}) {
  return db
    .select({ id: artist.id, name: artist.name, albumCount: count(album.id), starredAt: annotation.starredAt })
    .from(artist)
    .innerJoin(appearance, eq(appearance.artistId, artist.id))
    .innerJoin(album, and(eq(album.id, appearance.albumId), inScope(album.libraryId, scope)))
    .leftJoin(annotation, annotationOf(scope, "artist", artist.id))
    .where(options.where)
    .groupBy(artist.id, annotation.starredAt)
    .orderBy(...(options.orderBy ?? [asc(sql`lower(${artist.name})`)]))
    .limit(options.limit ?? 10_000)
    .offset(options.offset ?? 0);
}

// --- Search ---

// Letters that are searched as their plain form, and "$" for the names that use it as an s.
const plainLetters = {
  a: "àáâãäåāăą",
  c: "çćč",
  d: "ďđ",
  e: "èéêëēėęě",
  g: "ğ",
  i: "ìíîïīįı",
  l: "ł",
  n: "ñńň",
  o: "òóôõöøōő",
  r: "ř",
  s: "śšş$",
  t: "ť",
  u: "ùúûüūůűų",
  y: "ýÿ",
  z: "žźż",
};
const foldFrom = Object.values(plainLetters).join("");
const foldTo = Object.entries(plainLetters)
  .map(([plain, accented]) => plain.repeat([...accented].length))
  .join("");
/** Punctuation that is ignored: translate() deletes characters that have nothing to map to. */
const ignored = `.,'’‘´\`"!?()[]{}:;/\\*_~&+#@<>|=^%-–—`;

/**
 * Text as search compares it: lowercase, accents and punctuation gone, single
 * spaces. So "rufus" finds RÜFÜS DU SOL, "amc" finds A.M.C and "asap" finds
 * A$AP Rocky. Both sides of every comparison go through it.
 */
const folded = (text: SQL | string) =>
  sql`btrim(regexp_replace(translate(lower(${text}), ${foldFrom + ignored}, ${foldTo}), '\\s+', ' ', 'g'))`;

/** Every word has to appear somewhere in `haystack`, which is already folded. */
const hasWords = (haystack: SQL, words: string[]) =>
  sql.join(
    words.map((word) => sql`strpos(${haystack}, ${folded(word)}) > 0`),
    sql` and `,
  );

/**
 * How well `field` answers the query, best first: it is the query (0), starts
 * with it (1), holds it as typed (2), holds every word (3), or the row matched
 * through another field (4).
 */
function relevance(field: SQL, words: string[]) {
  const name = folded(field);
  const phrase = folded(words.join(" "));
  return sql`case when ${name} = ${phrase} then 0 when starts_with(${name}, ${phrase}) then 1 when strpos(${name}, ${phrase}) > 0 then 2 when ${hasWords(name, words)} then 3 else 4 end`;
}

/**
 * Search across artists, albums and tracks. Every word has to match, but not
 * all in one field: tracks match on title, artist credit and album together,
 * so "daft around" finds Around the World, and a track is found by anyone
 * credited on it. Accents, case and punctuation are ignored. The closest
 * matches on the name or title come first (see `relevance`), then by name. An
 * empty query lists everything, which is how Subsonic apps sync a library.
 */
export async function search(
  scope: Scope,
  query: string,
  pages: { artists?: Page; albums?: Page; tracks?: Page } = {},
) {
  const { words, where } = searchFor(query);
  const closestFirst = (field: SQL, ...then: SQL[]) => (words.length ? [asc(relevance(field, words)), ...then] : then);

  const [artists, albums, tracks] = await Promise.all([
    listArtists(scope, {
      where: where.artists,
      orderBy: closestFirst(sql`${artist.name}`, asc(sql`lower(${artist.name})`)),
      limit: 20,
      ...pages.artists,
    }),
    listAlbums(scope, {
      where: where.albums,
      orderBy: closestFirst(sql`${album.name}`, asc(sql`lower(${album.name})`), asc(album.id)),
      limit: 20,
      ...pages.albums,
    }),
    listTracks(scope, {
      where: where.tracks,
      orderBy: closestFirst(sql`${track.title}`, asc(sql`lower(${track.title})`), asc(track.id)),
      limit: 20,
      ...pages.tracks,
    }),
  ]);
  return { artists, albums, tracks };
}

/** How many artists, albums and tracks `search` would find for a query, with no page cut off. */
export async function searchTotals(scope: Scope, query: string) {
  const { where } = searchFor(query);
  const [[artists], [albums], [tracks]] = await Promise.all([
    db
      .select({ n: countDistinct(artist.id) })
      .from(artist)
      .innerJoin(appearance, eq(appearance.artistId, artist.id))
      .innerJoin(album, and(eq(album.id, appearance.albumId), inScope(album.libraryId, scope)))
      .where(where.artists),
    db
      .select({ n: count() })
      .from(album)
      .where(and(inScope(album.libraryId, scope), where.albums)),
    db
      .select({ n: count() })
      .from(track)
      .innerJoin(album, eq(album.id, track.albumId))
      .where(and(inScope(track.libraryId, scope), where.tracks)),
  ]);
  return { artists: artists?.n ?? 0, albums: albums?.n ?? 0, tracks: tracks?.n ?? 0 };
}

/** A query's words, and what each kind has to hold to match them. No words matches everything. */
function searchFor(query: string) {
  const words = query.trim().split(/\s+/).filter(Boolean);
  const matching = (haystack: SQL) => (words.length ? hasWords(folded(haystack), words) : undefined);
  return {
    words,
    where: {
      artists: matching(sql`${artist.name}`),
      albums: matching(sql`${album.name} || ' ' || ${album.artistCredit}`),
      tracks: matching(sql`${track.title} || ' ' || ${track.artistCredit} || ' ' || ${album.name}`),
    },
  };
}

/** Each genre tag in scope with each album that uses it and how many of its tracks do, for `groupGenres` to fold into genres. */
export async function genreUses(scope: Scope) {
  return db
    .select({ genre: sql<string>`${track.genre}`, albumId: track.albumId, tracks: sql<number>`count(*)::int` })
    .from(track)
    .where(and(inScope(track.libraryId, scope), isNotNull(track.genre)))
    .groupBy(track.genre, track.albumId);
}

/** Every genre tag in scope as it is spelled, for finding the spellings of one genre. */
export async function genreTags(scope: Scope) {
  const rows = await db
    .selectDistinct({ genre: sql<string>`${track.genre}` })
    .from(track)
    .where(and(inScope(track.libraryId, scope), isNotNull(track.genre)));
  return rows.map((row) => row.genre);
}

/** A filter for `listTracks`: every track in one of `genres`, however its tag spells it (see `genreKey`). */
export async function tracksInGenre(scope: Scope, ...genres: string[]) {
  const keys = new Set(genres.map(genreKey));
  const spellings = (await genreTags(scope)).filter((tag) => keys.has(genreKey(tag)));
  return spellings.length ? inArray(track.genre, spellings) : sql`false`;
}

/** A filter for `listAlbums`: every album with a track that `where` matches. */
export const albumsHolding = (where: SQL) => inArray(album.id, db.select({ id: track.albumId }).from(track).where(where));

/** Every file type in scope, as lower-case suffixes ("flac"), in order. */
export async function libraryFormats(scope: Scope) {
  const rows = await db
    .selectDistinct({ suffix: sql<string>`lower(${track.suffix})` })
    .from(track)
    .where(inScope(track.libraryId, scope))
    .orderBy(sql`lower(${track.suffix})`);
  return rows.map((row) => row.suffix);
}

/** The libraries a scope reaches, by name. */
export async function scopedLibraries(scope: Scope) {
  return db
    .select({ id: library.id, name: library.name })
    .from(library)
    .where(inScope(library.id, scope))
    .orderBy(asc(library.name));
}

/**
 * The folders inside a library that hold music, from what is already
 * scanned, each with the tracks directly in it. Paths are relative to the
 * library, "" being the library's own folder. Empty for a library out of scope.
 */
export async function libraryFolders(scope: Scope, libraryId: number) {
  const dir = sql<string>`case when position('/' in ${track.relPath}) = 0 then '' else regexp_replace(${track.relPath}, '/[^/]*$', '') end`;
  const rows = await db
    .select({ path: dir, tracks: count() })
    .from(track)
    .where(and(eq(track.libraryId, libraryId), inScope(track.libraryId, scope)))
    .groupBy(dir);
  // Folders that only hold other folders have no tracks of their own, so they are added here.
  const folders = new Map(rows.map((row) => [row.path, row.tracks]));
  for (const row of rows) {
    for (let at = row.path; at.includes("/"); ) {
      at = at.slice(0, at.lastIndexOf("/"));
      if (!folders.has(at)) folders.set(at, 0);
    }
  }
  if (rows.length && !folders.has("")) folders.set("", 0);
  const sorter = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  return [...folders].map(([path, tracks]) => ({ path, tracks })).sort((a, b) => sorter.compare(a.path, b.path));
}

/** How many albums in scope carry each year, for `groupDecades`. */
export async function albumYears(scope: Scope) {
  return db
    .select({ year: album.year, albums: sql<number>`count(*)::int` })
    .from(album)
    .where(and(inScope(album.libraryId, scope), isNotNull(album.year)))
    .groupBy(album.year);
}

/** How many albums in scope match `where`, every album when it is left out. */
export async function countAlbums(scope: Scope, where?: SQL) {
  const [row] = await db
    .select({ total: count() })
    .from(album)
    .where(and(inScope(album.libraryId, scope), where));
  return row?.total ?? 0;
}

/** Everything the user has starred, newest first. */
export async function listStarred(scope: Scope) {
  const [artists, albums, tracks] = await Promise.all([
    listArtists(scope, { where: isNotNull(annotation.starredAt) }),
    listAlbums(scope, { where: isNotNull(annotation.starredAt), orderBy: [desc(annotation.starredAt)], limit: 1000 }),
    listTracks(scope, { where: isNotNull(annotation.starredAt), orderBy: [desc(annotation.starredAt)], limit: 5000 }),
  ]);
  return { artists, albums, tracks };
}

/** Stars or unstars, or sets a rating (0 clears it). Fields left out are untouched. */
export async function annotate(
  userId: string,
  itemType: AnnotationType,
  itemId: number,
  change: { starred?: boolean; rating?: number },
) {
  const set = {
    ...(change.starred === undefined ? {} : { starredAt: change.starred ? new Date() : null }),
    ...(change.rating === undefined ? {} : { rating: change.rating || null }),
  };
  await db
    .insert(annotation)
    .values({ userId, itemType, itemId, ...set })
    .onConflictDoUpdate({ target: [annotation.userId, annotation.itemType, annotation.itemId], set });
}

// --- Playlists ---

/**
 * Whether a scope may rename, fill or delete a playlist. Ones a folder rule
 * made follow the disk, so nobody may. A smart playlist can be edited, but
 * its tracks come from its rules, so they aren't changed by hand.
 */
export const canEditPlaylist = (scope: Scope, row: { ownerId: string; readOnly: boolean }) =>
  !row.readOnly && (row.ownerId === scope.user.id || scope.isAdmin);

/**
 * Whether a scope may choose a playlist's cover. A cover is how the playlist
 * looks, not what is in it, so its owner may change it even when the playlist
 * follows a folder on disk.
 */
export const canSetPlaylistCover = (scope: Scope, row: { ownerId: string }) => row.ownerId === scope.user.id || scope.isAdmin;

/** Whether a scope may choose who listens to a playlist or folder: its owner, even when it follows the disk, and admins. */
export const canShare = (scope: Scope, row: { ownerId: string }) => row.ownerId === scope.user.id || scope.isAdmin;

/** Joins the audience someone gave a folder or playlist a rule made, which is kept by the rule and the disk path. */
export const ruleItemAudienceOf = (kind: "folder" | "playlist", ruleId: AnyColumn, sourcePath: AnyColumn) =>
  and(eq(ruleItemAudience.ruleId, ruleId), eq(ruleItemAudience.kind, kind), eq(ruleItemAudience.sourcePath, sourcePath));

/** What reads run on: the database, or a transaction. */
export type Reader = Pick<Db, "select">;

/**
 * Runs reads that have to agree with each other in one snapshot: a
 * REPEATABLE READ transaction sees what was committed before its first read
 * and nothing after. Who can listen is worked out from several reads (the
 * folders, the rules, the rows asked about), and a write landing between two
 * of them could otherwise show a new playlist without the rule or folder
 * that restricts it.
 */
export const snapshot = <T>(read: (tx: Reader) => Promise<T>) =>
  db.transaction(read, { isolationLevel: "repeatable read", accessMode: "read only" });

/**
 * Everything needed to say who can listen to anything in the playlist tree:
 * every folder's own setting and every rule's default, in two queries. Every
 * way in (the website, the app, Subsonic) asks the resolver this returns.
 * Pass `tx` to read alongside other reads in a `snapshot`, or in a rebuild's
 * transaction to see its own changes; without one it takes a snapshot of its own.
 */
export async function loadAudiences(tx?: Reader): Promise<AudienceResolver> {
  if (!tx) return snapshot(loadAudiences);
  const [folders, rules] = await Promise.all([
    tx
      .select({
        id: playlistFolder.id,
        parentId: playlistFolder.parentId,
        ruleId: playlistFolder.ruleId,
        own: playlistFolder.audience,
        fromRule: ruleItemAudience.audience,
      })
      .from(playlistFolder)
      .leftJoin(ruleItemAudience, ruleItemAudienceOf("folder", playlistFolder.ruleId, playlistFolder.sourcePath)),
    tx.select({ id: folderRule.id, audience: folderRule.audience }).from(folderRule),
  ]);
  return audienceResolver({ folders: folders.map(({ own, fromRule, ...folder }) => ({ ...folder, audience: own ?? fromRule })), rules });
}

export type PlaylistRow = Awaited<ReturnType<typeof listPlaylists>>[number];

/**
 * Playlists a scope can see, with counts of the tracks it can actually play:
 * its own, all of them for admins, and ones whose audience includes it that
 * hold at least one track it can reach. A shared playlist of music you have
 * no access to stays hidden, so its name doesn't give away what a private
 * library holds. `audience` is who can listen, worked out up the folder tree;
 * `ownAudience` is the playlist's own setting, null when it follows its folder.
 * The rows and who can listen are read in one `snapshot`; pass `within` to
 * read in the caller's, with the audiences it has loaded there if it has.
 */
export async function listPlaylists(scope: Scope, where?: SQL, within?: { tx: Reader; audiences?: AudienceResolver }) {
  const totals = db
    .select({
      playlistId: playlistTrack.playlistId,
      trackCount: count().as("track_count"),
      duration: sql<number>`coalesce(sum(${track.duration}), 0)::int`.as("total_duration"),
    })
    .from(playlistTrack)
    .innerJoin(track, and(eq(track.id, playlistTrack.trackId), inScope(track.libraryId, scope)))
    .groupBy(playlistTrack.playlistId)
    .as("totals");

  const read = (tx: Reader) =>
    Promise.all([
      within?.audiences ?? loadAudiences(tx),
      tx
        .select({
          id: playlist.id,
          name: playlist.name,
          ownerId: playlist.ownerId,
          ownerName: sql<string>`coalesce(${user.username}, ${user.name})`,
          readOnly: playlist.readOnly,
          /** Set on a smart playlist: what its tracks are filled from. */
          rules: playlist.rules,
          comment: playlist.comment,
          folderId: playlist.folderId,
          coverSeed: playlist.coverSeed,
          coverAlbumId: playlist.coverAlbumId,
          coverUpload: playlist.coverUpload,
          /** Changes whenever the cover would, so a page can ask for the new picture. */
          coverKey: sql<string>`concat_ws('-', ${playlist.coverSeed}, ${playlist.coverAlbumId}, ${playlist.coverUpload}, md5(${playlist.name}))`,
          /** When this person pinned it to the top of their list, if they have. */
          pinnedAt: playlistPin.pinnedAt,
          ruleId: playlist.ruleId,
          sourcePath: playlist.sourcePath,
          fromFolder: sql<boolean>`${playlist.ruleId} is not null`,
          createdAt: playlist.createdAt,
          updatedAt: playlist.updatedAt,
          trackCount: sql<number>`coalesce(${totals.trackCount}, 0)::int`,
          duration: sql<number>`coalesce(${totals.duration}, 0)::int`,
          own: playlist.audience,
          fromRule: ruleItemAudience.audience,
        })
        .from(playlist)
        .innerJoin(user, eq(user.id, playlist.ownerId))
        .leftJoin(totals, eq(totals.playlistId, playlist.id))
        .leftJoin(playlistPin, and(eq(playlistPin.playlistId, playlist.id), eq(playlistPin.userId, scope.user.id)))
        .leftJoin(ruleItemAudience, ruleItemAudienceOf("playlist", playlist.ruleId, playlist.sourcePath))
        .where(where)
        .orderBy(asc(sql`lower(${playlist.name})`)),
    ]);
  const [resolver, rows] = await (within ? read(within.tx) : snapshot(read));

  const viewer = { id: scope.user.id, isAdmin: scope.isAdmin };
  return rows.flatMap(({ own, fromRule, ...row }) => {
    const ownAudience = own ?? fromRule;
    const audience = resolver.playlist({ folderId: row.folderId, ruleId: row.ruleId, audience: ownAudience });
    if (canShare(scope, row)) return [{ ...row, audience, ownAudience }];
    if (!row.trackCount || !canListen(audience, row.ownerId, viewer)) return [];
    return [
      {
        ...row,
        // A folder rule names a folder in the owner's library, which a listener may not reach.
        rules: row.rules && { ...row.rules, folder: undefined },
        audience: seenBy(audience, scope.user.id),
        ownAudience: ownAudience && seenBy(ownAudience, scope.user.id),
      },
    ];
  });
}

/**
 * One playlist and its tracks in order, or null when the scope can't see it.
 * Read in one snapshot, so the tracks are the ones of the playlist as it was
 * when the scope was let see it.
 */
export async function getPlaylist(scope: Scope, id: number) {
  const found = await snapshot(async (tx) => {
    const [row] = await listPlaylists(scope, eq(playlist.id, id), { tx });
    if (!row) return null;
    const tracks = await tx
      .select({ ...trackColumns, position: playlistTrack.position })
    .from(playlistTrack)
    .innerJoin(track, eq(track.id, playlistTrack.trackId))
    .innerJoin(album, eq(album.id, track.albumId))
    .leftJoin(annotation, annotationOf(scope, "track", track.id))
      .where(and(eq(playlistTrack.playlistId, id), inScope(track.libraryId, scope)))
      .orderBy(asc(playlistTrack.position));
    return { ...row, canEdit: canEditPlaylist(scope, row), tracks };
  });
  return found && { ...found, tracks: await withAlbumGain(found.tracks) };
}

/** The ids from `trackIds` that exist and are in scope, in the order given. */
export async function visibleTrackIds(scope: Scope, trackIds: number[]) {
  if (!trackIds.length) return [];
  const rows = await db
    .select({ id: track.id })
    .from(track)
    .where(and(inArray(track.id, trackIds), inScope(track.libraryId, scope)));
  const visible = new Set(rows.map((row) => row.id));
  return trackIds.filter((id) => visible.has(id));
}

/** Tempos within this share of each other mix, counting half and double time. */
const tempoReach = 0.06;

/**
 * The tracks that mix with one: in a key next to its key on the Camelot wheel
 * (`compatibleKeys`) and at a tempo within `tempoReach` of its tempo, half or
 * double time included. The closest tempos first, the same key before its
 * neighbours. Undefined when the track isn't in scope; empty when it lacks a
 * key or a tempo, since a mix needs both.
 */
export async function listMixes(scope: Scope, trackId: number, limit = 200) {
  const [seed] = await listTracks(scope, { where: eq(track.id, trackId), limit: 1 });
  if (!seed) return undefined;
  const { bpm, key } = seed;
  if (!bpm || !key) return { track: seed, tracks: [] };
  // How far a tempo is from the seed's, in BPM, at whichever of its own, double or half is nearest.
  const tempoGap = sql`least(abs(${trackBpm} - ${bpm}), abs(${trackBpm} * 2 - ${bpm}), abs(${trackBpm} / 2 - ${bpm}))`;
  const tracks = await listTracks(scope, {
    // A hair over the reach, so a tempo right on its edge isn't lost to `real` rounding.
    where: and(ne(track.id, seed.id), inArray(trackKey, compatibleKeys(key)), lte(tempoGap, bpm * tempoReach + 0.005)),
    orderBy: [asc(tempoGap), desc(sql`${trackKey} = ${key}`), asc(track.id)],
    limit,
  });
  return { track: seed, tracks };
}

/**
 * Tracks to carry on with after a track, album or artist, for a client's
 * radio. After a track, what mixes with it comes first (`listMixes`). The
 * rest, and everything after an album or artist, is a random pick of what
 * shares a genre or an artist with it. Empty when it isn't in scope.
 */
export async function listSimilar(scope: Scope, from: { type: AnnotationType; id: number }, limit: number) {
  const where = { track: eq(track.id, from.id), album: eq(track.albumId, from.id), artist: tracksWith(from.id) }[from.type];
  const seeds = await listTracks(scope, { where });
  if (!seeds.length) return [];

  const mixes = from.type === "track" ? ((await listMixes(scope, from.id, limit))?.tracks ?? []) : [];
  const genres = [...new Set(seeds.flatMap((row) => row.genre ?? []))];
  const artistIds = from.type === "artist" ? [from.id] : [...new Set(seeds.flatMap((row) => row.artists.map((credited) => credited.id)))];
  const found = [...mixes.map((row) => row.id), ...(from.type === "track" ? [from.id] : [])];
  const related = await listTracks(scope, {
    where: and(
      or(await tracksInGenre(scope, ...genres), inArray(track.id, db.select({ id: trackArtist.trackId }).from(trackArtist).where(inArray(trackArtist.artistId, artistIds)))),
      found.length ? notInArray(track.id, found) : undefined,
    ),
    orderBy: [sql`random()`],
    limit: limit - mixes.length,
  });
  return [...mixes, ...related];
}

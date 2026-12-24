import "server-only";
import { and, asc, between, desc, eq, inArray, isNotNull, sql, type SQL } from "drizzle-orm";

import { groupGenres } from "~/lib/browse";
import { inScope, type Scope } from "~/server/access";
import { db } from "~/server/db";
import { album, annotation, artist, library, playlist, track } from "~/server/db/app-schema";
import { artistKey } from "~/server/library/artists";
import { coverFile } from "~/server/library/cover";
import { readLyrics } from "~/server/library/lyrics";
import { loadQueue, readPlayQueue, savePlayQueue } from "~/server/library/play-queue";
import {
  albumPlays,
  albumsHolding,
  albumsWith,
  annotate,
  findTrackFile,
  canEditPlaylist,
  genreUses,
  getPlaylist,
  listAlbums,
  listAlbumsByPlays,
  listArtists,
  listMostPlayed,
  listPlaylists,
  listSimilar,
  listSounds,
  listStarred,
  listTopTracks,
  listTracks,
  playedSince,
  search,
  trackDetails,
  tracksInGenre,
  type AlbumRow,
  type TrackFile,
  type PlaylistRow,
  type Plays,
  type TrackRow,
} from "~/server/library/queries";
import { scanProgress } from "~/server/library/scanner";
import { mostAlike, sonicPath, type SonicMatch, type Sound } from "~/server/library/sonic";
import { recordPlay } from "~/server/logs";
import { clientInfo, conversionFromParams, decideForClient } from "~/server/media/client-decision";
import { fileResponse } from "~/server/media/stream";
import { decideStream } from "~/server/media/transcode";
import { convertedResponse } from "~/server/media/transcode-cache";
import { nowOf, playingDecks } from "~/server/decks";
import { heardEnough, notePlaying, noteQueue, noteStopped, noteStream, nowPlaying, playStates } from "~/server/now-playing";
import { AudienceError, setAudience } from "~/server/playlists/audience";
import { namedByFolder, withoutFolderName } from "~/server/playlists/folders";
import { assertTracksEditable, createPlaylist, deletePlaylist, PlaylistError, updatePlaylist } from "~/server/playlists/mutations";
import { refreshBeforeReading } from "~/server/playlists/smart";
import { openLibrarySource } from "~/server/storage";
import { jukeboxActions, runJukebox } from "./jukebox";
import { SubsonicError, type Payload } from "./respond";
import {
  idOf,
  ignoredArticles,
  mostPlayed,
  parseId,
  toAlbum,
  toAlbumFolder,
  toArtist,
  toIndexes,
  toMostPlayedPlaylist,
  toPlaylist,
  toSong,
  toStructuredLyrics,
  toUser,
} from "./shapes";

/** Request parameters with Subsonic's conventions: repeated keys are lists, missing required ones are error 10. */
export class Params {
  constructor(private values: URLSearchParams) {}
  get = (name: string) => this.values.get(name) ?? undefined;
  all = (name: string) => this.values.getAll(name);
  required(name: string) {
    const value = this.values.get(name);
    if (value === null || value === "") throw new SubsonicError(10, `Required parameter is missing: ${name}`);
    return value;
  }
  /** A whole number. Undefined when it is missing, blank or no number. */
  int(name: string) {
    const value = Number(this.values.get(name) || NaN);
    return Number.isFinite(value) ? Math.trunc(value) : undefined;
  }
  /** A count or offset: never negative, never above `max`. */
  page(name: string, fallback: number, max = 500) {
    return Math.min(Math.max(this.int(name) ?? fallback, 0), max);
  }
  bool = (name: string) => this.values.get(name) === "true";
}

export type Context = {
  scope: Scope;
  params: Params;
  request: Request;
  /** The client's own name (`c`). */
  client: string | null;
  ip: string | null;
  /** Set by media handlers so the access log can name the track. */
  log: { trackId?: number };
};

type Handler = (ctx: Context) => Promise<Payload | Response>;

/** Who is playing, for the shared list of what everyone's apps are on (`now-playing.ts`). */
const playerOf = ({ scope, client }: Context) => ({ userId: scope.user.id, username: scope.user.username, client });

/** Saves an app's queue as the person's, and keeps it as the app's own for picking up from it. */
async function keepQueue(ctx: Context, queue: Parameters<typeof noteQueue>[1]) {
  noteQueue(playerOf(ctx), queue);
  await savePlayQueue(ctx.scope, queue, ctx.client);
  return {};
}

/** Rows as Subsonic songs, with this person's plays and what analysis heard of each. */
async function songs(scope: Scope, rows: TrackRow[]) {
  const details = await trackDetails(scope, rows.map((row) => row.id));
  return rows.map((row) => toSong(scope, row, details.get(row.id)));
}

/** Album rows with this person's plays, as `shape` (`toAlbum` or `toAlbumFolder`) shows them. */
async function albumsAs<T>(shape: (row: AlbumRow, plays?: Plays) => T, scope: Scope, rows: AlbumRow[]) {
  const plays = await albumPlays(scope, rows.map((row) => row.id));
  return rows.map((row) => shape(row, plays.get(row.id)));
}

const playlistFor = (scope: Scope) => (row: PlaylistRow) => toPlaylist(row, canEditPlaylist(scope, row));

/** Maps playlist write failures onto Subsonic's errors. */
async function playlistWrite<T>(work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof PlaylistError || error instanceof AudienceError) throw new SubsonicError(error.reason === "not_found" ? 70 : 50, error.message);
    throw error;
  }
}

/**
 * What Subsonic's `public` flag asks of a playlist, worked out before anything
 * is written: nothing, or a change to Everyone (widening) or Only me
 * (narrowing). A playlist the caller can't edit is refused here, so a
 * rejected update changes nothing at all.
 */
async function publicChange(ctx: Context, playlistId: number) {
  const flag = ctx.params.get("public");
  const [row] = await listPlaylists(ctx.scope, eq(playlist.id, playlistId));
  if (!row) throw new PlaylistError("not_found");
  if (!canEditPlaylist(ctx.scope, row)) throw new PlaylistError("read_only");
  if (flag === undefined) return null;
  const isPublic = flag === "true";
  if ((row.audience.kind === "everyone") === isPublic) return null;
  return {
    widens: isPublic,
    apply: () => setAudience(ctx.scope, { type: "playlist", id: playlistId }, { kind: isPublic ? "everyone" : "owner" }, { headers: ctx.request.headers, ip: ctx.ip }),
  };
}

/**
 * Changes a playlist's content and, when the flag asks, who can listen, in
 * the order that never shares more than intended: narrowing before the
 * content changes, widening after. Either way, a step that fails leaves the
 * playlist no more shared than it was. `editsTracks` says the write changes
 * its tracks, which a smart playlist refuses before anything is changed.
 */
async function writeWithPublic(ctx: Context, playlistId: number, write: () => Promise<unknown>, { editsTracks = false } = {}) {
  await oneAtATime(playlistId, async () => {
    // A smart playlist refuses track changes, and refuses them before the flag can change who listens.
    if (editsTracks) await assertTracksEditable(ctx.scope, playlistId);
    const change = await publicChange(ctx, playlistId);
    if (change && !change.widens) await change.apply();
    await write();
    if (change?.widens) await change.apply();
  });
}

/** The Subsonic writes under way, by playlist. */
const writing = new Map<number, Promise<unknown>>();

/**
 * Runs Subsonic writes to one playlist one after another, so two clients
 * saving it at once can't interleave a decision about who can listen with
 * the other's tracks. Crate runs as one server, so a queue in it is enough.
 */
async function oneAtATime<T>(playlistId: number, work: () => Promise<T>) {
  const before = writing.get(playlistId) ?? Promise.resolve();
  const turn = before.catch(() => {}).then(work);
  writing.set(playlistId, turn);
  try {
    return await turn;
  } finally {
    if (writing.get(playlistId) === turn) writing.delete(playlistId);
  }
}

async function playlistPayload(ctx: Context, id: number) {
  const found = await getPlaylist(ctx.scope, id);
  if (!found) throw new SubsonicError(70, "Playlist not found.");
  const [named] = await namedByFolder([found]);
  return { playlist: { ...playlistFor(ctx.scope)(named!), entry: await songs(ctx.scope, found.tracks) } };
}

async function mostPlayedPayload({ scope }: Context) {
  const tracks = await listMostPlayed(scope, mostPlayed.range);
  return { playlist: { ...toMostPlayedPlaylist(scope, tracks), entry: await songs(scope, tracks) } };
}

/** The playlist a write names. Most played follows the caller's plays, so nothing can be written to it. */
function writablePlaylistId(value: string) {
  if (value === mostPlayed.id) throw new SubsonicError(50, "Most played is made from your plays and can't be changed.");
  return idOf(value, "playlist");
}

/** The caller's scope, narrowed to one of its libraries when the client sends `musicFolderId`. */
function folderScope({ scope, params }: Context): Scope {
  const id = params.int("musicFolderId");
  return id === undefined ? scope : { ...scope, libraryIds: scope.libraryIds.filter((libraryId) => libraryId === id) };
}

async function albumList(ctx: Context) {
  const { params } = ctx;
  const scope = folderScope(ctx);
  const type = params.required("type");
  const page = { limit: params.page("size", 10), offset: params.page("offset", 0, 1_000_000) };
  if (type === "recent" || type === "frequent") return listAlbumsByPlays(scope, type, page);

  const byName = asc(sql`lower(${album.name})`);
  let where: SQL | undefined;
  let orderBy: SQL[];
  switch (type) {
    case "random":
      orderBy = [sql`random()`];
      break;
    case "newest":
      orderBy = [desc(album.createdAt), desc(album.id)];
      break;
    case "alphabeticalByName":
      orderBy = [byName];
      break;
    case "alphabeticalByArtist":
      orderBy = [asc(sql`lower(${album.artistCredit})`), byName];
      break;
    case "starred":
      where = isNotNull(annotation.starredAt);
      orderBy = [desc(annotation.starredAt)];
      break;
    case "highest":
      where = isNotNull(annotation.rating);
      orderBy = [desc(annotation.rating), byName];
      break;
    case "byGenre":
      where = albumsHolding(await tracksInGenre(scope, params.required("genre")));
      orderBy = [byName];
      break;
    case "byYear": {
      const from = Number(params.required("fromYear"));
      const to = Number(params.required("toYear"));
      where = between(album.year, Math.min(from, to), Math.max(from, to));
      orderBy = [from <= to ? asc(album.year) : desc(album.year), byName];
      break;
    }
    default:
      throw new SubsonicError(0, `Unknown list type: ${type}`);
  }
  // Clients page through a whole library, so albums that tie need an order too, or a page can repeat one and miss another.
  return listAlbums(scope, { where, orderBy: [...orderBy, asc(album.id)], ...page });
}

async function searchPayload(ctx: Context) {
  const { params } = ctx;
  // Clients send "" (with the quotes) to mean "everything", to sync a whole library.
  const query = params.get("query")?.replace(/^"+|"+$/g, "") ?? "";
  const page = (name: string) => ({
    limit: params.page(`${name}Count`, 20, 5000),
    offset: params.page(`${name}Offset`, 0, 10_000_000),
  });
  return search(folderScope(ctx), query, { artists: page("artist"), albums: page("album"), tracks: page("song") });
}

/** star, unstar: ids can come as `id` (any type), `albumId` or `artistId`, each repeated. */
async function setStars(ctx: Context, starred: boolean) {
  const { params, scope } = ctx;
  const targets = [
    ...params.all("id").map(parseId),
    ...params.all("albumId").map((value) => ({ type: "album" as const, id: idOf(value, "album") })),
    ...params.all("artistId").map((value) => ({ type: "artist" as const, id: idOf(value, "artist") })),
  ];
  for (const target of targets) {
    if (target.type === "playlist") continue;
    await annotate(scope.user.id, target.type, target.id, { starred });
  }
  return {};
}

async function sendTrack(ctx: Context, mode: "stream" | "download") {
  const { params, scope, request } = ctx;
  const id = idOf(params.required("id"), "track");
  const file = await findTrackFile(scope, id);
  if (!file) throw new SubsonicError(70, "Song not found.");
  ctx.log.trackId = id;

  const source = sourceOf(file);

  if (mode === "download") {
    if (!scope.downloadLibraryIds.has(file.libraryId)) throw new SubsonicError(50, "Downloads are turned off for this library.");
    return source.fileResponse(request, file, { downloadName: `${file.artistName} - ${file.title}.${file.suffix}` });
  }

  noteStream(playerOf(ctx), id);
  const decision = decideStream(file, { format: params.get("format"), maxBitRate: params.int("maxBitRate") }, scope.maxBitRate);
  if (!decision.transcode) return source.fileResponse(request, file);
  return convertedResponse(request, file, source, decision, {
    offsetSeconds: params.int("timeOffset"),
    waitMs: params.bool("estimateContentLength") ? NEEDS_LENGTH_MS : LIKES_LENGTH_MS,
  });
}

/**
 * How long a stream waits for its whole conversion, so it has a length and can
 * seek and resume, before it is sent as it is made: longer for a client that
 * asks for the length than for one that may be waiting to play. Most tracks
 * take a second or two.
 */
const NEEDS_LENGTH_MS = 10_000;
const LIKES_LENGTH_MS = 4_000;

const sourceOf = (file: TrackFile) =>
  openLibrarySource({ id: file.libraryId, path: file.libraryPath, sourceType: file.sourceType, sourceConfig: file.sourceConfig });

/** The track that calls with a `mediaId` and a `mediaType` name. There are no podcasts here to be the other type. */
function mediaTrackId(params: Params) {
  const id = params.required("mediaId");
  if (params.required("mediaType") !== "song") throw new SubsonicError(70, "Only songs can be played here.");
  return idOf(id, "track");
}

/** The file `mediaId` names, for the `transcoding` calls. */
async function mediaFile(ctx: Context) {
  const id = mediaTrackId(ctx.params);
  const file = await findTrackFile(ctx.scope, id);
  if (!file) throw new SubsonicError(70, "Song not found.");
  ctx.log.trackId = id;
  return file;
}

/** Tracks and how alike each is, as the `sonicSimilarity` calls list them. */
async function sonicMatches(scope: Scope, matches: SonicMatch[]) {
  const rows = matches.length ? await listTracks(scope, { where: inArray(track.id, matches.map((match) => match.id)) }) : [];
  const entries = new Map((await songs(scope, rows)).map((song, i) => [rows[i]!.id, song]));
  return { sonicMatch: matches.flatMap(({ id, similarity }) => (entries.has(id) ? { entry: entries.get(id), similarity } : [])) };
}

/** The sound of the track that parameter `name` holds. */
function soundIn(sounds: Sound[], params: Params, name: string) {
  const id = idOf(params.required(name), "track");
  const found = sounds.find((sound) => sound.id === id);
  if (!found) throw new SubsonicError(70, "Song not found.");
  return found;
}

/** A track's lyrics, or null when it has none, they can't be read, or it is out of scope. */
async function lyricsOf(scope: Scope, trackId: number) {
  const file = await findTrackFile(scope, trackId);
  if (!file) return null;
  return readLyrics(sourceOf(file), file).catch((error: unknown) => {
    console.warn(`[lyrics] could not read ${file.path}:`, error);
    return null;
  });
}

/** Songs to carry on with after the track, album or artist that `id` names. */
async function similarSongs({ scope, params }: Context) {
  const from = parseId(params.required("id"));
  if (from.type === "playlist") throw new SubsonicError(70);
  return songs(scope, await listSimilar(scope, { type: from.type, id: from.id }, params.page("count", 50)));
}

const empty = (key: string) => async () => ({ [key]: {} });

/**
 * Every Subsonic method the server answers, by name. Handlers return the
 * payload that goes inside `subsonic-response`, or a whole Response for media.
 */
export const handlers: Record<string, Handler> = {
  ping: async () => ({}),
  getLicense: async () => ({ license: { valid: true } }),
  tokenInfo: async ({ scope }) => ({ tokenInfo: { username: scope.user.username } }),

  getUser: async ({ scope, params }) => {
    // People can look themselves up; nobody can list others over this API.
    const username = params.get("username");
    if (username && username.toLowerCase() !== scope.user.username) throw new SubsonicError(50);
    return { user: toUser(scope) };
  },

  getMusicFolders: async ({ scope }) => {
    const rows = scope.libraryIds.length
      ? await db.select({ id: library.id, name: library.name }).from(library).where(inArray(library.id, scope.libraryIds)).orderBy(library.name)
      : [];
    return { musicFolders: { musicFolder: rows } };
  },

  getArtists: async (ctx) => {
    const artists = await listArtists(folderScope(ctx));
    return { artists: { ignoredArticles, index: toIndexes(artists.map(toArtist)) } };
  },
  // Always as changed just now: what someone may see also changes with their access, which nothing dates.
  getIndexes: async (ctx) => {
    const artists = await listArtists(folderScope(ctx));
    return { indexes: { ignoredArticles, lastModified: Date.now(), index: toIndexes(artists.map(toArtist)) } };
  },

  getArtist: async ({ scope, params }) => {
    const id = idOf(params.required("id"), "artist");
    const [found] = await listArtists(scope, { where: eq(artist.id, id) });
    if (!found) throw new SubsonicError(70, "Artist not found.");
    // Every album the artist is on, so someone only ever credited beside others still has albums.
    const albums = await listAlbums(scope, { where: albumsWith(id), orderBy: [asc(album.year), asc(album.name)], limit: 2000 });
    return { artist: { ...toArtist(found), album: await albumsAs(toAlbum, scope, albums) } };
  },

  getAlbum: async ({ scope, params }) => {
    const id = idOf(params.required("id"), "album");
    const [found] = await listAlbums(scope, { where: eq(album.id, id) });
    if (!found) throw new SubsonicError(70, "Album not found.");
    const [[shown], tracks] = await Promise.all([albumsAs(toAlbum, scope, [found]), listTracks(scope, { where: eq(track.albumId, id), limit: 5000 })]);
    return { album: { ...shown, song: await songs(scope, tracks) } };
  },

  getSong: async ({ scope, params }) => {
    const [found] = await listTracks(scope, { where: eq(track.id, idOf(params.required("id"), "track")) });
    if (!found) throw new SubsonicError(70, "Song not found.");
    return { song: (await songs(scope, [found]))[0] };
  },

  // Folder browsing is laid out from tags: artists hold albums, albums hold songs.
  getMusicDirectory: async ({ scope, params }) => {
    const target = parseId(params.required("id"));
    if (target.type === "artist") {
      const [found] = await listArtists(scope, { where: eq(artist.id, target.id) });
      if (!found) throw new SubsonicError(70, "Folder not found.");
      const albums = await listAlbums(scope, { where: albumsWith(target.id), orderBy: [asc(album.year), asc(album.name)], limit: 2000 });
      return { directory: { id: `ar-${found.id}`, name: found.name, child: await albumsAs(toAlbumFolder, scope, albums) } };
    }
    if (target.type === "album") {
      const [found] = await listAlbums(scope, { where: eq(album.id, target.id) });
      if (!found) throw new SubsonicError(70, "Folder not found.");
      const tracks = await listTracks(scope, { where: eq(track.albumId, target.id), limit: 5000 });
      return { directory: { id: `al-${found.id}`, parent: `ar-${found.artistId}`, name: found.name, child: await songs(scope, tracks) } };
    }
    throw new SubsonicError(70, "Folder not found.");
  },

  // Spellings of one genre are one genre here and in the lists by genre, as on the website.
  getGenres: async ({ scope }) => ({
    genres: { genre: groupGenres(await genreUses(scope)).map((row) => ({ value: row.name, songCount: row.trackCount, albumCount: row.albumCount })) },
  }),

  getAlbumList: async (ctx) => ({ albumList: { album: await albumsAs(toAlbumFolder, ctx.scope, await albumList(ctx)) } }),
  getAlbumList2: async (ctx) => ({ albumList2: { album: await albumsAs(toAlbum, ctx.scope, await albumList(ctx)) } }),

  getRandomSongs: async (ctx) => {
    const { params } = ctx;
    const scope = folderScope(ctx);
    const genre = params.get("genre");
    const from = params.int("fromYear");
    const to = params.int("toYear");
    const tracks = await listTracks(scope, {
      where: and(
        genre ? await tracksInGenre(scope, genre) : undefined,
        from === undefined ? undefined : sql`${track.year} >= ${from}`,
        to === undefined ? undefined : sql`${track.year} <= ${to}`,
      ),
      orderBy: [sql`random()`],
      limit: params.page("size", 10),
    });
    return { randomSongs: { song: await songs(scope, tracks) } };
  },

  getSongsByGenre: async (ctx) => {
    const scope = folderScope(ctx);
    const tracks = await listTracks(scope, {
      where: await tracksInGenre(scope, ctx.params.required("genre")),
      orderBy: [asc(sql`lower(${track.title})`), asc(track.id)],
      limit: ctx.params.page("count", 10),
      offset: ctx.params.page("offset", 0, 10_000_000),
    });
    return { songsByGenre: { song: await songs(scope, tracks) } };
  },

  getStarred: async (ctx) => {
    const scope = folderScope(ctx);
    const { artists, albums, tracks } = await listStarred(scope);
    return { starred: { artist: artists.map(toArtist), album: await albumsAs(toAlbumFolder, scope, albums), song: await songs(scope, tracks) } };
  },
  getStarred2: async (ctx) => {
    const scope = folderScope(ctx);
    const { artists, albums, tracks } = await listStarred(scope);
    return { starred2: { artist: artists.map(toArtist), album: await albumsAs(toAlbum, scope, albums), song: await songs(scope, tracks) } };
  },

  search2: async (ctx) => {
    const { artists, albums, tracks } = await searchPayload(ctx);
    return { searchResult2: { artist: artists.map(toArtist), album: await albumsAs(toAlbumFolder, ctx.scope, albums), song: await songs(ctx.scope, tracks) } };
  },
  search3: async (ctx) => {
    const { artists, albums, tracks } = await searchPayload(ctx);
    return { searchResult3: { artist: artists.map(toArtist), album: await albumsAs(toAlbum, ctx.scope, albums), song: await songs(ctx.scope, tracks) } };
  },

  getNowPlaying: async ({ scope }) => {
    // What people's apps say they are on, and what Crate's own players are playing.
    const own = playingDecks().flatMap((deck) => {
      const { trackIds, index, positionMs, durationMs } = nowOf(deck);
      const trackId = trackIds[index];
      return trackId === undefined ? [] : { trackId, username: deck.username, client: deck.name, at: Date.now() - positionMs, timeline: { state: "playing" as const, positionMs, rate: 1, durationMs } };
    });
    const playing = [...nowPlaying(), ...own];
    // Listed through the caller's scope, so nobody sees a track they can't reach.
    const rows = new Map(
      (playing.length ? await listTracks(scope, { where: inArray(track.id, playing.map((entry) => entry.trackId)) }) : []).map((row) => [row.id, row]),
    );
    return {
      nowPlaying: {
        entry: playing.flatMap(({ trackId, username, client, at, timeline }, playerId) => {
          const row = rows.get(trackId);
          if (!row) return [];
          return {
            ...toSong(scope, row),
            username,
            playerId,
            playerName: client,
            minutesAgo: Math.floor((Date.now() - at) / 60_000),
            state: timeline?.state,
            positionMs: timeline?.positionMs,
            playbackRate: timeline?.rate,
          };
        }),
      },
    };
  },

  // Subsonic has no playlist folders, so a playlist's folders ride along in its name. Most played comes first.
  getPlaylists: async ({ scope }) => {
    const [playlists, top] = await Promise.all([listPlaylists(scope).then(namedByFolder), listMostPlayed(scope, mostPlayed.range)]);
    return { playlists: { playlist: [toMostPlayedPlaylist(scope, top), ...playlists.map(playlistFor(scope))] } };
  },
  // A smart playlist the caller can see is filled from its rules first, so rules about plays are up to date.
  getPlaylist: async (ctx) => {
    const id = ctx.params.required("id");
    if (id === mostPlayed.id) return mostPlayedPayload(ctx);
    const playlistId = idOf(id, "playlist");
    await refreshBeforeReading(ctx.scope, playlistId);
    return playlistPayload(ctx, playlistId);
  },

  createPlaylist: async (ctx) => {
    const { params, scope } = ctx;
    const trackIds = params.all("songId").map((value) => idOf(value, "track"));
    const existing = params.get("playlistId");
    // With a playlistId this replaces that playlist's songs; otherwise it makes a new one.
    const id = await playlistWrite(async () => {
      if (!existing) {
        // A new playlist starts at the top level, where only its owner listens; the flag can only widen it.
        const created = await createPlaylist(scope, { name: params.required("name"), trackIds });
        await writeWithPublic(ctx, created, async () => {});
        return created;
      }
      const playlistId = writablePlaylistId(existing);
      await writeWithPublic(ctx, playlistId, () => updatePlaylist(scope, playlistId, { name: params.get("name"), trackIds }), { editsTracks: true });
      return playlistId;
    });
    return playlistPayload(ctx, id);
  },

  updatePlaylist: async (ctx) => {
    const { scope, params } = ctx;
    const playlistId = writablePlaylistId(params.required("playlistId"));
    const name = params.get("name");
    // Everything asked for is read and checked before anything is written.
    const addTrackIds = params.all("songIdToAdd").map((value) => idOf(value, "track"));
    const removeIndexes = params.all("songIndexToRemove").map(Number).filter(Number.isInteger);
    await playlistWrite(async () => {
      // A client that renames usually sends back the name it was given, folders included.
      const newName = name === undefined ? undefined : await withoutFolderName(playlistId, name);
      await writeWithPublic(ctx, playlistId, () => updatePlaylist(scope, playlistId, { name: newName, comment: params.get("comment"), addTrackIds, removeIndexes }), {
        editsTracks: addTrackIds.length > 0 || removeIndexes.length > 0,
      });
    });
    return {};
  },

  deletePlaylist: async ({ scope, params }) => {
    await playlistWrite(() => deletePlaylist(scope, writablePlaylistId(params.required("id"))));
    return {};
  },

  stream: (ctx) => sendTrack(ctx, "stream"),
  download: (ctx) => sendTrack(ctx, "download"),

  // OpenSubsonic's `transcoding`: the client posts what it can play and is told what to ask for.
  getTranscodeDecision: async (ctx) => {
    const file = await mediaFile(ctx);
    const client = clientInfo.safeParse(await ctx.request.json().catch(() => null));
    if (!client.success) throw new SubsonicError(10, "POST what the app can play, as a ClientInfo in JSON.");
    return { transcodeDecision: decideForClient(file, client.data, ctx.scope.maxBitRate) };
  },
  getTranscodeStream: async (ctx) => {
    const file = await mediaFile(ctx);
    const conversion = conversionFromParams(ctx.params.required("transcodeParams"), file, ctx.scope.maxBitRate);
    if (!conversion) throw new SubsonicError(10, "transcodeParams must be as getTranscodeDecision gave them.");
    noteStream(playerOf(ctx), file.id);
    return convertedResponse(ctx.request, file, sourceOf(file), conversion, { offsetSeconds: ctx.params.int("offset"), waitMs: LIKES_LENGTH_MS });
  },

  getCoverArt: async ({ scope, params, request }) => {
    const size = params.int("size") ?? null;
    const file = await coverFile(parseId(params.required("id")), size, scope);
    if (!file) throw new SubsonicError(70, "No cover art.", 404);
    return fileResponse(request, file, "image/jpeg", { cacheControl: "private, max-age=86400" });
  },

  star: (ctx) => setStars(ctx, true),
  unstar: (ctx) => setStars(ctx, false),

  setRating: async ({ scope, params }) => {
    const target = parseId(params.required("id"));
    const rating = Number(params.required("rating"));
    if (!Number.isInteger(rating) || rating < 0 || rating > 5) throw new SubsonicError(0, "Rating must be 0 to 5.");
    if (target.type !== "playlist") await annotate(scope.user.id, target.type, target.id, { rating });
    return {};
  },

  scrobble: async (ctx) => {
    const { scope, params } = ctx;
    const ids = params.all("id").map((value) => idOf(value, "track"));
    const times = params.all("time").map(Number);
    // submission=false is "now playing", not a finished play.
    if (params.get("submission") === "false") {
      if (ids[0] !== undefined) notePlaying(playerOf(ctx), ids[0]);
      return {};
    }
    const songs = new Map((await listTracks(scope, { where: inArray(track.id, ids.length ? ids : [0]) })).map((row) => [row.id, row]));
    for (const [index, id] of ids.entries()) {
      const song = songs.get(id);
      if (!song) continue;
      const time = times[index];
      await recordPlay({
        at: time && Number.isFinite(time) ? new Date(time) : new Date(),
        userId: scope.user.id,
        username: scope.user.username,
        trackId: id,
        title: song.title,
        artistName: song.artistName,
        client: ctx.client,
        ip: ctx.ip,
      });
    }
    return {};
  },

  /**
   * OpenSubsonic's `playbackReport`: where a client is in a track, each time
   * that changes. A client that uses it leaves counting plays to the server,
   * which counts one when the track stops past half way (`heardEnough`). A
   * client that still sends `scrobble` says so with `ignoreScrobble`.
   */
  reportPlayback: async (ctx) => {
    const { scope, params, client } = ctx;
    const trackId = mediaTrackId(params);
    const state = playStates.find((known) => known === params.required("state"));
    const positionMs = Math.max(0, Number(params.required("positionMs")));
    if (!state || !Number.isFinite(positionMs)) throw new SubsonicError(0, "state must be starting, playing, paused or stopped, and positionMs a number.");
    const asked = Number(params.get("playbackRate"));
    const rate = asked > 0 && asked < 100 ? asked : 1;
    const [song] = await listTracks(scope, { where: eq(track.id, trackId) });
    if (!song) throw new SubsonicError(70, "Song not found.");
    ctx.log.trackId = trackId;

    const durationMs = song.duration * 1000;
    if (state !== "stopped") {
      notePlaying(playerOf(ctx), trackId, { state, positionMs: Math.round(positionMs), rate, durationMs });
      return {};
    }
    noteStopped(playerOf(ctx), trackId);
    if (params.bool("ignoreScrobble") || !heardEnough(positionMs, durationMs)) return {};
    // A stop sent again by a client that didn't hear back is the same play. Just short of the whole
    // listen back, so a track on repeat counts each time.
    if (await playedSince(scope, trackId, client, new Date(Date.now() - (positionMs / rate) * 0.9))) return {};
    await recordPlay({ userId: scope.user.id, username: scope.user.username, trackId, title: song.title, artistName: song.artistName, client, ip: ctx.ip });
    return {};
  },

  getPlayQueue: async ({ scope }) => {
    const queue = await readPlayQueue(scope);
    if (!queue) return {};
    return {
      playQueue: {
        current: queue.currentId ? `tr-${queue.currentId}` : undefined,
        position: queue.positionMs,
        username: scope.user.username,
        changed: queue.changedAt.toISOString(),
        changedBy: queue.changedBy,
        entry: await songs(scope, queue.tracks),
      },
    };
  },

  savePlayQueue: async (ctx) => {
    const { params } = ctx;
    const current = params.get("current");
    return keepQueue(ctx, {
      trackIds: params.all("id").map((value) => idOf(value, "track")),
      currentId: current ? idOf(current, "track") : null,
      currentIndex: null,
      positionMs: params.int("position") ?? 0,
    });
  },

  // OpenSubsonic's `indexBasedQueue`: the same saved queue, by place rather than by song.
  getPlayQueueByIndex: async ({ scope }) => {
    const queue = await readPlayQueue(scope);
    if (!queue) return {};
    return {
      playQueueByIndex: {
        currentIndex: queue.currentIndex ?? 0,
        position: queue.positionMs,
        username: scope.user.username,
        changed: queue.changedAt.toISOString(),
        changedBy: queue.changedBy ?? "",
        entry: await songs(scope, queue.tracks),
      },
    };
  },
  savePlayQueueByIndex: async (ctx) => {
    const { params } = ctx;
    const trackIds = params.all("id").map((value) => idOf(value, "track"));
    const currentIndex = params.int("currentIndex");
    // Without songs it clears the queue, which has no place in it to name.
    if (trackIds.length ? currentIndex === undefined || currentIndex < 0 || currentIndex >= trackIds.length : currentIndex !== undefined) {
      throw new SubsonicError(10, "currentIndex must be a place in the queue.");
    }
    return keepQueue(ctx, { trackIds, currentId: null, currentIndex: currentIndex ?? null, positionMs: Math.max(0, params.int("position") ?? 0) });
  },

  /** The jukebox plays through whichever of the person's own Crate players is open (`jukebox.ts`). */
  jukeboxControl: async ({ scope, params }) => {
    const action = jukeboxActions.find((known) => known === params.required("action"));
    if (!action) throw new SubsonicError(0, `action must be one of ${jukeboxActions.join(", ")}.`);
    const gain = params.get("gain");
    const { trackIds, status } = await runJukebox(scope, action, {
      trackIds: params.all("id").map((value) => idOf(value, "track")),
      index: params.int("index"),
      offsetSeconds: params.int("offset") ?? 0,
      gain: gain === undefined ? undefined : Number(gain),
    });
    if (action !== "get") return { jukeboxStatus: status };
    const { tracks } = await loadQueue(scope, { trackIds, currentId: null, currentIndex: null, positionMs: 0 });
    return { jukeboxPlaylist: { ...status, entry: await songs(scope, tracks) } };
  },

  getScanStatus: async ({ scope }) => {
    const progress = scanProgress();
    const [total] = await db.select({ count: sql<number>`count(*)::int` }).from(track).where(inScope(track.libraryId, scope));
    return { scanStatus: { scanning: !!progress, count: total?.count ?? 0 } };
  },

  getTopSongs: async ({ scope, params }) => {
    const id = params.get("id");
    const [found] = await listArtists(scope, { where: id ? eq(artist.id, idOf(id, "artist")) : eq(artist.nameKey, artistKey(params.required("artist"))) });
    return { topSongs: { song: found ? await songs(scope, await listTopTracks(scope, found.id, params.page("count", 50))) : [] } };
  },
  getSimilarSongs: async (ctx) => ({ similarSongs: { song: await similarSongs(ctx) } }),
  getSimilarSongs2: async (ctx) => ({ similarSongs2: { song: await similarSongs(ctx) } }),

  // OpenSubsonic's `sonicSimilarity`.
  getSonicSimilarTracks: async ({ scope, params }) => {
    const sounds = await listSounds(scope);
    return sonicMatches(scope, mostAlike(soundIn(sounds, params, "id"), sounds, params.page("count", 10)));
  },
  findSonicPath: async ({ scope, params }) => {
    const sounds = await listSounds(scope);
    return sonicMatches(scope, sonicPath(soundIn(sounds, params, "startSongId"), soundIn(sounds, params, "endSongId"), sounds, params.page("count", 25, 100)));
  },

  getLyricsBySongId: async ({ scope, params }) => {
    const [found] = await listTracks(scope, { where: eq(track.id, idOf(params.required("id"), "track")) });
    if (!found) throw new SubsonicError(70, "Song not found.");
    const lyrics = await lyricsOf(scope, found.id);
    return { lyricsList: { structuredLyrics: lyrics ? [toStructuredLyrics(lyrics, found)] : [] } };
  },
  // The older call, by name, which only takes plain text.
  getLyrics: async ({ scope, params }) => {
    const [title, by] = [params.get("title"), params.get("artist")];
    const [found] = title
      ? await listTracks(scope, { where: and(eq(sql`lower(${track.title})`, title.toLowerCase()), by ? eq(sql`lower(${track.artistCredit})`, by.toLowerCase()) : undefined), limit: 1 })
      : [];
    const lyrics = found && (await lyricsOf(scope, found.id));
    return { lyrics: lyrics ? { artist: found.artistName, title: found.title, value: lyrics.lines.map((line) => line.value).join("\n") } : { value: "" } };
  },

  // Asked for by most clients on every screen. Answered empty rather than
  // "not implemented", which some clients treat as a broken server.
  getArtistInfo: empty("artistInfo"),
  getArtistInfo2: empty("artistInfo2"),
  getAlbumInfo: empty("albumInfo"),
  getAlbumInfo2: empty("albumInfo"),
  getBookmarks: empty("bookmarks"),
  getShares: empty("shares"),
  getPodcasts: empty("podcasts"),
  getNewestPodcasts: empty("newestPodcasts"),
  getInternetRadioStations: empty("internetRadioStations"),
  getVideos: empty("videos"),
};

/** Extensions to the Subsonic API this server supports. Answered without signing in, as the spec requires. */
export const openSubsonicExtensions = [
  { name: "formPost", versions: [1] },
  { name: "apiKeyAuthentication", versions: [1] },
  { name: "transcodeOffset", versions: [1] },
  { name: "songLyrics", versions: [1] },
  { name: "topSongsByArtistId", versions: [1] },
  { name: "transcoding", versions: [1] },
  { name: "playbackReport", versions: [1] },
  { name: "indexBasedQueue", versions: [1] },
  { name: "sonicSimilarity", versions: [1] },
];


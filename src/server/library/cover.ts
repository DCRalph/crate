import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { and, asc, desc, eq, min } from "drizzle-orm";
import sharp from "sharp";

import { env } from "~/env";
import { inScope, type Scope } from "~/server/access";
import { db } from "~/server/db";
import { album, library, playlist, playlistTrack, track, trackMatch } from "~/server/db/app-schema";
import { openLibrarySource, type LibrarySource } from "~/server/storage";
import { FIELDS, layoutFields, paint, paletteFor, seedOf, swatch, type Rgb } from "./gradient";
import { drawLabel, labelFor } from "./label-cover";
import { sameRelease } from "./lookup-match";
import { albumsWith, listPlaylists } from "./queries";

const cacheDir = path.resolve(env.DATA_DIR, "covers");
/** Covers are never served larger than this. */
const MAX_SIZE = 1200;
/**
 * Generated covers are painted at this size and resized to what was asked
 * for, so the grain is the same share of the picture at every size.
 */
const CANVAS = 512;
/** Part of every generated cover's cache key. Raise it when the generator's look changes, and the old ones are left behind. */
const GENERATOR = 1;
/** The same, for the record labels drawn for albums with no art. */
const LABEL_GENERATOR = 1;

export type CoverTarget =
  | { type: "album" | "track" | "artist"; id: number }
  /** `seed` asks for one particular generated cover, to preview it before it is chosen. */
  | { type: "playlist"; id: number; seed?: number };

/** Where pictures people upload for their playlists are kept. */
export const playlistCoverDir = path.resolve(env.DATA_DIR, "playlist-covers");

/** The album whose art stands for an album, track or artist, if the scope can see one. */
async function albumFor(type: "album" | "track" | "artist", id: number, scope: Scope): Promise<number | null> {
  const visible = inScope(album.libraryId, scope);
  if (type === "album") {
    const [row] = await db.select({ id: album.id }).from(album).where(and(eq(album.id, id), visible));
    return row?.id ?? null;
  }
  if (type === "track") {
    const [row] = await db
      .select({ id: track.albumId })
      .from(track)
      .where(and(eq(track.id, id), inScope(track.libraryId, scope)));
    return row?.id ?? null;
  }
  const [row] = await db
    .select({ id: album.id })
    .from(album)
    // Any album they are on will do, with ones filed under them first.
    .where(and(albumsWith(id), visible))
    .orderBy(desc(eq(album.artistId, id)), asc(album.year), asc(album.id))
    .limit(1);
  return row?.id ?? null;
}

/** Where an album's art is read from. `embedded` means the picture inside that audio file. */
type ArtSource = {
  source: LibrarySource;
  path: string;
  relPath?: string;
  size?: number;
  mtimeMs: number;
  embedded: boolean;
};

/** An album's image file and where it is kept, or null when it has none. */
async function albumFiles(albumId: number) {
  const [row] = await db
    .select({
      coverPath: album.coverPath,
      libraryId: library.id,
      libraryPath: library.path,
      sourceType: library.sourceType,
      sourceConfig: library.sourceConfig,
    })
    .from(album)
    .innerJoin(library, eq(library.id, album.libraryId))
    .where(eq(album.id, albumId));
  if (!row) return null;
  const source = openLibrarySource({
    id: row.libraryId,
    path: row.libraryPath,
    sourceType: row.sourceType,
    sourceConfig: row.sourceConfig,
  });
  const coverInfo = row.coverPath ? await source.statCover(row.coverPath).catch(() => null) : null;
  const cover: ArtSource | null = row.coverPath && coverInfo ? { source, path: row.coverPath, mtimeMs: coverInfo.mtimeMs, embedded: false } : null;
  return { source, cover };
}

/** The picture inside one track's file, as an art source. */
const embeddedIn = (source: LibrarySource, file: { path: string; relPath: string; size: number; mtimeMs: number }): ArtSource => ({
  source,
  ...file,
  embedded: true,
});

/** An album's art: the image file beside its tracks, or else whatever its first track carries. */
async function artSource(albumId: number): Promise<ArtSource | null> {
  const files = await albumFiles(albumId);
  if (!files) return null;
  if (files.cover) return files.cover;
  const [first] = await db
    .select({ path: track.path, relPath: track.relPath, size: track.size, mtimeMs: track.mtimeMs })
    .from(track)
    .where(eq(track.albumId, albumId))
    .orderBy(asc(track.discNumber), asc(track.trackNumber), asc(track.id))
    .limit(1);
  return first ? embeddedIn(files.source, first) : null;
}

/** Thrown when a library can't be read for now: a drive unmounted, a share dropped. Says nothing about whether there is art. */
class OutOfReach extends Error {}

/** `bare` marks a file that was read and has no picture in it. */
const cachePath = (key: string, extension: "jpg" | "bare") =>
  path.join(cacheDir, `${createHash("sha1").update(key).digest("hex")}.${extension}`);
const exists = async (file: string) => !!(await stat(file).catch(() => null));

/** Puts a finished cover in the cache. Written beside and renamed, so a concurrent request never reads half a file. */
async function store(cached: string, image: Buffer) {
  // Unique per write: two requests for the same new cover can arrive in the same millisecond.
  const partial = `${cached}.${randomUUID()}.tmp`;
  await writeFile(partial, image);
  await rename(partial, cached);
  return cached;
}

/** A cached JPEG of an album's art at `edge` pixels, or null when the source holds no picture. Throws `OutOfReach` when it can't be read to tell. */
async function albumArt(source: ArtSource, edge: number): Promise<string | null> {
  const key = `${source.path}\0${source.mtimeMs}\0${edge}`;
  const cached = cachePath(key, "jpg");
  const bare = cachePath(key, "bare");
  if (await exists(cached)) return cached;
  // Files with no embedded art are remembered too, so they aren't reparsed on every request.
  if (await exists(bare)) return null;

  await mkdir(cacheDir, { recursive: true });
  let input: string | Uint8Array | null;
  if (source.embedded) {
    input = await source.source.readEmbeddedCover(source.relPath!, source.size ?? 0).catch(() => null);
  } else {
    input = await source.source.readCoverInput(source.path).catch(() => null);
  }
  if (!input) {
    // Only a file that is there to be read can be said to have no picture. An image file was found a moment ago, so it has one.
    if (!source.embedded || !(await source.source.fileExists(source.relPath!))) throw new OutOfReach(source.path);
    await writeFile(bare, "");
    return null;
  }

  try {
    const image = await sharp(input)
      .rotate()
      .resize(edge, edge, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer();
    return await store(cached, image);
  } catch (error) {
    console.warn(`[cover] could not read art from ${source.path}:`, error);
    await writeFile(bare, "");
    return null;
  }
}

/**
 * A cached JPEG of the record label drawn for an album with no art, at `edge`
 * pixels. Keyed on the album's artist credit and name, which are all it is
 * drawn from. Null when the album is gone.
 */
async function labelArt(albumId: number, edge: number): Promise<string | null> {
  const [row] = await db.select({ artistCredit: album.artistCredit, name: album.name }).from(album).where(eq(album.id, albumId));
  if (!row) return null;
  const cached = cachePath(["label", LABEL_GENERATOR, row.artistCredit, row.name, edge].join("\0"), "jpg");
  if (await exists(cached)) return cached;

  await mkdir(cacheDir, { recursive: true });
  const svg = drawLabel(labelFor(row.artistCredit, row.name), edge);
  // Flat colours with hard edges: full colour resolution keeps the edges clean where the default would fringe them.
  return store(cached, await sharp(Buffer.from(svg)).jpeg({ quality: 90, chromaSubsampling: "4:4:4" }).toBuffer());
}

/**
 * The cover an online catalogue has for an album (src/server/library/lookup.ts):
 * that of a release named like the album, the one most of its tracks were
 * found on if there are several, or else that of the one release every track
 * in it was found on ("Edge of Desire - Extended Mix", all of it on "Edge of
 * Desire - Single"). A folder of singles is neither, so it keeps its own.
 */
async function onlineAlbumArt(albumId: number, edge: number): Promise<string | null> {
  const found = await db
    .select({ albumName: album.name, release: trackMatch.release, coverUrl: trackMatch.coverUrl })
    .from(track)
    .innerJoin(album, eq(album.id, track.albumId))
    .leftJoin(trackMatch, eq(trackMatch.trackId, track.id))
    .where(eq(track.albumId, albumId));
  const named = found.flatMap((row) => (row.release && row.coverUrl && sameRelease(row.albumName, row.release) ? [row.coverUrl] : []));
  const url = [...Map.groupBy(named, (cover) => cover).entries()].toSorted((a, b) => b[1].length - a[1].length)[0]?.[0];
  const everyTrack = new Set(found.map((row) => row.coverUrl));
  const shared = everyTrack.size === 1 ? [...everyTrack][0] : null;
  return fetchedArt(url ?? shared ?? null, edge);
}

/** The cover of the release a track itself was found on, whatever its album is called. */
async function onlineTrackArt(trackId: number, edge: number): Promise<string | null> {
  const [found] = await db.select({ coverUrl: trackMatch.coverUrl }).from(trackMatch).where(eq(trackMatch.trackId, trackId));
  return fetchedArt(found?.coverUrl ?? null, edge);
}

/**
 * A cover from a catalogue's address, downloaded when first asked for and
 * then cached like any other. Null when there is none or it can't be
 * fetched, which is tried again next time.
 */
async function fetchedArt(url: string | null, edge: number): Promise<string | null> {
  if (!url) return null;
  const cached = cachePath(["online", url, edge].join("\0"), "jpg");
  if (await exists(cached)) return cached;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`answered ${response.status}`);
    const image = await sharp(Buffer.from(await response.arrayBuffer()))
      .resize(edge, edge, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer();
    await mkdir(cacheDir, { recursive: true });
    return await store(cached, image);
  } catch (error) {
    console.warn(`[cover] could not fetch ${url}:`, error);
    return null;
  }
}

/** An album's cover: its art, else the cover found for it online, else the record label drawn for it. */
async function albumCover(albumId: number, edge: number): Promise<string | null> {
  const source = await artSource(albumId);
  return (source ? await albumArt(source, edge) : null) ?? (await onlineAlbumArt(albumId, edge)) ?? labelArt(albumId, edge);
}

/**
 * A track's cover: the picture in its own file, else its album's image file,
 * else the cover of the release it was found on online, else its album's
 * cover. Its own come first because an album can be a folder of singles,
 * where the first track's picture (the album's art) belongs to that track
 * alone.
 */
async function trackCover(trackId: number, albumId: number, edge: number): Promise<string | null> {
  const [file] = await db
    .select({ path: track.path, relPath: track.relPath, size: track.size, mtimeMs: track.mtimeMs })
    .from(track)
    .where(eq(track.id, trackId));
  const files = await albumFiles(albumId);
  if (!file || !files) return null;
  return (
    (await albumArt(embeddedIn(files.source, file), edge)) ??
    (files.cover ? await albumArt(files.cover, edge) : null) ??
    (await onlineTrackArt(trackId, edge)) ??
    albumCover(albumId, edge)
  );
}

/** The colour an album's art reads as, or null when it has no art or the art has no colour. */
async function artColour(source: ArtSource): Promise<Rgb | null> {
  const art = await albumArt(source, 64);
  if (!art) return null;
  try {
    return swatch(await sharp(art).resize(16, 16, { fit: "fill" }).removeAlpha().toColourspace("srgb").raw().toBuffer());
  } catch {
    return null;
  }
}

/**
 * A playlist's cover. In order: a picture its owner uploaded, the cover of an
 * album they picked, or a grainy gradient made here. `preview` skips the
 * first two and makes the gradient for that seed, so the choices can be shown
 * before one is taken. Null when the scope can't see the playlist.
 *
 * A gradient's seed is the playlist's id, its name and its chosen number, and
 * its colours come from the first few albums in it that the scope can see, or
 * from the seed when none of them has art (a label drawn for an album without
 * art is never sampled). The cache key holds everything the picture depends
 * on, so renaming the playlist, picking another number, changing which albums
 * lead it, or replacing their art each gives a new cover; nothing else does.
 */
async function playlistCover(id: number, edge: number, scope: Scope, preview?: number): Promise<string | null> {
  const [found] = await listPlaylists(scope, eq(playlist.id, id));
  if (!found) return null;

  if (preview === undefined && found.coverUpload) {
    // The stored name can only be one this server made, but it is checked anyway before it becomes a path.
    const upload = path.join(playlistCoverDir, path.basename(found.coverUpload));
    const info = await stat(upload).catch(() => null);
    if (info) {
      const cached = cachePath(["playlist-upload", upload, info.mtimeMs, edge].join("\0"), "jpg");
      if (await exists(cached)) return cached;
      await mkdir(cacheDir, { recursive: true });
      return store(cached, await sharp(upload).resize(edge, edge, { fit: "cover" }).jpeg({ quality: 88 }).toBuffer());
    }
  }
  if (preview === undefined && found.coverAlbumId !== null) {
    const [visible] = await db
      .select({ id: album.id })
      .from(album)
      .where(and(eq(album.id, found.coverAlbumId), inScope(album.libraryId, scope)));
    // The same cover the album shows everywhere else, so what was picked is what appears.
    const cover = visible ? await albumCover(visible.id, edge) : null;
    if (cover) return cover;
  }
  const number = preview ?? found.coverSeed;

  const firstAt = min(playlistTrack.position);
  const albums = await db
    .select({ id: track.albumId })
    .from(playlistTrack)
    .innerJoin(track, eq(track.id, playlistTrack.trackId))
    .where(and(eq(playlistTrack.playlistId, id), inScope(track.libraryId, scope)))
    .groupBy(track.albumId)
    .orderBy(asc(firstAt))
    .limit(FIELDS);
  const sources = (await Promise.all(albums.map((row) => artSource(row.id)))).flatMap((source) => source ?? []);

  const key = ["playlist", GENERATOR, id, found.name, number, edge, ...sources.flatMap((source) => [source.path, source.mtimeMs])].join("\0");
  const cached = cachePath(key, "jpg");
  if (await exists(cached)) return cached;

  await mkdir(cacheDir, { recursive: true });
  const colours = (await Promise.all(sources.map(artColour))).flatMap((colour) => (colour ? [colour] : []));
  // Number 0 is the cover every playlist starts with, seeded as it always was.
  const seed = seedOf(number ? `${id}\0${found.name}\0${number}` : `${id}\0${found.name}`);
  const pixels = paint(layoutFields(seed, paletteFor(seed, colours)), CANVAS);
  const image = await sharp(pixels, { raw: { width: CANVAS, height: CANVAS, channels: 3 } })
    .resize(edge, edge)
    // Grain is fine detail, which JPEG throws away first; a higher quality than art gets keeps it.
    .jpeg({ quality: 88 })
    .toBuffer();
  return store(cached, image);
}

/**
 * A JPEG of the cover for an album, track, artist or playlist, at most `size`
 * pixels on its long edge. Returns the path of a cached file, or null when
 * the scope can't see it. Albums and artists show album art, the cover found
 * online, or a record label drawn for an album with neither (see
 * `label-cover.ts`); a track shows its own art or release first
 * (`trackCover`); a
 * playlist's cover is generated (see `playlistCover`). The cache is keyed on
 * what each picture is made from (for art, the source file and its modified
 * time), so replacing a cover needs no invalidation. While a library can't be
 * read, what isn't cached yet is null too: anything drawn in its place would
 * be kept, here and by whoever asked, long after the library is back.
 */
export async function coverFile(target: CoverTarget, size: number | null, scope: Scope): Promise<string | null> {
  const edge = Math.min(size && size > 0 ? size : MAX_SIZE, MAX_SIZE);
  try {
    if (target.type === "playlist") return await playlistCover(target.id, edge, scope, target.seed);

    const albumId = await albumFor(target.type, target.id, scope);
    if (!albumId) return null;
    return await (target.type === "track" ? trackCover(target.id, albumId, edge) : albumCover(albumId, edge));
  } catch (error) {
    if (error instanceof OutOfReach) return null;
    throw error;
  }
}

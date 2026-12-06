import "server-only";
import { and, count, eq, inArray, sql } from "drizzle-orm";

import { db } from "~/server/db";
import { album, annotation, artist, playlist, track, trackArtist, type AnnotationType } from "~/server/db/app-schema";
import type { Tx } from "~/server/playlists/folder-rules";
import { albumKey, artistKey, bestSpelling } from "./artists";

/**
 * Brings together names the library holds several spellings of ("Fred
 * again..", "Fred Again", "fred again..."), which `artistKey` reads as one.
 * Run after every scan, across every library:
 *  1. Artists whose names now key the same are merged into the one with the
 *     most credits, likes and ratings moving with them.
 *  2. Albums in one library whose credit and name key the same are merged
 *     into the one with the most tracks, under the name written most.
 *  3. Every credit line and artist name written several ways is rewritten to
 *     the spelling most used (`bestSpelling`), so the whole app shows one.
 * Each step only changes what needs it, so a settled library costs a few reads.
 */
export async function tidyNames() {
  await mergeArtists();
  await mergeAlbums();
  await settleSpellings();
}

/** Moves one item's likes and ratings onto another. Where someone has both, theirs on `to` stays. */
async function moveAnnotations(tx: Tx, itemType: AnnotationType, from: number, to: number) {
  await tx.execute(sql`
    update ${annotation} set item_id = ${to}
    where item_type = ${itemType} and item_id = ${from}
      and not exists (select 1 from ${annotation} as kept where kept.user_id = ${annotation.userId} and kept.item_type = ${itemType} and kept.item_id = ${to})
  `);
  await tx.delete(annotation).where(and(eq(annotation.itemType, itemType), eq(annotation.itemId, from)));
}

/** Groups rows by a key and returns the groups of more than one, each with the row to keep first. */
function duplicates<T>(rows: T[], key: (row: T) => string, keepFirst: (a: T, b: T) => number) {
  return [...Map.groupBy(rows, key).values()].filter((group) => group.length > 1).map((group) => group.toSorted(keepFirst));
}

async function mergeArtists() {
  const credits = db.select({ artistId: trackArtist.artistId, n: count().as("n") }).from(trackArtist).groupBy(trackArtist.artistId).as("credits");
  const rows = await db
    .select({ id: artist.id, name: artist.name, nameKey: artist.nameKey, credits: sql<number>`coalesce(${credits.n}, 0)::int` })
    .from(artist)
    .leftJoin(credits, eq(credits.artistId, artist.id));
  const merges = duplicates(rows, (row) => artistKey(row.name), (a, b) => b.credits - a.credits || a.id - b.id);
  for (const [keep, ...others] of merges) {
    await db.transaction(async (tx) => {
      for (const other of others) {
        // A track credited to both keeps the one credit.
        await tx.execute(sql`
          delete from ${trackArtist} where artist_id = ${other.id}
            and track_id in (select track_id from ${trackArtist} where artist_id = ${keep!.id})
        `);
        await tx.update(trackArtist).set({ artistId: keep!.id }).where(eq(trackArtist.artistId, other.id));
        await tx.update(track).set({ artistId: keep!.id }).where(eq(track.artistId, other.id));
        await tx.update(album).set({ artistId: keep!.id }).where(eq(album.artistId, other.id));
        await moveAnnotations(tx, "artist", other.id, keep!.id);
        await tx.delete(artist).where(eq(artist.id, other.id));
      }
    });
  }
  // Keys written by an earlier reading of names are brought up to date once nothing shares one.
  const gone = new Set(merges.flatMap(([, ...others]) => others.map((row) => row.id)));
  for (const row of rows) {
    if (!gone.has(row.id) && row.nameKey !== artistKey(row.name)) await db.update(artist).set({ nameKey: artistKey(row.name) }).where(eq(artist.id, row.id));
  }
}

async function mergeAlbums() {
  const tracks = db.select({ albumId: track.albumId, n: count().as("n") }).from(track).groupBy(track.albumId).as("tracks");
  const rows = await db
    .select({ id: album.id, libraryId: album.libraryId, artistCredit: album.artistCredit, name: album.name, tracks: sql<number>`coalesce(${tracks.n}, 0)::int` })
    .from(album)
    .leftJoin(tracks, eq(tracks.albumId, album.id));
  const merges = duplicates(rows, (row) => `${row.libraryId}\0${albumKey(row.artistCredit, row.name)}`, (a, b) => b.tracks - a.tracks || a.id - b.id);
  for (const group of merges) {
    const [keep, ...others] = group;
    const ids = others.map((row) => row.id);
    // The name written most, weighed by tracks: "Soma" and "SOMA" become one album under one name.
    const named = new Map<string, number>();
    for (const row of group) named.set(row.name, (named.get(row.name) ?? 0) + row.tracks);
    await db.transaction(async (tx) => {
      // Tracks first: deleting an album deletes its tracks.
      await tx.update(track).set({ albumId: keep!.id }).where(inArray(track.albumId, ids));
      await tx.update(playlist).set({ coverAlbumId: keep!.id }).where(inArray(playlist.coverAlbumId, ids));
      for (const id of ids) await moveAnnotations(tx, "album", id, keep!.id);
      // What the others knew and the kept one didn't.
      await tx.execute(sql`
        update ${album} set
          year = coalesce(${album.year}, (select max(year) from ${album} as other where other.id in ${ids})),
          genre = coalesce(${album.genre}, (select max(genre) from ${album} as other where other.id in ${ids})),
          cover_path = coalesce(${album.coverPath}, (select max(cover_path) from ${album} as other where other.id in ${ids}))
        where ${album.id} = ${keep!.id}
      `);
      await tx.delete(album).where(inArray(album.id, ids));
      // Nothing else in the library has this credit and a name keyed the same, so the name is free.
      await tx.update(album).set({ name: bestSpelling(named) }).where(eq(album.id, keep!.id));
      await tx.execute(sql`
        update ${album} set track_count = totals.tracks, duration = totals.duration
        from (select count(*)::int as tracks, coalesce(sum(duration), 0)::int as duration from ${track} where album_id = ${keep!.id}) as totals
        where ${album.id} = ${keep!.id}
      `);
    });
  }
}

/** The best spelling of each key written more than one way, from how often each spelling is used. */
function spellings(uses: { text: string; n: number }[]) {
  const byKey = new Map<string, Map<string, number>>();
  for (const { text, n } of uses) {
    const key = artistKey(text);
    const seen = byKey.get(key) ?? new Map<string, number>();
    seen.set(text, (seen.get(text) ?? 0) + n);
    byKey.set(key, seen);
  }
  return new Map([...byKey].map(([key, seen]) => [key, { best: bestSpelling(seen), all: [...seen.keys()] }]));
}

async function settleSpellings() {
  // Tracks vote, as the files tag them: a full rescan rewrites their credits, so the true majority comes back.
  // Album credits are only what an earlier pass settled on, so they speak only for keys no track uses.
  const trackUses = await db.select({ text: track.artistCredit, n: sql<number>`count(*)::int` }).from(track).groupBy(track.artistCredit);
  const voted = new Set(trackUses.map(({ text }) => artistKey(text)));
  const albumUses = await db.select({ text: album.artistCredit, n: sql<number>`sum(${album.trackCount})::int` }).from(album).groupBy(album.artistCredit);
  const credits = spellings([...trackUses, ...albumUses.filter(({ text }) => !voted.has(artistKey(text)))]);
  for (const { best } of credits.values()) {
    const others = (uses: { text: string }[]) => uses.filter(({ text }) => text !== best && artistKey(text) === artistKey(best)).map(({ text }) => text);
    const [tracks, albums] = [others(trackUses), others(albumUses)];
    if (tracks.length) await db.update(track).set({ artistCredit: best }).where(inArray(track.artistCredit, tracks));
    // Two albums can't share a library, credit and name; `mergeAlbums` has already made these one per library.
    if (albums.length) await db.update(album).set({ artistCredit: best }).where(inArray(album.artistCredit, albums));
  }

  // An artist takes the spelling its own credit lines settled on.
  for (const row of await db.select({ id: artist.id, name: artist.name }).from(artist)) {
    const best = credits.get(artistKey(row.name))?.best;
    if (best && best !== row.name) await db.update(artist).set({ name: best }).where(eq(artist.id, row.id));
  }
}

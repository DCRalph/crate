import "server-only";
import { createPrivateKey, sign, type KeyObject } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";

import { env } from "~/env";
import { db } from "~/server/db";
import { album, artist, track, trackArtist, trackMatch, type LookupSource } from "~/server/db/app-schema";
import { isMatch, sameRelease, type Ours } from "./lookup-match";

/**
 * Looking tracks up in online catalogues by artist, title and length, for
 * the cover and details of the release each came out on. Apple Music first
 * when it has a key, then Deezer. Only a track that is plainly the same
 * recording counts (`isMatch`), so unreleased dubs, bootlegs and edits find
 * nothing rather than the original. Runs after a scan when LOOKUP_ONLINE is
 * set; nothing else in the app reaches out to another service.
 */

/** A catalogue track that matched, with what the search returned of its release. */
type Found = {
  source: LookupSource;
  url: string | null;
  release: string | null;
  coverUrl: string | null;
  releaseDate: string | null;
  genre: string | null;
  /** What the search leaves out, from one more request. */
  more: () => Promise<{ label: string | null; genre?: string | null; releaseDate?: string | null }>;
};

/** What a track is searched by: the match rules' `Ours`, and the album it sits in. */
type Wanted = Ours & { album: string };

/** One catalogue: the track there that is ours, or null. Throws when the service can't be asked. */
type Service = { source: LookupSource; find: (ours: Wanted) => Promise<Found | null> };

/**
 * The matching track among a search's results. A song is often on a single,
 * an EP and a compilation; the release named like the track's album wins, so
 * the album can show its cover.
 */
function pick<T>(results: T[], ours: Wanted, read: (result: T) => { artist: string; title: string; duration: number; release: string | undefined }) {
  const matching = results.filter((result) => isMatch(ours, read(result)));
  return matching.find((result) => sameRelease(ours.album, read(result).release ?? "")) ?? matching[0];
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Spaces one service's requests at least `gapMs` apart, so a library's worth stays inside its rate limit. */
function pacer(gapMs: number) {
  let next = 0;
  return async () => {
    const now = Date.now();
    const wait = next - now;
    next = Math.max(now, next) + gapMs;
    if (wait > 0) await sleep(wait);
  };
}

/** GETs JSON and reads it with `schema`. Asked to slow down, it waits and tries once more. */
async function getJson<T>(url: string, schema: z.ZodType<T>, pace: () => Promise<void>, headers?: HeadersInit, retried = false): Promise<T> {
  await pace();
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
  if (response.status === 429 && !retried) {
    await sleep(5_000);
    return getJson(url, schema, pace, headers, true);
  }
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}.`);
  return schema.parse(await response.json());
}

const nullable = <T>(value: T | undefined) => value ?? null;

// Apple Music: https://developer.apple.com/documentation/applemusicapi

const appleSearch = z.object({
  results: z.object({
    songs: z
      .object({
        data: z.array(
          z.object({
            id: z.string(),
            attributes: z.object({
              name: z.string(),
              artistName: z.string(),
              albumName: z.string().optional(),
              durationInMillis: z.number().optional(),
              releaseDate: z.string().optional(),
              genreNames: z.array(z.string()).optional(),
              url: z.string().optional(),
              /** `url` has "{w}x{h}" in it for the size wanted. */
              artwork: z.object({ url: z.string() }).optional(),
            }),
          }),
        ),
      })
      .optional(),
  }),
});
const appleAlbums = z.object({ data: z.array(z.object({ attributes: z.object({ recordLabel: z.string().optional() }) })) });

/** A signed developer token for the Apple Music API, made again once it is half way to expiring. */
function appleToken(teamId: string, keyId: string, key: KeyObject) {
  const lifetime = 12 * 60 * 60;
  let token = "";
  let madeAt = 0;
  return () => {
    const now = Math.floor(Date.now() / 1000);
    if (now - madeAt < lifetime / 2) return token;
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const unsigned = `${part({ alg: "ES256", kid: keyId })}.${part({ iss: teamId, iat: now, exp: now + lifetime })}`;
    const signature = sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" }).toString("base64url");
    [token, madeAt] = [`${unsigned}.${signature}`, now];
    return token;
  };
}

function appleMusic(teamId: string, keyId: string, privateKey: Buffer): Service {
  const token = appleToken(teamId, keyId, createPrivateKey({ key: privateKey, format: "der", type: "pkcs8" }));
  const pace = pacer(100);
  const base = `https://api.music.apple.com/v1/catalog/${env.APPLE_MUSIC_STOREFRONT.toLowerCase()}`;
  const get = <T>(url: string, schema: z.ZodType<T>) => getJson(url, schema, pace, { Authorization: `Bearer ${token()}` });
  return {
    source: "apple",
    async find(ours) {
      const term = new URLSearchParams({ term: `${ours.artists[0]} ${ours.title}`, types: "songs", limit: "25" });
      const songs = (await get(`${base}/search?${term}`, appleSearch)).results.songs?.data ?? [];
      const song = pick(songs, ours, ({ attributes: a }) => ({ artist: a.artistName, title: a.name, duration: (a.durationInMillis ?? 0) / 1000, release: a.albumName }));
      if (!song) return null;
      const a = song.attributes;
      return {
        source: "apple",
        url: nullable(a.url),
        release: nullable(a.albumName),
        coverUrl: a.artwork ? a.artwork.url.replace("{w}x{h}", "1200x1200") : null,
        releaseDate: nullable(a.releaseDate),
        // Every song is also in "Music".
        genre: nullable(a.genreNames?.find((name) => name !== "Music")),
        more: async () => ({ label: nullable((await get(`${base}/songs/${song.id}/albums`, appleAlbums)).data[0]?.attributes.recordLabel) }),
      };
    },
  };
}

// Deezer: https://developers.deezer.com/api. No key; 50 requests every 5 seconds.

const deezerError = z.object({ error: z.object({ code: z.number(), message: z.string() }) });
/** Deezer answers 200 with an error inside; a quota error (code 4) waits and tries again. */
async function deezerJson<T>(url: string, schema: z.ZodType<T>, pace: () => Promise<void>): Promise<T> {
  const body = await getJson(url, z.unknown(), pace);
  const failed = deezerError.safeParse(body);
  if (failed.success) {
    if (failed.data.error.code !== 4) throw new Error(`Deezer: ${failed.data.error.message}`);
    await sleep(5_000);
    return deezerJson(url, schema, pace);
  }
  return schema.parse(body);
}

const deezerSearch = z.object({
  data: z.array(
    z.object({
      title: z.string(),
      duration: z.number(),
      link: z.string().optional(),
      artist: z.object({ name: z.string() }),
      album: z.object({ id: z.number(), title: z.string(), cover_xl: z.string().nullish() }),
    }),
  ),
});
const deezerAlbum = z.object({
  label: z.string().optional(),
  release_date: z.string().optional(),
  genres: z.object({ data: z.array(z.object({ name: z.string() })) }).optional(),
});

function deezer(): Service {
  const pace = pacer(150);
  const search = async (query: string) =>
    (await deezerJson(`https://api.deezer.com/search?${new URLSearchParams({ q: query, limit: "25" })}`, deezerSearch, pace)).data;
  return {
    source: "deezer",
    async find(ours) {
      const [name, title] = [ours.artists[0]!, ours.title].map((text) => text.replaceAll('"', ""));
      const matches = (found: Awaited<ReturnType<typeof search>>) =>
        pick(found, ours, (song) => ({ artist: song.artist.name, title: song.title, duration: song.duration, release: song.album.title }));
      // The exact search misses some spellings; the loose one finds more, and more that aren't it, which `isMatch` turns away.
      const song = matches(await search(`artist:"${name}" track:"${title}"`)) ?? matches(await search(`${name} ${title}`));
      if (!song) return null;
      return {
        source: "deezer",
        url: nullable(song.link),
        release: song.album.title,
        coverUrl: nullable(song.album.cover_xl),
        releaseDate: null,
        genre: null,
        more: async () => {
          const release = await deezerJson(`https://api.deezer.com/album/${song.album.id}`, deezerAlbum, pace);
          return { label: nullable(release.label), releaseDate: nullable(release.release_date), genre: nullable(release.genres?.data[0]?.name) };
        },
      };
    },
  };
}

/** The catalogues to ask, in order: none unless LOOKUP_ONLINE is set. */
function services(): Service[] {
  if (!env.LOOKUP_ONLINE) return [];
  const { APPLE_MUSIC_TEAM_ID: team, APPLE_MUSIC_KEY_ID: keyId, APPLE_MUSIC_PRIVATE_KEY: key } = env;
  return [...(team && keyId && key ? [appleMusic(team, keyId, key)] : []), deezer()];
}

/** What a pass of lookups did: how many tracks needed one, how many it got to, found, and couldn't ask about. */
export type LookupResult = { total: number; done: number; found: number; failed: number; durationMs: number; error?: string; stopped?: boolean };

/** After this many tracks in a row couldn't be asked about, the pass gives up: the service is down, or the key is wrong. */
const failuresToStop = 5;

/**
 * Looks up a library's tracks that haven't been, or whose credit, title or
 * length has changed since, or that were looked up before a service was
 * added, or that moved album. Tracks with no artist are left alone. Null when lookups are off.
 */
export async function lookUpTracks(
  libraryId: number,
  options: { stopped: () => boolean; onProgress: (done: number, total: number) => void },
): Promise<LookupResult | null> {
  const asking = services();
  if (!asking.length) return null;
  const startedAt = Date.now();
  const sources = asking.map((service) => service.source).join(",");

  const credited = db
    .select({
      trackId: trackArtist.trackId,
      names: sql<string[]>`array_agg(${artist.name} order by ${trackArtist.position})`.as("names"),
    })
    .from(trackArtist)
    .innerJoin(artist, eq(artist.id, trackArtist.artistId))
    .groupBy(trackArtist.trackId)
    .as("credited");
  const rows = await db
    .select({ id: track.id, title: track.title, credit: track.artistCredit, duration: track.duration, album: album.name, artists: credited.names, searchedFor: trackMatch.searchedFor })
    .from(track)
    .innerJoin(album, eq(album.id, track.albumId))
    .innerJoin(credited, eq(credited.trackId, track.id))
    .leftJoin(trackMatch, eq(trackMatch.trackId, track.id))
    .where(eq(track.libraryId, libraryId));
  const searchedFor = (row: (typeof rows)[number]) => JSON.stringify([row.credit, row.title, row.duration, row.album, sources]);
  const due = rows.filter((row) => row.artists[0] !== "Unknown Artist" && row.searchedFor !== searchedFor(row));

  const result: LookupResult = { total: due.length, done: 0, found: 0, failed: 0, durationMs: 0 };
  let failing = 0;
  for (const row of due) {
    if (options.stopped()) {
      result.stopped = true;
      break;
    }
    try {
      const ours = { artists: row.artists, title: row.title, duration: row.duration, album: row.album };
      let found: Found | null = null;
      for (const service of asking) if ((found = await service.find(ours))) break;
      const more = found ? await found.more() : null;
      const values = {
        searchedFor: searchedFor(row),
        lookedUpAt: new Date(),
        source: found?.source ?? null,
        url: found?.url ?? null,
        release: found?.release ?? null,
        coverUrl: found?.coverUrl ?? null,
        label: more?.label ?? null,
        releaseDate: more?.releaseDate ?? found?.releaseDate ?? null,
        genre: more?.genre ?? found?.genre ?? null,
      };
      await db.insert(trackMatch).values({ trackId: row.id, ...values }).onConflictDoUpdate({ target: trackMatch.trackId, set: values });
      if (found) result.found++;
      failing = 0;
    } catch (error) {
      // Not recorded, so the next scan asks again.
      result.failed++;
      if (++failing >= failuresToStop) {
        result.error = error instanceof Error ? error.message : "The lookups failed.";
        break;
      }
    }
    options.onProgress(++result.done, result.total);
  }
  return { ...result, durationMs: Date.now() - startedAt };
}

/** Forgets a track's match, for when it found the wrong one. It isn't looked up again until its tags change. */
export async function rejectMatch(trackId: number) {
  await db
    .update(trackMatch)
    .set({ source: null, url: null, release: null, coverUrl: null, label: null, releaseDate: null, genre: null })
    .where(eq(trackMatch.trackId, trackId));
}

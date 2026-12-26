import { and, asc, desc, eq, exists, gte, inArray, isNotNull, lte, not, sql, type SQL } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";

import { genreKey } from "~/lib/browse";
import { compatibleKeys } from "~/lib/musical-key";
import type { SmartRules, SmartSort } from "~/lib/smart-rules";
import { annotation, playEvent, playlistTrack, track } from "~/server/db/app-schema";
import { trackBpm } from "~/server/library/track-bpm";
import { trackKey } from "~/server/library/track-key";

// What a smart playlist's rules come to in SQL, on `track`. Kept apart from
// the writes in smart.ts so it can be checked without a database.

/** Builds subqueries without a connection. */
const qb = new QueryBuilder();

/** `track.genre` folded the way `genreKey` folds a tag, so any spelling of a genre matches it. */
const genreKeyOf = sql`trim(lower(regexp_replace(${track.genre}, '[[:space:]_-]+', ' ', 'g')))`;

/**
 * Tempos are shown whole when within a twentieth of one (`formatBpm`), so a
 * range reaches that far past each end: a track shown as 130 is in "up to 130".
 */
const shownAs = 0.05;

const daysBefore = (now: Date, days: number) => new Date(now.getTime() - days * 86_400_000);

/** The owner's plays of the track in the row, since `since` when given. */
const playsOf = (ownerId: string, since?: Date) =>
  qb
    .select({ one: sql`1` })
    .from(playEvent)
    .where(and(eq(playEvent.userId, ownerId), eq(playEvent.trackId, track.id), since && gte(playEvent.at, since)));

/**
 * Every rule as one condition on `track`, all of them ANDed. Plays and likes
 * are the owner's. Undefined when there are no rules. The library scope is
 * the caller's to add.
 */
export function smartWhere(rules: SmartRules, ownerId: string, now = new Date()): SQL | undefined {
  const { bpm, key, year, plays, folder } = rules;
  return and(
    bpm?.min !== undefined ? gte(trackBpm, bpm.min - shownAs) : undefined,
    bpm?.max !== undefined ? lte(trackBpm, bpm.max + shownAs) : undefined,
    key && inArray(trackKey, key.kind === "in" ? key.keys : compatibleKeys(key.key)),
    rules.genres && inArray(genreKeyOf, [...new Set(rules.genres.map(genreKey))]),
    year?.min !== undefined ? gte(track.year, year.min) : undefined,
    year?.max !== undefined ? lte(track.year, year.max) : undefined,
    rules.addedWithinDays ? gte(track.createdAt, daysBefore(now, rules.addedWithinDays)) : undefined,
    plays && not(exists(playsOf(ownerId, plays.kind === "notWithin" ? daysBefore(now, plays.days) : undefined))),
    rules.liked &&
      exists(
        qb
          .select({ one: sql`1` })
          .from(annotation)
          .where(
            and(eq(annotation.userId, ownerId), eq(annotation.itemType, "track"), eq(annotation.itemId, track.id), isNotNull(annotation.starredAt)),
          ),
      ),
    folder && and(eq(track.libraryId, folder.libraryId), sql`starts_with(${track.relPath}, ${`${folder.path.replace(/\/+$/, "")}/`})`),
    rules.formats && inArray(sql`lower(${track.suffix})`, rules.formats),
  );
}

/**
 * The order a sort puts tracks in, ties broken by id so it is the same each
 * time. Shuffled keeps the tracks already in the playlist where they are
 * (`kept`, joined from `playlistTrack`) and shuffles only the newcomers in
 * after them, so opening it doesn't deal a new order each time; pass
 * `reshuffle` to deal again.
 */
export function smartOrder(sort: SmartSort, ownerId: string, reshuffle: boolean): SQL[] {
  switch (sort) {
    case "random":
      return reshuffle ? [sql`random()`] : [sql`${playlistTrack.position} asc nulls last`, sql`random()`];
    case "bpm":
      return [sql`${trackBpm} asc nulls last`, asc(track.id)];
    case "added":
      return [desc(track.createdAt), desc(track.id)];
    case "title":
      return [asc(sql`lower(${track.title})`), asc(track.id)];
    case "plays":
      return [desc(sql`(select count(*) from ${playEvent} where ${playEvent.userId} = ${ownerId} and ${playEvent.trackId} = ${track.id})`), asc(track.id)];
  }
}

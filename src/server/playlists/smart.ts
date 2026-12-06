import "server-only";
import { and, count, eq, isNotNull, sql } from "drizzle-orm";

import type { SmartRules } from "~/lib/smart-rules";
import { inScope, scopeFor, type Scope } from "~/server/access";
import { db } from "~/server/db";
import { playlist, playlistTrack, track } from "~/server/db/app-schema";
import { user } from "~/server/db/schema";
import { setPlaylistTracks } from "./folder-rules";
import { smartOrder, smartWhere } from "./smart-sql";

// Smart playlists are filled from their rules into `playlistTrack`, like any
// other playlist, so every reader (the website, the app, Subsonic, covers,
// counts) works on them unchanged. They are filled again when their rules
// are saved, after each scan, and whenever one is opened, so rules about
// plays keep up.

/** The scope rules are worked out in: the owner's libraries, as if the owner were asking. */
async function ownerScope(ownerId: string): Promise<Scope | null> {
  const [owner] = await db
    .select({
      id: user.id,
      name: user.name,
      username: sql<string>`coalesce(${user.username}, ${user.email})`,
      email: user.email,
      role: user.role,
      maxBitRate: user.maxBitRate,
    })
    .from(user)
    .where(eq(user.id, ownerId));
  return owner ? scopeFor(owner) : null;
}

/**
 * Fills a smart playlist from its rules, in its owner's scope, replacing what
 * it held in one transaction. Nothing is written (and the playlist's changed
 * date stays) when the tracks come out the same. A shuffled one keeps the
 * order its tracks already have unless `reshuffle` is set (see `smartOrder`).
 * Does nothing for a playlist without rules.
 */
export async function refreshSmartPlaylist(id: number, { reshuffle = false } = {}) {
  const [found] = await db.select({ ownerId: playlist.ownerId, rules: playlist.rules }).from(playlist).where(eq(playlist.id, id));
  if (!found?.rules) return;
  const scope = await ownerScope(found.ownerId);
  if (!scope) return;
  await db.transaction(async (tx) => {
    // One refresh of a playlist at a time, so two opening it at once can't both write its rows.
    const [row] = await tx.select({ rules: playlist.rules }).from(playlist).where(eq(playlist.id, id)).for("update");
    if (!row?.rules) return;
    const rules = row.rules;
    const current = await tx
      .select({ trackId: playlistTrack.trackId })
      .from(playlistTrack)
      .where(eq(playlistTrack.playlistId, id))
      .orderBy(playlistTrack.position);
    const next = await tx
      .select({ id: track.id })
      .from(track)
      .leftJoin(playlistTrack, and(eq(playlistTrack.playlistId, id), eq(playlistTrack.trackId, track.id)))
      .where(and(inScope(track.libraryId, scope), smartWhere(rules, found.ownerId)))
      .orderBy(...smartOrder(rules.sort, found.ownerId, reshuffle))
      .limit(rules.limit);
    const same = current.length === next.length && current.every((row, i) => row.trackId === next[i]!.id);
    if (!same) await setPlaylistTracks(tx, id, next.map((row) => row.id));
  });
}

/** Fills every smart playlist again, shuffled ones dealt afresh. Runs after scans, which change what rules match. */
export async function refreshSmartPlaylists() {
  const rows = await db.select({ id: playlist.id }).from(playlist).where(isNotNull(playlist.rules));
  for (const row of rows) {
    await refreshSmartPlaylist(row.id, { reshuffle: true }).catch((error: unknown) => console.error(`[smart] playlist ${row.id} failed:`, error));
  }
}

/** How many tracks in a scope meet `rules`, before the limit: the count shown while rules are being built. */
export async function countSmartMatches(scope: Scope, rules: SmartRules) {
  const [row] = await db
    .select({ total: count() })
    .from(track)
    .where(and(inScope(track.libraryId, scope), smartWhere(rules, scope.user.id)));
  return row?.total ?? 0;
}

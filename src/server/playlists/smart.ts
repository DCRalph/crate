import "server-only";
import { and, count, eq, isNotNull, sql } from "drizzle-orm";

import type { SmartRules } from "~/lib/smart-rules";
import { inScope, scopeFor, type Scope } from "~/server/access";
import { db } from "~/server/db";
import { playlist, playlistTrack, track } from "~/server/db/app-schema";
import { user } from "~/server/db/schema";
import { loadAudiences, snapshot } from "~/server/library/queries";
import { setPlaylistTracks, type Tx } from "./folder-rules";
import { canListen } from "./resolve-audience";
import { smartOrder, smartWhere } from "./smart-sql";

// Smart playlists are filled from their rules into `playlistTrack`, like any
// other playlist, so every reader (the website, the app, Subsonic, covers,
// counts) works on them unchanged. They are filled again when their rules
// are saved, after each scan, and whenever someone who can see one opens it,
// so rules about plays keep up.

/** The scope a playlist's rules are worked out in: its owner's libraries, as if the owner were asking. */
export async function ownerScope(ownerId: string): Promise<Scope> {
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
  // A playlist goes with its owner, so one whose owner is gone is mid-delete.
  if (!owner) throw new Error(`No user ${ownerId}.`);
  return scopeFor(owner);
}

/**
 * Fills a smart playlist from `rules` in `scope` (its owner's), inside the
 * caller's transaction, so the tracks commit together with whatever else it
 * writes (the playlist itself, or its new rules). The caller holds the
 * playlist's row (by creating, updating or locking it). Nothing is written
 * when the tracks come out the same. A shuffled one keeps the order its
 * tracks already have unless `reshuffle` is set (see `smartOrder`).
 */
export async function fillSmartPlaylist(tx: Tx, id: number, rules: SmartRules, scope: Scope, reshuffle: boolean) {
  const current = await tx
    .select({ trackId: playlistTrack.trackId })
    .from(playlistTrack)
    .where(eq(playlistTrack.playlistId, id))
    .orderBy(playlistTrack.position);
  const next = await tx
    .select({ id: track.id })
    .from(track)
    .leftJoin(playlistTrack, and(eq(playlistTrack.playlistId, id), eq(playlistTrack.trackId, track.id)))
    .where(and(inScope(track.libraryId, scope), smartWhere(rules, scope.user.id)))
    .orderBy(...smartOrder(rules.sort, scope.user.id, reshuffle))
    .limit(rules.limit);
  const same = current.length === next.length && current.every((row, i) => row.trackId === next[i]!.id);
  if (!same) await setPlaylistTracks(tx, id, next.map((row) => row.id));
}

/** Fills a smart playlist again from its saved rules, one refresh of it at a time. Does nothing for a playlist without rules. */
export async function refreshSmartPlaylist(id: number, { reshuffle = false } = {}) {
  const [found] = await db.select({ ownerId: playlist.ownerId, rules: playlist.rules }).from(playlist).where(eq(playlist.id, id));
  if (!found?.rules) return;
  const scope = await ownerScope(found.ownerId);
  await db.transaction(async (tx) => {
    // Two people opening it at once wait for each other rather than both writing its rows.
    const [row] = await tx.select({ rules: playlist.rules }).from(playlist).where(eq(playlist.id, id)).for("update");
    if (row?.rules) await fillSmartPlaylist(tx, id, row.rules, scope, reshuffle);
  });
}

/**
 * Brings a smart playlist up to date before `scope` reads it, when `scope`
 * is among who can listen (its own setting or its folders'). Someone else
 * can't make it run or write. It goes by who can listen alone, not by what
 * tracks `scope` can reach in it now, so one that has emptied for a listener
 * fills again for them once tracks meet its rules. The read after it still
 * shows only what `scope` can see.
 */
export async function refreshBeforeReading(scope: Scope, id: number) {
  // The row and the folders it follows are read in one snapshot, so a move and a re-share landing between them can't let someone in.
  const allowed = await snapshot(async (tx) => {
    const [row] = await tx
      .select({ ownerId: playlist.ownerId, folderId: playlist.folderId, ruleId: playlist.ruleId, audience: playlist.audience, smart: sql<boolean>`${playlist.rules} is not null` })
      .from(playlist)
      .where(eq(playlist.id, id));
    if (!row?.smart) return false;
    // A folder rule never makes a smart playlist, so its own setting is all there is besides its folders'.
    const audience = (await loadAudiences(tx)).playlist({ folderId: row.folderId, ruleId: row.ruleId, audience: row.audience });
    return canListen(audience, row.ownerId, { id: scope.user.id, isAdmin: scope.isAdmin });
  });
  if (allowed) await refreshSmartPlaylist(id);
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

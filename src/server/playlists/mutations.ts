import "server-only";
import { asc, eq } from "drizzle-orm";

import { sameAudience, type Audience } from "~/lib/audience";
import type { SmartRules } from "~/lib/smart-rules";
import type { Scope } from "~/server/access";
import type { ActivityOrigin } from "~/server/activity";
import { db } from "~/server/db";
import { playlist, playlistTrack } from "~/server/db/app-schema";
import { canEditPlaylist, getPlaylist, listPlaylists, loadAudiences, visibleTrackIds } from "~/server/library/queries";
import { logMove, logNewAudience, placeName, settleAudience } from "./audience";
import { setPlaylistTracks } from "./folder-rules";
import { forgetUpload } from "./covers";
import { assertPlace } from "./folders";
import { fillSmartPlaylist, ownerScope } from "./smart";

// Playlist writes, shared by the web API and the Subsonic API.

const messages = {
  not_found: "Playlist not found.",
  read_only: "This playlist can't be edited.",
  changed: "The playlist changed. Try again.",
  smart: "A smart playlist's tracks come from its rules. Change the rules instead.",
  not_smart: "Only a smart playlist has rules.",
};

/**
 * Thrown when a playlist isn't there (or isn't visible), can't be edited by
 * this user, or is asked for a change its kind doesn't take: tracks by hand
 * on a smart playlist, rules on any other.
 */
export class PlaylistError extends Error {
  constructor(public reason: keyof typeof messages) {
    super(messages[reason]);
  }
}

async function editable(scope: Scope, id: number) {
  // Looked up through the same listing people browse, so "not found" means the same thing everywhere.
  const [row] = await listPlaylists(scope, eq(playlist.id, id));
  if (!row) throw new PlaylistError("not_found");
  if (!canEditPlaylist(scope, row)) throw new PlaylistError("read_only");
  return row;
}

/**
 * Makes a playlist for this user, optionally in one of their folders and
 * already holding tracks, or, given `rules`, a smart playlist filled from
 * them (any `trackIds` are then ignored). Without an `audience` of its own it
 * follows its folder. One it is given is saved with the row, so nobody else
 * ever sees it without it, and logged.
 */
export async function createPlaylist(
  scope: Scope,
  input: { name: string; trackIds?: number[]; comment?: string; folderId?: number | null; audience?: Audience | null; rules?: SmartRules | null },
  from: ActivityOrigin = {},
) {
  await assertPlace(scope.user.id, input.folderId ?? null);
  const rules = input.rules ?? null;
  const [trackIds, own] = await Promise.all([
    visibleTrackIds(scope, rules ? [] : (input.trackIds ?? [])),
    settleAudience(input.audience ?? null, scope.user.id),
  ]);
  const id = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(playlist)
      .values({
        name: input.name,
        ownerId: scope.user.id,
        comment: input.comment || null,
        folderId: input.folderId ?? null,
        audience: own.audience,
        rules,
      })
      .returning({ id: playlist.id });
    // A smart one is filled in the same transaction, so a playlist is never made without its tracks.
    if (rules) await fillSmartPlaylist(tx, created!.id, rules, scope, true);
    else await setPlaylistTracks(tx, created!.id, trackIds);
    return created!.id;
  });
  await logNewAudience(scope, { type: "playlist", id }, input.name, own, from);
  return id;
}

/**
 * Changes a playlist's details, its folder and its tracks. `removeIndexes` are
 * positions in the list as this user sees it (tracks they can't reach are
 * skipped when counting), removed before `addTrackIds` are appended.
 * `trackIds` replaces the visible tracks outright. Tracks the user can't see
 * are always left in place. `expect` names the track the caller believes is
 * at a position, and `was` all the tracks they believe it has; if the list has
 * moved on since they looked, nothing is changed. Who can listen is
 * `setAudience`'s, since it is logged and allowed on playlists from disk too,
 * but a move that changes it is logged here.
 */
export async function updatePlaylist(
  scope: Scope,
  id: number,
  change: {
    name?: string;
    comment?: string;
    folderId?: number | null;
    trackIds?: number[];
    addTrackIds?: number[];
    removeIndexes?: number[];
    expect?: { index: number; trackId: number };
    was?: number[];
  },
  from: ActivityOrigin = {},
) {
  const row = await editable(scope, id);
  if (row.rules && (change.trackIds || change.addTrackIds?.length || change.removeIndexes?.length)) throw new PlaylistError("smart");
  const to = change.folderId;
  if (to !== undefined) await assertPlace(row.ownerId, to);
  // Following its folder, a playlist moved to another can gain or lose listeners.
  const move =
    to === undefined || to === row.folderId ? null : { to, now: (await loadAudiences()).playlist({ folderId: to, ruleId: row.ruleId, audience: row.ownAudience }) };
  const adding = await visibleTrackIds(scope, change.trackIds ?? change.addTrackIds ?? []);

  await db.transaction(async (tx) => {
    const details = { name: change.name, comment: change.comment, folderId: change.folderId };
    if (Object.values(details).some((value) => value !== undefined)) {
      await tx.update(playlist).set({ ...details, updatedAt: new Date() }).where(eq(playlist.id, id));
    }
    if (!change.trackIds && !change.addTrackIds?.length && !change.removeIndexes?.length) return;

    const current = (
      await tx
        .select({ trackId: playlistTrack.trackId })
        .from(playlistTrack)
        .where(eq(playlistTrack.playlistId, id))
        .orderBy(asc(playlistTrack.position))
    ).map((row) => row.trackId);
    const visible = new Set(await visibleTrackIds(scope, current));
    if (change.was) {
      const seen = current.filter((trackId) => visible.has(trackId));
      if (seen.length !== change.was.length || seen.some((trackId, index) => trackId !== change.was?.[index])) throw new PlaylistError("changed");
    }
    const remove = new Set(change.removeIndexes);

    let seen = 0;
    const kept = current.filter((trackId) => {
      if (!visible.has(trackId)) return true;
      const index = seen++;
      if (change.expect?.index === index && change.expect.trackId !== trackId) throw new PlaylistError("changed");
      return change.trackIds ? false : !remove.has(index);
    });
    if (change.expect && change.expect.index >= seen) throw new PlaylistError("changed");
    await setPlaylistTracks(tx, id, [...kept, ...adding]);
  });

  if (move && !sameAudience(row.audience, move.now)) {
    const moved = `from ${await placeName(row.folderId)} to ${await placeName(move.to)}`;
    await logMove(scope, { type: "playlist", id }, row, { moved, was: row.audience, now: move.now }, from);
  }
}

/**
 * Replaces a smart playlist's rules and fills it from them again, shuffled
 * afresh, in one transaction, so the rules and the tracks never disagree.
 */
export async function setSmartRules(scope: Scope, id: number, rules: SmartRules) {
  const row = await editable(scope, id);
  if (!row.rules) throw new PlaylistError("not_smart");
  const owner = await ownerScope(row.ownerId);
  await db.transaction(async (tx) => {
    await tx.update(playlist).set({ rules, updatedAt: new Date() }).where(eq(playlist.id, id));
    await fillSmartPlaylist(tx, id, rules, owner, true);
  });
}

/**
 * The scope rules are built in: the caller's for a new playlist, and for a
 * saved one (which the caller must be able to edit) its owner's, since that
 * is the scope saving fills it in. So an admin building someone else's rules
 * sees what they will match.
 */
export async function smartRulesScope(scope: Scope, id?: number) {
  if (id === undefined) return scope;
  const row = await editable(scope, id);
  return row.ownerId === scope.user.id ? scope : ownerScope(row.ownerId);
}

/** Refuses a change to a smart playlist's tracks before anything else about it is changed. */
export async function assertTracksEditable(scope: Scope, id: number) {
  const row = await editable(scope, id);
  if (row.rules) throw new PlaylistError("smart");
}

/**
 * Copies a playlist the scope can see into one of its own, with the tracks it
 * can reach. This is how a playlist that follows the disk becomes one to edit,
 * and how a smart playlist's tracks are kept as they are now.
 */
export async function duplicatePlaylist(scope: Scope, id: number) {
  const found = await getPlaylist(scope, id);
  if (!found) throw new PlaylistError("not_found");
  return createPlaylist(scope, {
    name: `${found.name} copy`,
    comment: found.comment ?? undefined,
    trackIds: found.tracks.map((row) => row.id),
  });
}

export async function deletePlaylist(scope: Scope, id: number) {
  const row = await editable(scope, id);
  await db.delete(playlist).where(eq(playlist.id, id));
  await forgetUpload(row.coverUpload);
}

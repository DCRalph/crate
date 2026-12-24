/**
 * A saved queue as the person can see it now: the tracks in `visible`, and
 * where in them the one playing is. That is `index` when the queue was saved
 * with one, since a track can be in it twice, otherwise the first of
 * `currentId`. When the one playing is gone, the one after it takes its place,
 * from its start.
 */
export function placeInQueue(
  saved: { trackIds: number[]; currentId: number | null; currentIndex: number | null; positionMs: number },
  visible: ReadonlySet<number>,
) {
  const trackIds = saved.trackIds.filter((id) => visible.has(id));
  const at = saved.currentIndex ?? (saved.currentId === null ? -1 : saved.trackIds.indexOf(saved.currentId));
  if (at < 0) return { trackIds, currentIndex: null, positionMs: saved.positionMs };
  const before = saved.trackIds.slice(0, at).filter((id) => visible.has(id)).length;
  const stillThere = visible.has(saved.trackIds[at]!);
  return { trackIds, currentIndex: trackIds.length ? Math.min(before, trackIds.length - 1) : null, positionMs: stillThere ? saved.positionMs : 0 };
}

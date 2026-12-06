// Browsing by genre and decade: how genre tags are folded together and years
// put in decades. Shared by the queries, the Browse page and the Albums filters.

/**
 * What a genre is matched by: its tag lowercased, with hyphens, underscores and
 * runs of spaces as one space, so "Hip-Hop", "hip hop" and "HIP  HOP" are one
 * genre. Empty for a tag with nothing in it.
 */
export const genreKey = (tag: string) =>
  tag
    .toLowerCase()
    .replace(/[\s_-]+/g, " ")
    .trim();

/** One genre as Browse shows it: the spelling its tracks use most, and what it holds. */
export type Genre = { key: string; name: string; albumCount: number; trackCount: number };

/**
 * Folds genre tags into genres, from one row per tag and album (with that
 * album's tracks under the tag). An album counts once for a genre however many
 * of its spellings it uses. Biggest first, by albums then tracks, then by name.
 */
export function groupGenres(rows: { genre: string; albumId: number; tracks: number }[]): Genre[] {
  const genres = new Map<string, { albums: Set<number>; tracks: number; spellings: Map<string, number> }>();
  for (const row of rows) {
    const key = genreKey(row.genre);
    if (!key) continue;
    const genre = genres.get(key) ?? { albums: new Set(), tracks: 0, spellings: new Map() };
    genre.albums.add(row.albumId);
    genre.tracks += row.tracks;
    const spelling = row.genre.trim().replace(/\s+/g, " ");
    genre.spellings.set(spelling, (genre.spellings.get(spelling) ?? 0) + row.tracks);
    genres.set(key, genre);
  }
  return [...genres]
    .map(([key, genre]) => ({
      key,
      // Most tracks wins; a tie goes to the first in alphabetical order, so the name never flips between reads.
      name: [...genre.spellings].sort(([a, x], [b, y]) => y - x || a.localeCompare(b))[0]![0],
      albumCount: genre.albums.size,
      trackCount: genre.tracks,
    }))
    .sort((a, b) => b.albumCount - a.albumCount || b.trackCount - a.trackCount || a.name.localeCompare(b.name));
}

/** The first year anything was recorded, near enough. A tag with an earlier year is a typo or a composition date. */
export const firstRecording = 1850;

/** The decade a year falls in (1997 is 1990), or null for a year no record was made in (0, 97, 1213, next century). */
export function decadeOf(year: number | null, now = new Date()) {
  if (year === null || !Number.isInteger(year) || year < firstRecording || year > now.getFullYear() + 1) return null;
  return Math.floor(year / 10) * 10;
}

/** Decades with how many albums each holds, oldest first, from album counts per year. Years outside any decade are left out. */
export function groupDecades(rows: { year: number | null; albums: number }[]) {
  const decades = new Map<number, number>();
  for (const row of rows) {
    const decade = decadeOf(row.year);
    if (decade !== null) decades.set(decade, (decades.get(decade) ?? 0) + row.albums);
  }
  return [...decades].map(([decade, albumCount]) => ({ decade, albumCount })).sort((a, b) => a.decade - b.decade);
}

/** "1990s". */
export const decadeName = (decade: number) => `${decade}s`;

/** "90s", for the Albums page's decade keys. */
export const shortDecadeName = (decade: number) => `${String(decade % 100).padStart(2, "0")}s`;

/** The decade an address names (?decade=1990), or null when it names none. */
export function decadeFrom(value: string | null) {
  const decade = value === null ? null : decadeOf(Number(value));
  return decade !== null && decade === Number(value) ? decade : null;
}

/** A genre (any spelling of it), a decade (its first year), or both. */
export type BrowseFilter = { genre?: string; decade?: number };

/** The Albums page showing a genre, a decade or both, keeping `sort` when it isn't the default. */
export function albumsHref({ genre, decade }: BrowseFilter, sort?: string) {
  const params = new URLSearchParams();
  if (sort) params.set("sort", sort);
  if (genre !== undefined) params.set("genre", genre);
  if (decade !== undefined) params.set("decade", String(decade));
  const query = params.toString();
  return query ? `/albums?${query}` : "/albums";
}

/** What the queue says it was played from, the same from Browse and from the Albums page, so either one's key lights. */
export const browseFrom = ({ genre, decade }: BrowseFilter) => `browse:${genre === undefined ? "" : genreKey(genre)}:${decade ?? ""}`;

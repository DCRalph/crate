// Letters NFD leaves whole, and "$" for the names that use it as an s, as the server's search reads them.
const plain: Record<string, string> = { ø: "o", ł: "l", đ: "d", ı: "i", $: "s" };

/**
 * Text as a find compares it, the way the server's search does: lower case,
 * accents and punctuation gone, single spaces. So "rufus" finds RÜFÜS DU SOL,
 * "amc" finds A.M.C and "asap" finds A$AP Rocky.
 */
export const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[øłđı$]/g, (letter) => plain[letter] ?? letter)
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim();

/**
 * A matcher for what someone typed: every word has to appear somewhere in
 * the fields given, though not all in one. Nothing typed matches everything.
 */
export function finder(query: string) {
  const words = fold(query).split(" ").filter(Boolean);
  return (...fields: (string | null | undefined)[]) => {
    if (!words.length) return true;
    const haystack = fold(fields.filter(Boolean).join(" "));
    return words.every((word) => haystack.includes(word));
  };
}

/**
 * The tracks in a list that match a find, each with its place in the whole
 * list, so a row keeps the number it has without the find.
 */
export function findTracks<T extends { title: string; artistName: string; albumName: string }>(tracks: T[], query: string) {
  const matches = finder(query);
  return tracks.flatMap((track, index) => (matches(track.title, track.artistName, track.albumName) ? [{ track, index }] : []));
}

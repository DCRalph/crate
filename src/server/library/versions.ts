// Telling versions of one song apart from different songs, by title. Pure: the
// queries feed it rows and it groups them.

/**
 * Words a version label can be made of and still be the same song: "Extended
 * Mix", "Radio Edit", "Clean", "Dirty Intro", "Instrumental". A label with any
 * other word in it ("Kaden Remix", "VIP", "Bootleg", "Flip", "Dub", "Skrillex
 * Edit") makes a different song, as does a credit to another producer.
 */
const versionWords = new Set([
  "extended",
  "original",
  "radio",
  "club",
  "main",
  "album",
  "single",
  "short",
  "long",
  "clean",
  "dirty",
  "explicit",
  "instrumental",
  "inst",
  "acapella",
  "intro",
  "outro",
  "dj",
  "quick",
  "hit",
  "mix",
  "edit",
  "version",
  "cut",
  "vocal",
  "remaster",
  "remastered",
]);

/** Labels that are the song as it was first released, the same as having none. */
const originalLabels = new Set(["original", "original mix", "original version", "main mix"]);

/**
 * A guest in the title ("feat. B", "(ft. B)"): not part of what the song is.
 * Unbracketed, it runs to the next bracket or spaced dash, so the label after
 * it ("Titanium feat. Sia - Alesso Remix") stays.
 */
const guest = /\s*[([]\s*(?:feat\.?|ft\.?|featuring|with)\s+[^)\]]*[)\]]|\s+(?:feat\.?|ft\.?|featuring)\s+[^([]*?(?=\s+-\s|\s*[([]|$)/giu;

/**
 * A position left at the front by a download or a crate: "1. ", "02 - ", or a
 * zero-padded "02 " or DJ pool "053 ". A bare number is part of the title
 * ("99 Problems"), and so is one that is all there is.
 */
const position = /^(?:\d{1,3}\s*[-.]\s*(?!\d)|0\d{1,2}\s+)(?=\S)/u;

/** A bracketed part of a title, round or square. */
const bracketed = /\s*[([]([^()[\]]*)[)\]]/gu;

/** Lowercase words with accents and punctuation gone: how two spellings compare. */
const fold = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Whether a label keeps the song the same: every word in it is a version word (a year may ride along, but not alone). */
const keepsSong = (label: string) => {
  const words = fold(label).split(" ").filter(Boolean);
  return words.some((word) => versionWords.has(word)) && words.every((word) => versionWords.has(word) || /^(?:19|20)\d\d$/.test(word));
};

export type Version = {
  /** What the song is: the title folded, with its position, guests and version labels gone. */
  song: string;
  /** The version label as written ("Extended Mix", "Clean, Intro"), null for the original. */
  label: string | null;
  /** The label's words folded and sorted, "" for the original: two tracks with the same song and key are the same version. */
  labelKey: string;
};

/**
 * Splits a title into the song it is and the version of it. Labels in
 * brackets or after a spaced dash ("Saat - Extended Mix") come off when they
 * keep the song the same; a remix, VIP, bootleg, flip or dub stays in the song.
 *
 *     versionOf("053 Bass Cannon (Extended Mix)") // { song: "bass cannon", label: "Extended Mix", labelKey: "extended mix" }
 *     versionOf("Bass Cannon (Flux Pavilion VIP)") // { song: "bass cannon flux pavilion vip", label: null, labelKey: "" }
 */
export function versionOf(title: string): Version {
  const trimmed = title.trim();
  let rest = trimmed.replace(position, "").replace(guest, "") || trimmed;
  const labels: string[] = [];

  rest = rest.replace(bracketed, (part, inside: string) => {
    if (!keepsSong(inside)) return part;
    labels.push(inside.trim());
    return "";
  });
  // "Title - Extended Mix", and "Title - Kaden Remix - Radio Edit": labels come off the end one at a time.
  for (let dash = rest.lastIndexOf(" - "); dash > 0 && keepsSong(rest.slice(dash + 3)); dash = rest.lastIndexOf(" - ")) {
    labels.unshift(rest.slice(dash + 3).trim());
    rest = rest.slice(0, dash);
  }

  const song = fold(rest) || fold(trimmed);
  const shown = labels.filter((label) => !originalLabels.has(fold(label)));
  // Sorted and deduped, so "(Dirty Intro)" and "(Intro - Dirty)" are one version.
  const labelKey = [...new Set(fold(shown.join(" ")).split(" ").filter(Boolean))].sort().join(" ");
  return { song, label: shown.length ? shown.join(", ") : null, labelKey };
}

/** What grouping needs of a track: who it is by (the first credited artist), its title and its length. */
export type SongRow = { id: number; artistId: number; title: string; duration: number };

/** Tracks are the same recording when their lengths are this close, in seconds. */
export const sameLength = 2;

/** Titles an artist reuses for different tracks across albums, so they never make one song. */
const genericSongs = new Set(["intro", "outro", "interlude", "skit", "prelude", "untitled"]);

/**
 * The songs among `rows` that have more than one version: tracks by the same
 * first artist whose titles come to the same song. Generic titles ("Intro",
 * "Skit") are left out. Each group keeps the order the rows came in.
 */
export function songsOf<T extends SongRow>(rows: T[]): T[][] {
  const songs = Map.groupBy(rows, (row) => {
    const { song } = versionOf(row.title);
    // A generic title keys on the row itself, so it groups with nothing.
    return genericSongs.has(song) ? row : `${row.artistId}\0${song}`;
  });
  return [...songs.values()].filter((group) => group.length > 1);
}

/**
 * The copies among one song's versions: the same version (label) of the same
 * length, give or take `sameLength` seconds, such as one track as WAV in one
 * folder and MP3 in another. Only sets of two or more, each shortest first.
 */
export function copiesOf<T extends SongRow>(versions: T[]): T[][] {
  const sets: T[][] = [];
  for (const same of Map.groupBy(versions, (row) => versionOf(row.title).labelKey).values()) {
    // Lengths in order, cut wherever one is more than `sameLength` past the run's first, so runs don't chain.
    let run: T[] = [];
    for (const row of same.toSorted((a, b) => a.duration - b.duration)) {
      if (run.length && row.duration - run[0]!.duration > sameLength) {
        if (run.length > 1) sets.push(run);
        run = [];
      }
      run.push(row);
    }
    if (run.length > 1) sets.push(run);
  }
  return sets;
}

// Deciding whether a track found in an online catalogue is the track in the
// library. Pure: lookup.ts feeds it what each side says.
import { artistKey, splitCredit } from "./artists";
import { versionOf } from "./versions";

/** How far apart two lengths may be, in seconds, and still be one recording. */
export const lengthSlack = 3;

/** What the library knows of a track: everyone credited, its title, and its length in seconds. */
export type Ours = { artists: string[]; title: string; duration: number };
/** What a catalogue says of one of its tracks: its artist line ("Skrillex, Fred again.. & Flowdan"), title and length. */
export type Theirs = { artist: string; title: string; duration: number };

/**
 * Whether a catalogue track is this track. All three must hold:
 *  - one of the artists it credits is one of ours, however either spells it;
 *  - its title comes to the same song (`versionOf`): a guest or an "Extended
 *    Mix" aside, the words must agree, so a VIP, dub, bootleg, flip or edit
 *    never takes the original's details, nor the original a remix's;
 *  - it is as long, give or take `lengthSlack`, so a bootleg that kept the
 *    original's title, or a radio edit of an extended file, doesn't either.
 */
export function isMatch(ours: Ours, theirs: Theirs) {
  if (!ours.duration || Math.abs(ours.duration - theirs.duration) > lengthSlack) return false;
  const ourArtists = new Set(ours.artists.map(artistKey));
  // `splitCredit` leaves "&" whole, so every run of names it joins is tried: "Chase & Status & Bou" holds "Chase & Status" and "Bou".
  const theirArtists = splitCredit(theirs.artist).flatMap((name) => {
    const parts = name.split(/\s+&\s+/);
    return parts.flatMap((_, start) => parts.slice(start).map((__, end) => parts.slice(start, start + end + 1).join(" & ")));
  });
  if (!theirArtists.some((name) => ourArtists.has(artistKey(name)))) return false;
  return versionOf(ours.title).song === versionOf(theirs.title).song;
}

/** A release's name with what catalogues add to it gone: " - Single", " - EP", and anything bracketed. */
const releaseKey = (name: string) =>
  artistKey(
    name
      .replace(/\s+-\s+(?:single|ep)$/iu, "")
      .replace(/\s*[([][^()[\]]*[)\]]/gu, "")
      .trim() || name,
  );

/**
 * Whether a catalogue release is the album a track sits in, so its cover can
 * stand for the album: "Actual Life 3 (January 1 - September 9 2022)" is
 * "Actual Life 3", and "Baddadan (feat. IRah) - Single" is "Baddadan". A
 * folder of singles is named after none of them, so it keeps its own cover.
 */
export const sameRelease = (album: string, release: string) => releaseKey(album) === releaseKey(release);

import { expect, test } from "bun:test";

import type { Scope } from "~/server/access";
import type { TrackRow } from "~/server/library/queries";
import { mostPlayed, parseId, toMostPlayedPlaylist, toSong } from "./shapes";
import { SubsonicError } from "./respond";

const scope: Scope = {
  user: { id: "u1", name: "Sam", username: "sam", email: "sam@example.com", role: "user", maxBitRate: null },
  isAdmin: false,
  libraryIds: [1],
  downloadLibraryIds: new Set(),
  maxBitRate: null,
};

const row: TrackRow = {
  id: 1, title: "One", albumId: 7, albumName: "Night Drive", albumArtistName: "Alpha", artistId: 2, artistName: "Alpha",
  artists: [{ id: 2, name: "Alpha" }], trackNumber: 1, discNumber: null, year: null, genre: null, duration: 200, bitRate: 900, trackGain: null,
  albumGain: null, trackPeak: null, albumPeak: null, bpm: null, key: null, swing: null, size: 1, suffix: "flac", contentType: "audio/flac", relPath: "One.flac",
  libraryId: 1, createdAt: new Date(0), starredAt: null, rating: null,
};

test("a song says what the caller's bitrate cap will turn it into", () => {
  expect(toSong(scope, row)).not.toHaveProperty("transcodedSuffix");
  expect(toSong({ ...scope, maxBitRate: 192 }, row)).toMatchObject({ suffix: "flac", transcodedSuffix: "mp3", transcodedContentType: "audio/mpeg" });
  expect(toSong({ ...scope, maxBitRate: 192 }, { ...row, suffix: "mp3", bitRate: 128 })).not.toHaveProperty("transcodedSuffix");
});

test("a song shows its album's cover, unless it is by someone else", () => {
  expect(toSong(scope, row).coverArt).toBe("al-7");
  expect(toSong(scope, { ...row, albumArtistName: "Various Artists" }).coverArt).toBe("tr-1");
});

test("bit depth is the file's, and none for a lossy one", () => {
  const heard = (bits: number) => toSong(scope, row, { plays: null, lastPlayedAt: null, heard: { sampleRate: 44100, channels: 2, bits, cutoff: null } }).bitDepth;
  expect([14, 16, 20, 24, 32, 0].map(heard)).toEqual([16, 16, 24, 24, undefined, undefined]);
});

test("Most played's id is never a real playlist's", () => {
  expect(parseId("pl-12")).toEqual({ type: "playlist", id: 12 });
  expect(() => parseId(mostPlayed.id)).toThrow(SubsonicError);
});

test("Most played is read only, covered by its top track's album, and changed at the latest play", () => {
  const playlist = toMostPlayedPlaylist(scope, [
    { albumId: 7, duration: 200, lastPlayedAt: new Date("2026-11-01T10:00:00Z") },
    { albumId: 3, duration: 100, lastPlayedAt: new Date("2026-11-20T10:00:00Z") },
  ]);
  expect(playlist).toMatchObject({ id: mostPlayed.id, owner: "sam", songCount: 2, duration: 300, coverArt: "al-7", readonly: true });
  expect(playlist.changed).toBe("2026-11-20T10:00:00.000Z");
});

test("with no plays, Most played is listed empty and without a cover", () => {
  const playlist = toMostPlayedPlaylist(scope, []);
  expect(playlist).toMatchObject({ songCount: 0, duration: 0, coverArt: undefined });
  expect(Number.isNaN(Date.parse(playlist.changed))).toBe(false);
});

import { describe, expect, test } from "bun:test";

import { browseFrom, decadeFrom, decadeOf, genreKey, groupDecades, groupGenres, shortDecadeName } from "./browse";

describe("genres", () => {
  test("spellings that differ in case, hyphens or spacing are one genre", () => {
    expect(genreKey("Hip-Hop")).toBe("hip hop");
    expect(genreKey("  hip   hop ")).toBe("hip hop");
    expect(genreKey("Drum_and_Bass")).toBe("drum and bass");
    expect(genreKey("R&B")).toBe("r&b");
    expect(genreKey("  ")).toBe("");
  });

  test("an album counts once however many spellings it uses, and the most used spelling names the genre", () => {
    const genres = groupGenres([
      { genre: "Hip-Hop", albumId: 1, tracks: 3 },
      { genre: "hip hop", albumId: 1, tracks: 2 },
      { genre: "Hip Hop", albumId: 2, tracks: 9 },
      { genre: "Jazz", albumId: 3, tracks: 4 },
      { genre: " ", albumId: 4, tracks: 1 },
    ]);
    expect(genres).toEqual([
      { key: "hip hop", name: "Hip Hop", albumCount: 2, trackCount: 14 },
      { key: "jazz", name: "Jazz", albumCount: 1, trackCount: 4 },
    ]);
  });

  test("the biggest come first, then by tracks, then by name", () => {
    const names = groupGenres([
      { genre: "Soul", albumId: 1, tracks: 1 },
      { genre: "Folk", albumId: 2, tracks: 1 },
      { genre: "Rock", albumId: 3, tracks: 5 },
      { genre: "Ambient", albumId: 4, tracks: 1 },
      { genre: "Ambient", albumId: 5, tracks: 1 },
    ]).map((genre) => genre.name);
    expect(names).toEqual(["Ambient", "Rock", "Folk", "Soul"]);
  });
});

describe("decades", () => {
  test("a year falls in its decade, and a year no record was made in falls in none", () => {
    expect(decadeOf(1997)).toBe(1990);
    expect(decadeOf(2020)).toBe(2020);
    expect(decadeOf(null)).toBeNull();
    expect(decadeOf(0)).toBeNull();
    expect(decadeOf(97)).toBeNull();
    expect(decadeOf(1213)).toBeNull();
    expect(decadeOf(2104, new Date("2026-12-07"))).toBeNull();
  });

  test("albums are added up by decade, oldest first", () => {
    expect(
      groupDecades([
        { year: 2004, albums: 2 },
        { year: 1971, albums: 1 },
        { year: 2009, albums: 3 },
        { year: 0, albums: 7 },
        { year: null, albums: 4 },
      ]),
    ).toEqual([
      { decade: 1970, albumCount: 1 },
      { decade: 2000, albumCount: 5 },
    ]);
  });

  test("an address names a decade only by its first year", () => {
    expect(decadeFrom("1990")).toBe(1990);
    expect(decadeFrom("1997")).toBeNull();
    expect(decadeFrom("nineties")).toBeNull();
    expect(decadeFrom(null)).toBeNull();
  });

  test("short names keep two digits", () => {
    expect(shortDecadeName(1990)).toBe("90s");
    expect(shortDecadeName(2000)).toBe("00s");
  });
});

test("a genre played from Browse or from Albums under another spelling is the same list", () => {
  expect(browseFrom({ genre: "Hip-Hop" })).toBe(browseFrom({ genre: "hip hop" }));
  expect(browseFrom({ genre: "Jazz", decade: 1960 })).not.toBe(browseFrom({ genre: "Jazz" }));
});

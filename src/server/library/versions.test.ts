import { describe, expect, test } from "bun:test";

import { copiesOf, songsOf, versionOf } from "./versions";

describe("versionOf", () => {
  test("version labels that keep the song come off", () => {
    expect(versionOf("Bass Cannon (Extended Mix)")).toEqual({ song: "bass cannon", label: "Extended Mix", labelKey: "extended mix" });
    expect(versionOf("Blessings [Radio Edit]").label).toBe("Radio Edit");
    expect(versionOf("Blessings (Clean)").song).toBe("blessings");
    expect(versionOf("Blessings (Dirty) [Intro]")).toMatchObject({ song: "blessings", label: "Dirty, Intro" });
    expect(versionOf("Get Low (Instrumental)").song).toBe("get low");
    expect(versionOf("Turn Down for What (Club Mix)").song).toBe("turn down for what");
    expect(versionOf("Levels - Radio Edit")).toMatchObject({ song: "levels", label: "Radio Edit" });
  });

  test("an original mix is the original", () => {
    expect(versionOf("Saat (Original Mix)")).toEqual({ song: "saat", label: null, labelKey: "" });
    expect(versionOf("Saat")).toEqual({ song: "saat", label: null, labelKey: "" });
  });

  test("a remix, VIP, bootleg, flip or dub is a song of its own", () => {
    const songs = [
      "Bass Cannon",
      "Bass Cannon (Flux Pavilion VIP)",
      "Bass Cannon (VIP)",
      "Bass Cannon (Kaden Remix)",
      "Bass Cannon (Darby Bootleg)",
      "Bass Cannon (Sam Flip)",
      "Bass Cannon (Dub)",
      "Bass Cannon (Skrillex Edit)",
    ].map((title) => versionOf(title).song);
    expect(new Set(songs).size).toBe(songs.length);
  });

  test("a remix keeps its own versions", () => {
    expect(versionOf("Saat (Kaden Remix) [Extended Mix]")).toMatchObject({ song: "saat kaden remix", label: "Extended Mix" });
    expect(versionOf("Saat - Kaden Remix - Radio Edit")).toMatchObject({ song: "saat kaden remix", label: "Radio Edit" });
  });

  test("leading positions come off, numbers that are the title stay", () => {
    expect(versionOf("053 Saat").song).toBe("saat");
    expect(versionOf("1. Saat").song).toBe("saat");
    expect(versionOf("02 - Saat (Extended Mix)").song).toBe("saat");
    expect(versionOf("053 Impérieux - Saat").song).toBe("imperieux saat");
    expect(versionOf("1999").song).toBe("1999");
    expect(versionOf("22").song).toBe("22");
    expect(versionOf("99 Problems").song).toBe("99 problems");
    expect(versionOf("1.5 Degrees").song).toBe("1 5 degrees");
  });

  test("a year alone in brackets is not a version", () => {
    expect(versionOf("Song (2019)")).toEqual({ song: "song 2019", label: null, labelKey: "" });
    expect(versionOf("Song (2019 Remaster)").label).toBe("2019 Remaster");
  });

  test("the same label words in another order are the same version", () => {
    expect(versionOf("Blessings (Intro - Dirty)").labelKey).toBe(versionOf("Blessings (Dirty Intro)").labelKey);
  });

  test("guests, case and accents don't make another song", () => {
    expect(versionOf("Impérieux feat. Darby (Radio Edit)").song).toBe(versionOf("IMPERIEUX").song);
    expect(versionOf("Blessings (feat. Chance the Rapper)").song).toBe("blessings");
  });

  test("a bare feat. stops at a spaced dash, keeping the label after it", () => {
    expect(versionOf("Titanium feat. Sia - Alesso Remix")).toMatchObject({ song: "titanium alesso remix", label: null });
    expect(versionOf("Levels feat. Etta James - Radio Edit")).toMatchObject({ song: "levels", label: "Radio Edit" });
  });
});

const row = (id: number, title: string, duration: number, artistId = 1) => ({ id, artistId, title, duration });

describe("songsOf", () => {
  test("groups versions by first artist and song, leaving songs with one version out", () => {
    const groups = songsOf([
      row(1, "Bass Cannon", 220),
      row(2, "Bass Cannon (Extended Mix)", 300),
      row(3, "Bass Cannon (Flux Pavilion VIP)", 240),
      row(4, "Bass Cannon", 220, 2),
      row(5, "02 Bass Cannon (Radio Edit)", 180),
    ]);
    expect(groups.map((group) => group.map((track) => track.id))).toEqual([[1, 2, 5]]);
  });

  test("generic titles don't make one song across an artist's albums", () => {
    expect(songsOf([row(1, "Intro", 60), row(2, "Intro", 90), row(3, "Skit", 30), row(4, "02 - Skit", 40)])).toEqual([]);
  });
});

describe("copiesOf", () => {
  test("the same version within two seconds is a copy", () => {
    const sets = copiesOf([
      row(1, "Saat", 301),
      row(2, "053 Saat", 300),
      row(3, "Saat (Original Mix)", 302),
      row(4, "Saat (Radio Edit)", 300),
      row(5, "Saat", 420),
    ]);
    expect(sets.map((set) => set.map((track) => track.id))).toEqual([[2, 1, 3]]);
  });

  test("lengths that creep two seconds at a time don't chain into one set", () => {
    const sets = copiesOf([row(1, "Saat", 300), row(2, "Saat", 302), row(3, "Saat", 304), row(4, "Saat", 306)]);
    expect(sets.map((set) => set.map((track) => track.id))).toEqual([[1, 2], [3, 4]]);
  });
});

import { describe, expect, test } from "bun:test";

import { findTracks, finder, fold } from "./find";

describe("fold", () => {
  test("drops case, accents and punctuation", () => {
    expect(fold("RÜFÜS DU SOL")).toBe("rufus du sol");
    expect(fold("A.M.C")).toBe("amc");
    expect(fold("A$AP Rocky")).toBe("asap rocky");
    expect(fold("  Sigur   Rós ")).toBe("sigur ros");
    expect(fold("Mø")).toBe("mo");
  });
});

describe("finder", () => {
  test("every word has to appear, across the fields together", () => {
    const matches = finder("quiet room");
    expect(matches("Quiet Room", "Someone")).toBe(true);
    expect(matches("Harbour Lights", "The Quiet Fleet", "Room Tone")).toBe(true);
    expect(matches("Harbour Lights", "The Quiet Fleet")).toBe(false);
  });

  test("matches inside words, as typed so far", () => {
    expect(finder("qui")("Quietus")).toBe(true);
  });

  test("nothing typed, or only punctuation, matches everything", () => {
    expect(finder("")("anything")).toBe(true);
    expect(finder(" . ")("anything")).toBe(true);
  });

  test("missing fields are skipped", () => {
    expect(finder("low")(null, undefined, "Low Water")).toBe(true);
  });
});

describe("findTracks", () => {
  const tracks = [
    { title: "Harbour Lights", artistName: "The Quiet Fleet", albumName: "Shore" },
    { title: "Paper Moons", artistName: "Ida Krane", albumName: "Grey Market" },
    { title: "Quietus", artistName: "Ida Krane", albumName: "Kranes" },
  ];

  test("keeps each match's place in the whole list", () => {
    expect(findTracks(tracks, "quiet").map((row) => row.index)).toEqual([0, 2]);
  });

  test("matches on title, artist and album together", () => {
    expect(findTracks(tracks, "krane grey").map((row) => row.track.title)).toEqual(["Paper Moons"]);
  });

  test("nothing typed keeps every row", () => {
    expect(findTracks(tracks, "  ")).toHaveLength(3);
  });
});

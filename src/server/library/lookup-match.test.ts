import { expect, test } from "bun:test";

import { isMatch, sameRelease } from "./lookup-match";

const ours = (artists: string[], title: string, duration: number) => ({ artists, title, duration });

test("the same recording matches, however the catalogue credits and titles it", () => {
  expect(isMatch(ours(["Fred again.."], "Rumble", 225), { artist: "Skrillex, Fred again.. & Flowdan", title: "Rumble", duration: 226 })).toBe(true);
  expect(isMatch(ours(["Chase & Status"], "Baddadan", 209), { artist: "Chase & Status & Bou", title: "Baddadan (feat. IRah, Flowdan, Trigga & Takura)", duration: 208 })).toBe(true);
  expect(isMatch(ours(["Kettama"], "It Gets Better", 300), { artist: "KETTAMA", title: "It Gets Better", duration: 300 })).toBe(true);
  // A label that keeps the song, on either side, is fine when the lengths agree.
  expect(isMatch(ours(["Sammy Virji"], "If U Need It (Extended Mix)", 290), { artist: "Sammy Virji", title: "If U Need It - Extended Mix", duration: 291 })).toBe(true);
});

test("a VIP, dub, bootleg or other mix never takes the original's details", () => {
  expect(isMatch(ours(["Serum"], "Fly Paper VIP", 260), { artist: "Serum", title: "Fly Paper", duration: 260 })).toBe(false);
  expect(isMatch(ours(["Rihanna"], "Pon de Replay (OJ's Speed Garage Remix)", 240), { artist: "Rihanna", title: "Pon de Replay", duration: 246 })).toBe(false);
  expect(isMatch(ours(["Napes"], "Tokyo Drifting (Dub)", 230), { artist: "Napes", title: "Tokyo Drifting", duration: 230 })).toBe(false);
  expect(isMatch(ours(["Kettama"], "It Gets Better", 300), { artist: "KETTAMA", title: "It Gets Better (Forever Mix)", duration: 300 })).toBe(false);
});

test("another length or another artist is another track", () => {
  // A bootleg that kept the original's title.
  expect(isMatch(ours(["Napes"], "Tokyo Drifting", 301), { artist: "Napes", title: "Tokyo Drifting", duration: 230 })).toBe(false);
  expect(isMatch(ours(["Motiv"], "One More Day", 200), { artist: "Boyce Avenue", title: "One More Day", duration: 200 })).toBe(false);
  // Nothing to compare a length with.
  expect(isMatch(ours(["Napes"], "Tokyo Drifting", 0), { artist: "Napes", title: "Tokyo Drifting", duration: 0 })).toBe(false);
});

test("a release is the album when its name is, once catalogue additions are gone", () => {
  expect(sameRelease("Actual Life 3", "Actual Life 3 (January 1 - September 9 2022)")).toBe(true);
  expect(sameRelease("Baddadan", "Baddadan (feat. IRah, Flowdan, Trigga & Takura) - Single")).toBe(true);
  expect(sameRelease("Shooters Hill", "Shooters Hill - EP")).toBe(true);
  expect(sameRelease("Garage Bangers", "Tokyo Drifting - Single")).toBe(false);
});

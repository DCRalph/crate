import { expect, test } from "bun:test";

import { parseLyrics } from "./lyrics";

test("LRC gives each line its time, in order, with repeats, the offset and word times handled", () => {
  const text = "\uFEFF[ti:Song]\r\n[offset:250]\r\n[00:03.20][01:09.5]Chorus\r\n[00:02.10]<00:02.10>First <00:02.60>line\r\n[00:05]\r\n";
  expect(parseLyrics(text)).toEqual({
    synced: true,
    offset: 250,
    lines: [
      { start: 2100, value: "First line" },
      { start: 3200, value: "Chorus" },
      { start: 5000, value: "" },
      { start: 69_500, value: "Chorus" },
    ],
  });
});

test("text with no times is plain lines, gaps kept", () => {
  expect(parseLyrics("\nOne\n\n[Chorus]\nTwo\n")).toEqual({ synced: false, offset: 0, lines: [{ value: "One" }, { value: "" }, { value: "[Chorus]" }, { value: "Two" }] });
});

test("nothing to sing is no lyrics", () => {
  expect(parseLyrics(" \n ")).toBeNull();
});

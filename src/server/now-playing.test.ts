import { expect, test } from "bun:test";

import { heardEnough, notePlaying, noteStopped, noteStream, nowPlaying, type Timeline } from "./now-playing";

const minute = 60_000;
let people = 0;
/** A client nobody else uses, and what is listed for it. */
function someone() {
  const player = { userId: `u${++people}`, username: "someone", client: "App" };
  return { player, playing: (now: number) => nowPlaying(now).find((entry) => entry.userId === player.userId) };
}
const at = (positionMs: number, more: Partial<Timeline> = {}): Timeline => ({ state: "playing", positionMs, rate: 1, durationMs: 4 * minute, ...more });

test("a position moves on while playing, at its rate and never past the end, and stays put while paused", () => {
  const { player, playing } = someone();
  notePlaying(player, 1, at(10_000, { rate: 1.5 }), 0);
  expect(playing(20_000)?.timeline?.positionMs).toBe(40_000);
  expect(playing(10 * minute)?.timeline?.positionMs).toBe(4 * minute);
  notePlaying(player, 1, at(50_000, { state: "paused" }), 0);
  expect(playing(minute)?.timeline?.positionMs).toBe(50_000);
});

test("a client that says what it plays is believed over the streams it opens", () => {
  const { player, playing } = someone();
  noteStream(player, 1, 0);
  expect(playing(0)?.trackId).toBe(1);
  notePlaying(player, 2, at(0), 0);
  noteStream(player, 3, 1000);
  expect(playing(1000)?.trackId).toBe(2);
  // Naming the same track again without a position keeps the one it has.
  notePlaying(player, 2, undefined, 2000);
  expect(playing(3000)?.timeline?.positionMs).toBe(3000);
});

test("a stop that arrives after the next track has started leaves that one playing", () => {
  const { player, playing } = someone();
  notePlaying(player, 1, at(0), 0);
  notePlaying(player, 2, at(0, { state: "starting" }), 0);
  noteStopped(player, 1);
  expect(playing(0)?.trackId).toBe(2);
  noteStopped(player, 2);
  expect(playing(0)).toBeUndefined();
});

test("a client that goes quiet is dropped half an hour after its track should have ended", () => {
  const { player, playing } = someone();
  notePlaying(player, 1, at(minute), 0);
  expect(playing(32 * minute)).toBeDefined();
  expect(playing(33 * minute)).toBeUndefined();
});

test("a play counts from half way, or four minutes into a long track", () => {
  expect(heardEnough(59_000, 2 * minute)).toBe(false);
  expect(heardEnough(60_000, 2 * minute)).toBe(true);
  expect(heardEnough(4 * minute, 60 * minute)).toBe(true);
  expect(heardEnough(1000, 0)).toBe(false);
});

import { describe, expect, test } from "bun:test";

import type { WebTrack } from "~/server/api/routers/library";
import { carryOnOffer, type SavedQueue } from "./carry-on";

const track = (id: number) => ({ id, title: `Track ${id}` }) as WebTrack;
const tracks = [1, 2, 3].map(track);
const savedAt = new Date("2026-12-07T10:00:00Z");
const saved = (overrides: Partial<SavedQueue> = {}): SavedQueue => ({
  tracks,
  currentId: 2,
  currentIndex: 1,
  positionMs: 134_000,
  changedBy: "iPhone",
  changedAt: savedAt,
  ...overrides,
});
const before = savedAt.getTime() - 60_000;

describe("carryOnOffer", () => {
  test("offers a queue saved after this one was chosen, on its track and how far in", () => {
    expect(carryOnOffer(saved(), { queue: [], index: 0, queuedAt: before })).toEqual({ tracks, index: 1, seconds: 134, device: "iPhone" });
  });

  test("offers it when this browser has never chosen a queue", () => {
    expect(carryOnOffer(saved(), { queue: [], index: 0, queuedAt: null })).not.toBeNull();
  });

  test("not when this browser chose its queue after the save", () => {
    expect(carryOnOffer(saved(), { queue: [track(9)], index: 0, queuedAt: savedAt.getTime() + 1 })).toBeNull();
  });

  test("not when it is the queue already here, on the same track, however far in", () => {
    expect(carryOnOffer(saved(), { queue: tracks, index: 1, queuedAt: before })).toBeNull();
  });

  test("offers the same tracks on another track, or in another order", () => {
    expect(carryOnOffer(saved(), { queue: tracks, index: 0, queuedAt: before })).not.toBeNull();
    expect(carryOnOffer(saved(), { queue: [track(1), track(3), track(2)], index: 2, queuedAt: before })).not.toBeNull();
  });

  test("starts at the first track when the saved current track is gone", () => {
    expect(carryOnOffer(saved({ currentId: null, currentIndex: null }), { queue: [], index: 0, queuedAt: null })?.index).toBe(0);
  });

  test("nothing saved, nothing offered", () => {
    expect(carryOnOffer(null, { queue: [], index: 0, queuedAt: null })).toBeNull();
    expect(carryOnOffer(saved({ tracks: [] }), { queue: [], index: 0, queuedAt: null })).toBeNull();
  });
});

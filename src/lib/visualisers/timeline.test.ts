import { describe, expect, test } from "bun:test";

import type { Structure } from "~/lib/structure";
import { timeline } from "./timeline";

/** 64 beats at 120 BPM from 1 s, bars from beat 2, a drive then a drop on beat 34. */
const structure: Structure = {
  runs: { grid: "test", sections: "test" },
  bpm: 120,
  steady: true,
  confidence: 1,
  beats: Array.from({ length: 64 }, (_, i) => 1 + i * 0.5),
  bars: Array.from({ length: 16 }, (_, i) => 2 + i * 4).filter((i) => i < 64),
  sections: [
    { beat: 0, type: "drive", confidence: 0.9, energy: 0.3, stop: false },
    { beat: 34, type: "drop", confidence: 0.9, energy: 0.6, stop: false },
  ],
};

describe("timeline", () => {
  const line = timeline(structure, 34);

  test("places a moment in its beat, bar and section", () => {
    // Beat 35 is 0.5 s after the drop starts at 18 s: the second beat of bar 8.
    const moment = line.at(18.75);
    expect(moment.beat).toBe(35);
    expect(moment.beatPhase).toBeCloseTo(0.5);
    expect(moment.barBeat).toBe(1);
    expect(moment.bar).toBe(8);
    expect(moment.barPhase).toBeCloseTo(1.5 / 4);
    expect(moment.section?.type).toBe("drop");
    expect(moment.next).toBeNull();
  });

  test("counts beats before the first bar line as the end of a bar", () => {
    const moment = line.at(1.6);
    expect(moment.beat).toBe(1);
    expect(moment.barBeat).toBe(3);
    expect(moment.bar).toBe(0);
  });

  test("ends a section where the next starts", () => {
    expect(line.sections[0]).toMatchObject({ start: 1, end: 18 });
    expect(line.at(9.5).sectionPhase).toBeCloseTo(0.5);
    expect(line.at(9.5).next?.type).toBe("drop");
  });

  test("reads music without a beat as no beat", () => {
    expect(timeline({ ...structure, beats: [], bars: [], sections: [] }, 30).at(5)).toMatchObject({ beat: -1, section: null });
  });
});

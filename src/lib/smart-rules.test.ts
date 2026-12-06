import { expect, test } from "bun:test";

import { describeRules, emptyRules, smartRulesSchema } from "./smart-rules";

test("rules fill in their order and limit, and keep what they are given", () => {
  const rules = smartRulesSchema.parse({ bpm: { min: 124, max: 130 }, key: { kind: "mixesWith", key: "8A" }, plays: { kind: "never" } });
  expect(rules).toEqual({ bpm: { min: 124, max: 130 }, key: { kind: "mixesWith", key: "8A" }, plays: { kind: "never" }, sort: "random", limit: 200 });
  expect(smartRulesSchema.parse({})).toEqual(emptyRules);
});

test("rules that can't match anything sensible are refused", () => {
  const refused = (input: unknown) => !smartRulesSchema.safeParse(input).success;
  expect(refused({ bpm: {} })).toBe(true);
  expect(refused({ bpm: { min: 140, max: 120 } })).toBe(true);
  expect(refused({ key: { kind: "in", keys: [] } })).toBe(true);
  expect(refused({ key: { kind: "in", keys: ["13A"] } })).toBe(true);
  expect(refused({ key: { kind: "mixesWith", key: "Am" } })).toBe(true);
  expect(refused({ folder: { libraryId: 1, path: "" } })).toBe(true);
  expect(refused({ limit: 1001 })).toBe(true);
  expect(refused({ plays: { kind: "notWithin", days: 0 } })).toBe(true);
});

test("formats are kept as lower-case suffixes", () => {
  expect(smartRulesSchema.parse({ formats: ["FLAC", " mp3 "] }).formats).toEqual(["flac", "mp3"]);
});

test("the summary reads as one line, in the order the rules are built", () => {
  expect(describeRules(smartRulesSchema.parse({ bpm: { min: 124, max: 130 }, key: { kind: "mixesWith", key: "8A" }, plays: { kind: "never" } }))).toBe(
    "124 to 130 BPM, 8A and neighbours, never played",
  );
  expect(
    describeRules(
      smartRulesSchema.parse({
        bpm: { max: 100 },
        key: { kind: "in", keys: ["8A", "9A", "10B"] },
        genres: ["House", "Techno"],
        year: { min: 1990 },
        addedWithinDays: 30,
        plays: { kind: "notWithin", days: 1 },
        liked: true,
        folder: { libraryId: 1, path: "Sets/2025" },
        formats: ["flac"],
      }),
    ),
  ).toBe("Up to 100 BPM, 8A, 9A or 10B, House or Techno, 1990 and up, added in the last 30 days, not played in the last day, liked, in Sets/2025, FLAC");
  expect(describeRules(smartRulesSchema.parse({ bpm: { min: 128.5, max: 128.5 } }))).toBe("128.5 BPM");
  expect(describeRules(emptyRules)).toBe("Every track");
});

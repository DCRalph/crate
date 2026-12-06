import { expect, test } from "bun:test";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";

import { smartRulesSchema } from "~/lib/smart-rules";
import { smartOrder, smartWhere } from "./smart-sql";

const dialect = new PgDialect();
const now = new Date("2026-12-07T00:00:00Z");
const render = (input: unknown) => {
  const where = smartWhere(smartRulesSchema.parse(input), "owner-1", now);
  return where ? dialect.sqlToQuery(where) : null;
};

test("no rules is no condition", () => {
  expect(render({})).toBeNull();
});

test("a tempo range reaches as far as a tempo is rounded when shown", () => {
  const query = render({ bpm: { min: 124, max: 130 } })!;
  expect(query.params).toEqual([123.95, 130.05]);
  expect(query.sql).toContain(">=");
  expect(query.sql).toContain("<=");
});

test("mixing with a key matches the keys beside it on the wheel", () => {
  expect(render({ key: { kind: "mixesWith", key: "8A" } })!.params).toEqual(["8A", "7A", "9A", "8B"]);
  expect(render({ key: { kind: "in", keys: ["1B", "12B"] } })!.params).toEqual(["1B", "12B"]);
});

test("genres match any spelling, folded like genreKey", () => {
  const query = render({ genres: ["Hip-Hop", "hip hop", "Drum & Bass"] })!;
  expect(query.params).toEqual(["hip hop", "drum & bass"]);
  expect(query.sql).toContain("regexp_replace");
});

test("plays and likes are the owner's, and windows count back from now", () => {
  const never = render({ plays: { kind: "never" } })!;
  expect(never.sql).toContain("not exists");
  expect(never.params).toEqual(["owner-1"]);
  const lately = render({ plays: { kind: "notWithin", days: 30 } })!;
  expect(lately.params).toEqual(["owner-1", new Date("2026-11-07T00:00:00Z").toISOString()]);
  const liked = render({ liked: true })!;
  expect(liked.params).toEqual(["owner-1", "track"]);
  expect(liked.sql).toContain('"starred_at" is not null');
});

test("a folder is everything under it in its library, not a folder whose name starts the same", () => {
  expect(render({ folder: { libraryId: 3, path: "Sets/2025/" } })!.params).toEqual([3, "Sets/2025/"]);
});

test("every rule on at once is ANDed", () => {
  const query = render({ bpm: { min: 120 }, year: { min: 1990, max: 1999 }, addedWithinDays: 7, formats: ["flac"] })!;
  expect(query.sql.match(/ and /g)?.length).toBeGreaterThanOrEqual(4);
});

test("a shuffle keeps the tracks already in place unless it is dealt again", () => {
  const sql = (order: SQL[]) => order.map((part) => dialect.sqlToQuery(part).sql).join(", ");
  expect(sql(smartOrder("random", "owner-1", false))).toBe('"playlist_track"."position" asc nulls last, random()');
  expect(sql(smartOrder("random", "owner-1", true))).toBe("random()");
});

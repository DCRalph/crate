import { z } from "zod";

import { camelotKeys, formatBpm, type Camelot } from "./musical-key";

// A smart playlist is a set of rules, all of which a track must meet, kept on
// the playlist row. The website builds them, the server checks them with this
// same schema and fills the playlist from them (src/server/playlists/smart.ts).

/** A Camelot code, "8A". */
const camelot = z.custom<Camelot>((value) => camelotKeys.some((key) => key === value), "Not a Camelot key.");

/** A range with either end or both, where a given low end is no higher than a given high end. */
const range = (value: z.ZodNumber) =>
  z
    .object({ min: value.optional(), max: value.optional() })
    .refine((r) => r.min !== undefined || r.max !== undefined, "Give a low end, a high end or both.")
    .refine((r) => r.min === undefined || r.max === undefined || r.min <= r.max, "The low end is above the high end.");

const days = z.number().int().min(1).max(3650);

export const smartSorts = ["random", "bpm", "added", "title", "plays"] as const;
export type SmartSort = (typeof smartSorts)[number];

/** How each order reads in a picker. */
export const sortLabels: Record<SmartSort, string> = {
  random: "Shuffled",
  bpm: "Tempo, slowest first",
  added: "Newest added first",
  title: "Title",
  plays: "Most played first",
};

export const smartLimit = { default: 200, max: 1000 };

export const smartRulesSchema = z.object({
  bpm: range(z.number().min(1).max(999)).optional(),
  /** Any of these keys, or any key that mixes with one (`compatibleKeys`). */
  key: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("in"), keys: z.array(camelot).min(1, "Pick a key.").max(24) }),
      z.object({ kind: z.literal("mixesWith"), key: camelot }),
    ])
    .optional(),
  /** Genres as tags spell them; any spelling of each matches (see `genreKey`). */
  genres: z.array(z.string().trim().min(1).max(200)).min(1, "Pick a genre.").max(100).optional(),
  year: range(z.number().int().min(1000).max(2999)).optional(),
  addedWithinDays: days.optional(),
  /** The owner's plays: none ever, or none in the last `days`. */
  plays: z
    .discriminatedUnion("kind", [z.object({ kind: z.literal("never") }), z.object({ kind: z.literal("notWithin"), days })])
    .optional(),
  /** Only tracks the owner liked. */
  liked: z.literal(true).optional(),
  /** Tracks under a folder of one library, as the library's own path ("Sets/2025"). */
  folder: z.object({ libraryId: z.number().int().positive(), path: z.string().trim().min(1, "Pick a folder.").max(1000) }).optional(),
  /** File types, as their suffixes ("flac"). */
  formats: z.array(z.string().trim().toLowerCase().min(1).max(10)).min(1, "Pick a format.").max(20).optional(),
  sort: z.enum(smartSorts).default("random"),
  limit: z.number().int().min(1).max(smartLimit.max, `At most ${smartLimit.max} tracks.`).default(smartLimit.default),
});

export type SmartRules = z.infer<typeof smartRulesSchema>;

/** Rules a new smart playlist starts with: every track, shuffled. */
export const emptyRules: SmartRules = { sort: "random", limit: smartLimit.default };

/** "a, b or c". */
const either = (items: string[]) => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`);

const rangeText = (r: { min?: number; max?: number }, show: (n: number) => string) =>
  r.min !== undefined && r.max !== undefined
    ? r.min === r.max
      ? show(r.min)
      : `${show(r.min)} to ${show(r.max)}`
    : r.min !== undefined
      ? `${show(r.min)} and up`
      : `up to ${show(r.max ?? 0)}`;

const dayText = (n: number) => (n === 1 ? "day" : `${n} days`);

/**
 * The rules on one line, as the playlist page shows them: "124 to 130 BPM,
 * 8A and neighbours, never played". The order and limit are left out.
 */
export function describeRules(rules: SmartRules) {
  const parts = [
    rules.bpm && `${rangeText(rules.bpm, formatBpm)} BPM`,
    rules.key && (rules.key.kind === "mixesWith" ? `${rules.key.key} and neighbours` : either(rules.key.keys)),
    rules.genres && either(rules.genres),
    rules.year && rangeText(rules.year, String),
    rules.addedWithinDays && `added in the last ${dayText(rules.addedWithinDays)}`,
    rules.plays && (rules.plays.kind === "never" ? "never played" : `not played in the last ${dayText(rules.plays.days)}`),
    rules.liked && "liked",
    rules.folder && `in ${rules.folder.path}`,
    rules.formats && either(rules.formats.map((suffix) => suffix.toUpperCase())),
  ].filter((part) => typeof part === "string");
  const line = parts.join(", ") || "every track";
  return line.charAt(0).toUpperCase() + line.slice(1);
}

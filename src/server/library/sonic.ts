import { genreKey } from "~/lib/browse";
import type { Camelot } from "~/lib/musical-key";

// How alike two tracks sound, from what Crate knows of each: tempo, key, how
// much energy its sections have, and genre. Nothing here listens again.

/** What is known of a track's sound. `energy` is 0 to 1, from the section model. */
export type Sound = { id: number; bpm: number | null; key: Camelot | null; energy: number | null; genre: string | null };

/** How much each part counts towards 1. */
const weights = { bpm: 0.35, key: 0.2, energy: 0.2, genre: 0.25 };
/** Tempos this share apart, or more, are nothing alike. */
const tempoReach = 0.25;

/** 1 at the same tempo, half and double time included, down to 0 at `tempoReach`. */
function tempoLikeness(a: number, b: number) {
  const gap = Math.min(...[b, b * 2, b / 2].map((tempo) => Math.abs(tempo - a) / a));
  return Math.max(0, 1 - gap / tempoReach);
}

/** 1 for the same key, less for each step round the Camelot wheel or across it. */
function keyLikeness(a: Camelot, b: Camelot) {
  const steps = Math.abs(parseInt(a) - parseInt(b));
  return 1 - (Math.min(steps, 12 - steps) + (a.at(-1) === b.at(-1) ? 0 : 1)) / 7;
}

/**
 * How alike two tracks sound, 0 to 1. Only the same track is 1. A part that
 * isn't known of both counts for nothing, so tracks alike in all that is known
 * of them rank by how much that is.
 */
export function likeness(a: Sound, b: Sound) {
  if (a.id === b.id) return 1;
  const parts =
    (a.bpm && b.bpm ? weights.bpm * tempoLikeness(a.bpm, b.bpm) : 0) +
    (a.key && b.key ? weights.key * keyLikeness(a.key, b.key) : 0) +
    (a.energy !== null && b.energy !== null ? weights.energy * Math.max(0, 1 - 2 * Math.abs(a.energy - b.energy)) : 0) +
    (a.genre && b.genre && genreKey(a.genre) === genreKey(b.genre) ? weights.genre : 0);
  return Math.min(Math.round(parts * 1000) / 1000, 0.99);
}

export type SonicMatch = { id: number; similarity: number };

/** The tracks most like `from`, the most alike first. */
export function mostAlike(from: Sound, sounds: Sound[], count: number): SonicMatch[] {
  return sounds
    .filter((sound) => sound.id !== from.id)
    .map((sound) => ({ id: sound.id, similarity: likeness(from, sound) }))
    .filter((match) => match.similarity > 0)
    .sort((a, b) => b.similarity - a.similarity || a.id - b.id)
    .slice(0, count);
}

/**
 * A way from one track to another in at most `count` tracks, both ends
 * included. Each step is the track that best follows the last one while
 * leaning from the start towards the end as the path goes on.
 */
export function sonicPath(from: Sound, to: Sound, sounds: Sound[], count: number): SonicMatch[] {
  if (from.id === to.id) return [{ id: from.id, similarity: 1 }];
  const left = new Map(
    sounds
      .filter((sound) => sound.id !== from.id && sound.id !== to.id)
      .map((sound) => [sound.id, { sound, start: likeness(from, sound), end: likeness(sound, to) }] as const)
      .filter(([, { start, end }]) => start > 0 || end > 0),
  );
  const path: SonicMatch[] = [{ id: from.id, similarity: 1 }];
  let last = from;
  for (let step = 1; step < count - 1 && left.size; step++) {
    const along = step / (count - 1);
    let best: { sound: Sound; start: number; score: number } | undefined;
    for (const { sound, start, end } of left.values()) {
      const score = (1 - along) * start + along * end + likeness(last, sound);
      if (!best || score > best.score) best = { sound, start, score };
    }
    if (!best) break;
    path.push({ id: best.sound.id, similarity: best.start });
    left.delete(best.sound.id);
    last = best.sound;
  }
  return [...path, { id: to.id, similarity: likeness(from, to) }];
}

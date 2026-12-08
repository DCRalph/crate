import type { Section, Structure } from "~/lib/structure";

/** Bars in a phrase: the unit DJ music changes on. */
export const barsPerPhrase = 8;

/** A section placed in time: where it starts and ends in seconds, and its place in the track's list. */
export type PlacedSection = Section & { index: number; start: number; end: number };

/**
 * Where a moment of a track sits in its structure. Every phase runs 0 to 1
 * through its unit. Before the first beat everything reads as beat 0 at phase
 * 0; music without a beat has `beat` -1 and no sections.
 */
export type Moment = {
  time: number;
  beat: number;
  beatPhase: number;
  /** Seconds the current beat lasts. */
  beatLength: number;
  /** Place of the beat in its bar, from 0. */
  barBeat: number;
  bar: number;
  barPhase: number;
  phrase: number;
  phrasePhase: number;
  section: PlacedSection | null;
  /** 0 to 1 through the current section. */
  sectionPhase: number;
  next: PlacedSection | null;
};

/** The last index whose value is at most `value`, or -1. */
function floorIndex(values: readonly number[], value: number) {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (values[mid]! <= value) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}

/**
 * A track's structure as a function of time, for visualisers to read once a
 * frame. Bars come from the model's bar lines; a beat before the first bar
 * line, or a bar the model cut short, still counts in fours from the last one.
 */
export function timeline(structure: Structure, duration: number) {
  const { beats } = structure;
  const bars = structure.bars.length ? structure.bars : [0];
  // A beat lasts until the next; the last as long as the one before it.
  const gap = (index: number) => (index + 1 < beats.length ? beats[index + 1]! - beats[index]! : index > 0 ? beats[index]! - beats[index - 1]! : 0.5);
  const sections: PlacedSection[] = (structure.sections ?? []).map((section, index, all) => ({
    ...section,
    index,
    start: beats[section.beat] ?? 0,
    end: all[index + 1] ? (beats[all[index + 1]!.beat] ?? duration) : duration,
  }));
  const starts = sections.map((section) => section.start);
  // Each bar line's bar number: a long gap between two lines holds the bars of four it would have had.
  const numbers = bars.map(() => 0);
  for (let k = 1; k < bars.length; k++) numbers[k] = numbers[k - 1]! + Math.max(1, Math.ceil((bars[k]! - bars[k - 1]!) / 4));

  return {
    sections,
    at(time: number): Moment {
      if (!beats.length) {
        return { time, beat: -1, beatPhase: 0, beatLength: 0.5, barBeat: 0, bar: 0, barPhase: 0, phrase: 0, phrasePhase: 0, section: null, sectionPhase: 0, next: null };
      }
      const beat = Math.max(0, floorIndex(beats, time));
      const beatLength = gap(beat);
      const beatPhase = Math.min(1, Math.max(0, (time - beats[beat]!) / beatLength));
      // The bar line at or before this beat; before the first, count back from it in fours.
      const barIndex = floorIndex(bars, beat);
      const lastLine = barIndex >= 0 ? bars[barIndex]! : bars[0]! - 4 * Math.ceil((bars[0]! - beat) / 4);
      const barBeat = (beat - lastLine) % 4;
      const barLength = Math.min(4, (bars[barIndex + 1] ?? Infinity) - (beat - barBeat));
      const bar = Math.max(0, (numbers[barIndex] ?? 0) + Math.floor((beat - lastLine) / 4));
      const barPhase = Math.min(1, (barBeat + beatPhase) / barLength);
      const sectionIndex = floorIndex(starts, time);
      const section = sections[sectionIndex] ?? null;
      return {
        time,
        beat,
        beatPhase,
        beatLength,
        barBeat,
        bar,
        barPhase,
        phrase: Math.floor(bar / barsPerPhrase),
        phrasePhase: ((bar % barsPerPhrase) + barPhase) / barsPerPhrase,
        section,
        sectionPhase: section ? Math.min(1, Math.max(0, (time - section.start) / Math.max(0.001, section.end - section.start))) : 0,
        next: sections[sectionIndex + 1] ?? null,
      };
    },
  };
}

export type Timeline = ReturnType<typeof timeline>;

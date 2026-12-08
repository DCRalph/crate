/**
 * A track's shape as the music model hears it (src/server/library/analysis/music-model.ts),
 * shared with the browser for visualisers. Stored on `track_waveform.structure`,
 * so keep old rows readable when changing it.
 */

/** The kinds of section the model names, in its output order. */
export const sectionTypes = ["drive", "drive-break", "build", "rhythmic-build", "pre-drop", "drop", "fake-drop", "drop-break", "breakdown", "solo", "outro", "unknown"] as const;
export type SectionType = (typeof sectionTypes)[number];

/** A section: the beat it starts on, its kind, how sure the model is of that kind, its energy (0 to 1; 0.5 is a house drop) and whether it is a stop or fill. */
export type Section = { beat: number; type: SectionType; confidence: number; energy: number; stop: boolean };

/**
 * Its beats in seconds, which of them start a bar (indices into `beats`), and
 * its sections, each starting on a beat. Empty beats is music the model hears
 * no beat in. `sections` is null when there was no section model to listen;
 * `runs` are the exports it was measured with.
 */
export type Structure = {
  runs: { grid: string; sections: string | null };
  bpm: number;
  steady: boolean;
  confidence: number;
  beats: number[];
  bars: number[];
  sections: Section[] | null;
};

/** A hit a track plays again and again between its beats: how far into the beat it falls (0 to 1, counted from the main hit) and how hard, against the main hit's 1. */
export type Hit = { at: number; weight: number };

/**
 * A track's swing profile: where in the beat its drums really fall. Measured
 * from the audio (src/server/library/analysis/swing.ts) and stored on
 * `track_waveform.swing`, so keep old rows readable when changing it.
 */
export type Swing = {
  /** How long after the beat grid's beat the main hit lands, in seconds. Negative is before it. Null when nothing is hit there. */
  offset: number | null;
  /** Straight sixteenths are at 0.25, 0.5 and 0.75; swung ones have the first and last later. */
  hits: Hit[];
};

/** Hits softer than this are too faint to name a swing by. */
const faint = 0.1;

/**
 * A track's swing as a drum machine's knob has it: how far into each half beat
 * its in-between hits come, in percent. 50 is straight, 67 a full shuffle.
 * Null when it plays next to nothing there. One that does two things in turn
 * is named by the louder.
 */
export function swingPercent({ hits }: Swing) {
  // From 0.35 on it is a 32nd, not a late sixteenth.
  const between = hits.flatMap(({ at, weight }) => (weight >= faint && at % 0.5 > 0.21 && at % 0.5 < 0.35 ? [{ late: (at % 0.5) / 0.5, weight }] : []));
  if (!between.length) return null;
  const loudest = between.reduce((best, hit) => (hit.weight > best.weight ? hit : best));
  const alike = between.filter(({ late }) => Math.abs(late - loudest.late) < 0.06);
  return (100 * alike.reduce((sum, { late, weight }) => sum + late * weight, 0)) / alike.reduce((sum, { weight }) => sum + weight, 0);
}

/** `swing` is missing from a track that was queued before there was one. */
type Swung = { bpm: number | null; swing?: Swing | null };

/** Two hits this close, in seconds, are heard as one, and from `apart` on as a stumble. */
const together = 0.008;
const apart = 0.02;
/** From here on they are two notes, and by `separate` nothing is wrong with them. */
const notes = 0.045;
const separate = 0.06;
const rough = (gap: number) => Math.max(0, Math.min(1, (gap - together) / (apart - together), (separate - gap) / (separate - notes)));

/** Everything a track hits over so many of its beats, each placed 0 to 1 along them. */
const laidOut = ({ hits }: Swing, beats: number): Hit[] => Array.from({ length: beats }, (_, beat) => [{ at: 0, weight: 1 }, ...hits].map(({ at, weight }) => ({ at: (beat + at) / beats, weight }))).flat();

/** How far apart two hits are, either way round. */
const gapOf = (one: Hit, other: Hit) => Math.min(Math.abs(one.at - other.at), 1 - Math.abs(one.at - other.at));

/** How much the hits of one stumble over the other's, all added up: each against the nearest, so that what both play is no trouble however busy it is. */
const stumbles = (ours: Hit[], theirs: Hit[], seconds: number) =>
  ours.reduce((sum, hit) => {
    const nearest = theirs.reduce((best, other) => (gapOf(hit, other) < gapOf(hit, best) ? other : best));
    return sum + rough(gapOf(hit, nearest) * seconds) * Math.min(hit.weight, nearest.weight);
  }, 0);

/**
 * How much two tracks' drums stumble over each other when their beats are
 * matched, 0 to 1: hits that nearly fall together and don't, as a straight
 * track's hats and a swung one's do. 0 when either profile isn't known. One at
 * half or double the other's tempo is laid out as it would be mixed.
 */
export function swingClash(a: Swung, b: Swung) {
  if (!a.bpm || !b.bpm || !a.swing || !b.swing) return 0;
  const octave = Math.round(Math.log2(b.bpm / a.bpm));
  const [ofA, ofB] = [2 ** Math.max(0, -octave), 2 ** Math.max(0, octave)];
  // They meet in tempo half way.
  const seconds = 60 * Math.sqrt((ofA * ofB) / (a.bpm * b.bpm));
  const [ours, theirs] = [laidOut(a.swing, ofA), laidOut(b.swing, ofB)];
  return Math.min(1, Math.max(stumbles(ours, theirs, seconds), stumbles(theirs, ours, seconds)) / Math.max(ofA, ofB));
}

/** From this much on, two tracks' drums are heard to stumble. Tracks that swing alike are near 0, and a straight one with a swung one usually near 0.3. */
const stumbling = 0.15;
/** Whether both tracks' drums can be heard at once. Assumed when either's swing isn't known. */
export const inStep = (a: Swung, b: Swung) => swingClash(a, b) < stumbling;

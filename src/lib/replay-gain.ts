/** How loudness is evened out: not at all, each track to the same level, or each album as a whole. */
export type Normalise = "off" | "track" | "album";

/** The loudness everything is brought to, in LUFS: ReplayGain's own, which files are tagged against. Nearly all music is louder, so it only has to be turned down. */
export const referenceLoudness = -18;

/** The gain, in dB, of a track nobody has measured. Most music needs about this much, where leaving it alone would have it blare out among the rest. */
const usualGain = -8;

/**
 * How far to turn a track down so it plays about as loud as the rest, as a
 * share of the volume: 1 leaves it alone. Works from the gain the mode asks
 * for (the track's own, or its album's so an album keeps its quiet and loud
 * tracks), falling back to the other, and then to what music usually needs.
 * The server measures both (src/server/library/track-gain.ts). It never goes
 * above 1, because turning a quiet track up could clip it. Shared by the
 * website and the app.
 */
export function levelFor(track: { trackGain: number | null; albumGain: number | null }, mode: Normalise) {
  if (mode === "off") return 1;
  const gain = mode === "track" ? (track.trackGain ?? track.albumGain) : (track.albumGain ?? track.trackGain);
  // A queue saved before gains were kept has neither field.
  return Math.min(1, 10 ** ((gain ?? usualGain) / 20));
}

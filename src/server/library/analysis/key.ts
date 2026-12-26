import { camelotOf, type Camelot } from "~/lib/musical-key";
import { eachSample, waveformSampleRate } from "../peaks";
import { Fft, periodicHann } from "./fft";

/** Samples heard at once, two seconds: long enough to tell notes a semitone apart in a bassline. */
const size = 8192;
const step = size / 2;
/** The notes listened to, as MIDI numbers: E1 to B6, which is as high as audio at `waveformSampleRate` goes. */
const lowest = 28;
const highest = 95;
/** Quieter than this at its loudest, on a scale where full is 1, a stretch is silence. */
const silence = 1e-4;
/** Peaks below this share of a stretch's loudest are noise. */
const noise = 0.003;

/**
 * How much of each note, from the tonic up, a track in a key holds: the
 * profiles Ángel Faraldo measured of electronic dance music ("Key Estimation
 * in Electronic Dance Music", 2016).
 */
const major = [1, 0.29, 0.5, 0.4, 0.6, 0.56, 0.32, 0.8, 0.31, 0.45, 0.42, 0.39];
const minor = [1, 0.31, 0.44, 0.58, 0.33, 0.49, 0.29, 0.78, 0.43, 0.29, 0.53, 0.32];
/** Added to how well a minor key fits, as most of this music is in one. */
const minorLean = 0.1;

const mean = (values: ArrayLike<number>) => Array.from(values).reduce((sum, value) => sum + value, 0) / values.length;

/** How alike the notes, read from `tonic` up, and a profile are: 1 for the same shape, 0 for nothing in common. */
function fit(notes: Float64Array, profile: number[], tonic: number) {
  const [middle, usual] = [mean(notes), mean(profile)];
  let [together, ours, theirs] = [0, 0, 0];
  profile.forEach((share, i) => {
    const note = notes[(tonic + i) % 12]! - middle;
    together += note * (share - usual);
    ours += note * note;
    theirs += (share - usual) ** 2;
  });
  return together / Math.sqrt(ours * theirs);
}

/**
 * Hears what key a track is in from its audio as it arrives, 16-bit mono at
 * `waveformSampleRate`: the notes that sound in each stretch, added up over
 * the track and held against what each key usually holds. Of 573 tracks with a
 * key in their tags it named the same one for 60%, and that or one it mixes
 * with for 75%, so a tag is believed first (`trackKey`).
 */
export function keyMeter() {
  const fft = new Fft(size);
  const window = periodicHann(size);
  const heard = new Float64Array(size);
  let filled = 0;
  const [re, im, loud] = [new Float64Array(size), new Float64Array(size), new Float64Array(size / 2)];
  const notes = new Float64Array(12);
  const hzPerBin = waveformSampleRate / size;
  const noteAt = (hz: number) => 69 + 12 * Math.log2(hz / 440);
  const first = Math.floor((440 * 2 ** ((lowest - 0.5 - 69) / 12)) / hzPerBin);

  const listen = () => {
    for (let i = 0; i < size; i++) re[i] = (heard[i]! / 32768) * window[i]!;
    im.fill(0);
    fft.transform(re, im);
    let [loudest, all] = [0, 0];
    for (let bin = first - 1; bin < loud.length; bin++) {
      const level = Math.hypot(re[bin]!, im[bin]!) / size;
      loud[bin] = level;
      loudest = Math.max(loudest, level);
      all += level;
    }
    if (loudest < silence) return;
    for (let bin = first; bin < loud.length - 1; bin++) {
      const level = loud[bin]!;
      const [below, above] = [loud[bin - 1]!, loud[bin + 1]!];
      if (level <= below || level < above || level < loudest * noise) continue;
      // The note is between bins: where a curve through the three would peak.
      const [a, b, c] = [Math.log(below + 1e-9), Math.log(level), Math.log(above + 1e-9)];
      const note = noteAt((bin + (a - c) / (2 * (a - 2 * b + c))) * hzPerBin);
      const nearest = Math.round(note);
      if (nearest < lowest || nearest > highest) continue;
      // Every stretch counts the same, however loud, and a note out of tune counts for less.
      notes[nearest % 12]! += (level / all) * Math.cos(Math.PI * (note - nearest));
    }
  };

  return {
    add: eachSample((sample) => {
      heard[filled++] = sample;
      if (filled < size) return;
      listen();
      heard.copyWithin(0, step);
      filled = size - step;
    }),
    /** The key that fits best. Null when no notes were heard: silence, or less than one stretch. */
    key(): Camelot | null {
      if (!notes.some((note) => note > 0)) return null;
      const keys = Array.from({ length: 12 }, (_, tonic) => [
        { key: camelotOf(tonic, false), fits: fit(notes, major, tonic) },
        { key: camelotOf(tonic, true), fits: fit(notes, minor, tonic) + minorLean },
      ]).flat();
      return keys.reduce((best, one) => (one.fits > best.fits ? one : best)).key;
    },
  };
}

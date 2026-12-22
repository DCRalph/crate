// Finds the marks an MP3 or AAC encoder leaves in the sound itself, which
// survive decoding it into a lossless file. An encoder cuts the audio into
// overlapping blocks, takes each apart into frequencies (an MDCT) and rounds
// the ones nobody would hear to nothing. Taking the audio apart again the
// same way shows those holes, but only when the blocks start where the
// encoder's did: one start of 576 for MP3, of 1,024 for AAC. So every start is
// tried, and one that stands far out from its neighbours, the same one in both
// halves of the track, is an encoder's. Audio that was never coded has none.
// (Kim and Rafii, "Lossy Audio Compression Identification", EUSIPCO 2018.)
import { Fft } from "./fft";

/** The encoders whose marks are looked for. */
export type Codec = "mp3" | "aac";

/** The rates a track is searched at. An encoder's blocks only line up at the rate it worked at, so a resampled file is brought back to it. */
export const traceRates = [44_100, 48_000] as const;

/** Audio is kept in runs of this many samples: a whole number of either codec's blocks, so a block start means the same in every run. */
const runLength = 9216;
/** One run in this many is kept, which is plenty and holds a long track to about 16 MB. */
const keepOneIn = 4;
/** Runs measured in each half of a track: its louder ones, where there is most to round away. */
const runsPerHalf = 8;
/** Blocks measured in each run, at every start. */
const blocksPerRun = 5;
/** Starts measured past either end of a codec's block, so the first and last have neighbours to be held against. */
const pad = 16;
/** How far a start must stand out in both halves, in spreads of all the others. Uncoded music reaches about 4.5. */
const threshold = 5;
/**
 * The same for the fainter of two codecs in one track. A codec's holes show a
 * little through the other's transform, up to about 6.5; one that really was
 * under the other mostly stands out by more than this.
 */
const thresholdBeside = 10;

/** The frequencies whose energy is measured, in Hz. Each is held to its own noise, so a loud bass can't hide a hole in the treble. */
const bands = [1000, 3000, 6000, 9000, 12_000, 14_000, 16_000, 18_000, 20_000];
const bandCount = bands.length - 1;

/** Keeps the runs of a mono track that `findTraces` measures, as it arrives. */
export function runKeeper() {
  const runs: Float32Array[] = [];
  let run = new Float32Array(runLength);
  let at = 0;
  return {
    add(samples: Float32Array) {
      for (let from = 0; from < samples.length; ) {
        const inRun = at % runLength;
        const count = Math.min(runLength - inRun, samples.length - from);
        if (Math.floor(at / runLength) % keepOneIn === 0) {
          run.set(samples.subarray(from, from + count), inRun);
          if (inRun + count === runLength) {
            runs.push(run);
            run = new Float32Array(runLength);
          }
        }
        at += count;
        from += count;
      }
    },
    runs,
  };
}

/** Audio at one rate, as `runKeeper` kept it. */
export type Kept = { sampleRate: number; runs: Float32Array[] };

/** The encoders whose marks are in a track, the clearest first, given it at each rate worth trying. Empty when there are none, or it is too short to tell. */
export function findTraces(kept: Kept[]): Codec[] {
  const found = new Map<Codec, number>();
  for (const { sampleRate, runs } of kept) {
    if (runs.length < runsPerHalf * 2) continue;
    const middle = Math.floor(runs.length / 2);
    const halves = [louder(runs.slice(0, middle)), louder(runs.slice(middle))] as const;
    for (const { codec, block, measure } of filterbanks) {
      const first = standout(measure(halves[0], sampleRate));
      // Most tracks stop here, for half the work.
      if (first.by <= threshold) continue;
      const second = standout(measure(halves[1], sampleRate));
      const apart = Math.abs(first.start - second.start);
      if (second.by <= threshold || Math.min(apart, block - apart) > 1) continue;
      found.set(codec, Math.max(found.get(codec) ?? 0, Math.min(first.by, second.by)));
    }
  }
  const [clearest, ...others] = [...found].sort(([, a], [, b]) => b - a);
  return clearest ? [clearest[0], ...others.filter(([, by]) => by > thresholdBeside).map(([codec]) => codec)] : [];
}

/** Some of the louder half of the runs, spread evenly along them. */
function louder(runs: Float32Array[]) {
  const energies = runs.map((run) => run.reduce((sum, sample) => sum + sample * sample, 0));
  const middle = median(energies);
  const loud = runs.filter((_, i) => energies[i]! >= middle);
  const count = Math.min(runsPerHalf, loud.length);
  return Array.from({ length: count }, (_, i) => loud[Math.floor((i * (loud.length - 1)) / Math.max(1, count - 1))]!);
}

/**
 * The start whose blocks hold the least energy against those around it, and
 * by how much, in spreads of all the starts. `energy` has a row of bands for
 * each start, `pad` of them past either end.
 */
function standout(energy: Float64Array) {
  const starts = energy.length / bandCount - 2 * pad;
  const total = new Float64Array(starts);
  for (let band = 0; band < bandCount; band++) {
    const dips = Array.from({ length: starts }, (_, start) => {
      const around: number[] = [];
      // Its nearest neighbours share a little of its dip.
      for (let by = 3; by <= 12; by++) around.push(energy[(start + pad - by) * bandCount + band]!, energy[(start + pad + by) * bandCount + band]!);
      return median(around) - energy[(start + pad) * bandCount + band]!;
    });
    const noise = spread(dips) + 1e-4;
    for (let start = 0; start < starts; start++) total[start]! += Math.min(40, Math.max(-6, dips[start]! / noise));
  }
  let best = 0;
  for (let start = 1; start < starts; start++) if (total[start]! > total[best]!) best = start;
  return { start: best, by: total[best]! / (spread([...total]) + 1e-9) };
}

function median(values: number[]) {
  const sorted = Float64Array.from(values).sort();
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** A standard deviation that a few outliers don't move. */
function spread(values: number[]) {
  const middle = median(values);
  return 1.4826 * median(values.map((value) => Math.abs(value - middle)));
}

/** Adds one block's log energy in each band to the row for its start. `share` is one over how many blocks are added. */
function addBands(coefficients: Float64Array, sampleRate: number, energy: Float64Array, start: number, share: number) {
  const perHz = (2 * coefficients.length) / sampleRate;
  for (let band = 0; band < bandCount; band++) {
    const from = Math.floor(bands[band]! * perHz);
    const to = Math.min(coefficients.length, Math.floor(bands[band + 1]! * perHz));
    let sum = 0;
    for (let k = from; k < to; k++) sum += Math.log10(coefficients[k]! * coefficients[k]! + 1e-11);
    energy[start * bandCount + band]! += (share * sum) / (to - from);
  }
}

const aacBlock = 1024;

/** AAC's transform with one of its two window shapes: a 2,048-sample MDCT, folded into a DCT-IV and worked out with an FFT. */
function aacEnergy(window: Float64Array, runs: Float32Array[], sampleRate: number) {
  const quarter = aacBlock / 2;
  const fft = new Fft(quarter);
  const re = new Float64Array(quarter);
  const im = new Float64Array(quarter);
  const folded = new Float64Array(aacBlock);
  const coefficients = new Float64Array(aacBlock);
  const cos = Float64Array.from({ length: quarter }, (_, i) => Math.cos((Math.PI * (4 * i + 1)) / (4 * aacBlock)));
  const sin = Float64Array.from({ length: quarter }, (_, i) => Math.sin((Math.PI * (4 * i + 1)) / (4 * aacBlock)));
  const scale = Math.sqrt(2 / aacBlock);
  const starts = aacBlock + 2 * pad;
  const energy = new Float64Array(starts * bandCount);
  for (const run of runs) {
    for (let block = 0; block < blocksPerRun; block++) {
      for (let start = 0; start < starts; start++) {
        const a = block * aacBlock + start;
        const c = a + aacBlock;
        for (let i = 0; i < quarter; i++) {
          folded[i] = -run[c + quarter - 1 - i]! * window[aacBlock + quarter - 1 - i]! - run[c + quarter + i]! * window[aacBlock + quarter + i]!;
          folded[quarter + i] = run[a + i]! * window[i]! - run[c - 1 - i]! * window[aacBlock - 1 - i]!;
        }
        for (let i = 0; i < quarter; i++) {
          const even = folded[2 * i]!;
          const odd = folded[aacBlock - 1 - 2 * i]!;
          re[i] = even * cos[i]! + odd * sin[i]!;
          im[i] = odd * cos[i]! - even * sin[i]!;
        }
        fft.transform(re, im);
        for (let i = 0; i < quarter; i++) {
          coefficients[2 * i] = scale * (re[i]! * cos[i]! + im[i]! * sin[i]!);
          coefficients[aacBlock - 1 - 2 * i] = scale * (re[i]! * sin[i]! - im[i]! * cos[i]!);
        }
        addBands(coefficients, sampleRate, energy, start, 1 / (runs.length * blocksPerRun));
      }
    }
  }
  return energy;
}

/** The sine window, which Apple's encoder uses. */
const sineWindow = () => Float64Array.from({ length: 2 * aacBlock }, (_, i) => Math.sin((Math.PI * (i + 0.5)) / (2 * aacBlock)));

/** The Kaiser-Bessel-derived window (alpha 4), which others use. */
function kaiserBesselWindow() {
  const bessel = (x: number) => {
    let sum = 1;
    for (let k = 1, term = 1; term > sum * 1e-15; k++) sum += term *= (x / (2 * k)) ** 2;
    return sum;
  };
  const kaiser = Array.from({ length: aacBlock + 1 }, (_, i) => bessel(4 * Math.PI * Math.sqrt(1 - ((2 * i) / aacBlock - 1) ** 2)));
  const total = kaiser.reduce((sum, value) => sum + value, 0);
  const window = new Float64Array(2 * aacBlock);
  let sum = 0;
  for (let i = 0; i < aacBlock; i++) {
    sum += kaiser[i]!;
    window[i] = window[2 * aacBlock - 1 - i] = Math.sqrt(sum / total);
  }
  return window;
}

const mp3Block = 576;
const subbands = 32;
const perSubband = 18;

/** The first half (and the middle) of the window MP3's 32-band filter is cut with, from the standard (ISO 11172-3), times 65,536. */
// prettier-ignore
const halfWindow = [
  0, -1, -1, -1, -1, -1, -1, -2, -2, -2, -2, -3, -3, -4, -4, -5,
  -5, -6, -7, -7, -8, -9, -10, -11, -13, -14, -16, -17, -19, -21, -24, -26,
  -29, -31, -35, -38, -41, -45, -49, -53, -58, -63, -68, -73, -79, -85, -91, -97,
  -104, -111, -117, -125, -132, -139, -147, -154, -161, -169, -176, -183, -190, -196, -202, -208,
  213, 218, 222, 225, 227, 228, 228, 227, 224, 221, 215, 208, 200, 189, 177, 163,
  146, 127, 106, 83, 57, 29, -2, -36, -72, -111, -153, -197, -244, -294, -347, -401,
  -459, -519, -581, -645, -711, -779, -848, -919, -991, -1064, -1137, -1210, -1283, -1356, -1428, -1498,
  -1567, -1634, -1698, -1759, -1817, -1870, -1919, -1962, -2001, -2032, -2057, -2075, -2085, -2087, -2080, -2063,
  2037, 2000, 1952, 1893, 1822, 1739, 1644, 1535, 1414, 1280, 1131, 970, 794, 605, 402, 185,
  -45, -288, -545, -814, -1095, -1388, -1692, -2006, -2330, -2663, -3004, -3351, -3705, -4063, -4425, -4788,
  -5153, -5517, -5879, -6237, -6589, -6935, -7271, -7597, -7910, -8209, -8491, -8755, -8998, -9219, -9416, -9585,
  -9727, -9838, -9916, -9959, -9966, -9935, -9863, -9750, -9592, -9389, -9139, -8840, -8492, -8092, -7640, -7134,
  6574, 5959, 5288, 4561, 3776, 2935, 2037, 1082, 70, -998, -2122, -3300, -4533, -5818, -7154, -8540,
  -9975, -11455, -12980, -14548, -16155, -17799, -19478, -21189, -22929, -24694, -26482, -28289, -30112, -31947, -33791, -35640,
  -37489, -39336, -41176, -43006, -44821, -46617, -48390, -50137, -51853, -53534, -55178, -56778, -58333, -59838, -61289, -62684,
  -64019, -65290, -66494, -67629, -68692, -69679, -70590, -71420, -72169, -72835, -73415, -73908, -74313, -74630, -74856, -74992,
  75038,
];

/** The whole of it: the second half mirrors the first, with its sign turned but at every 64th. */
const polyphaseWindow = () =>
  Float64Array.from({ length: 512 }, (_, i) => (i <= 256 ? halfWindow[i]! : halfWindow[512 - i]! * (i % 64 ? -1 : 1)) / 2 ** 21);

/** What MP3 mixes between neighbouring subbands to undo their overlap. */
const butterflies = [-0.6, -0.535, -0.33, -0.185, -0.095, -0.041, -0.0142, -0.0037].map((c) => ({ keep: 1 / Math.hypot(1, c), mix: c / Math.hypot(1, c) }));

/** MP3's transform: 32 subbands, then an 18-coefficient MDCT along each, then the butterflies between them. */
function mp3Energy(runs: Float32Array[], sampleRate: number) {
  const window = polyphaseWindow();
  const matrix = Float64Array.from({ length: subbands * 64 }, (_, i) => Math.cos(((2 * (i >> 6) + 1) * ((i & 63) - 16) * Math.PI) / 64));
  const mdct = Float64Array.from({ length: perSubband * 36 }, (_, at) => {
    const i = at % 36;
    return Math.sin((Math.PI / 36) * (i + 0.5)) * Math.cos((Math.PI / 72) * (2 * i + 19) * (2 * Math.floor(at / 36) + 1));
  });
  const starts = mp3Block + 2 * pad;
  const energy = new Float64Array(starts * bandCount);
  const slots = (blocksPerRun + 1) * perSubband + Math.ceil(starts / subbands);
  const filtered = new Float64Array(subbands * slots);
  const folded = new Float64Array(64);
  const coefficients = new Float64Array(mp3Block);
  for (const run of runs) {
    // A start is a sample within the filter's step of 32, then a step within the MDCT's 18.
    for (let sample = 0; sample < subbands; sample++) {
      for (let slot = 0; slot < slots; slot++) {
        const newest = sample + slot * subbands + 511;
        folded.fill(0);
        for (let i = 0; i < 512; i++) folded[i & 63]! += window[i]! * run[newest - i]!;
        for (let band = 0; band < subbands; band++) {
          let sum = 0;
          for (let i = 0; i < 64; i++) sum += matrix[band * 64 + i]! * folded[i]!;
          filtered[band * slots + slot] = sum;
        }
      }
      for (let step = 0; step * subbands + sample < starts; step++) {
        for (let block = 0; block < blocksPerRun; block++) {
          for (let band = 0; band < subbands; band++) {
            const from = band * slots + step + block * perSubband;
            for (let k = 0; k < perSubband; k++) {
              let sum = 0;
              for (let i = 0; i < 36; i++) {
                const value = filtered[from + i]! * mdct[k * 36 + i]!;
                // Every other sample of an odd subband is turned over, so its frequencies run upward.
                sum += band & i & 1 ? -value : value;
              }
              coefficients[band * perSubband + k] = sum;
            }
          }
          for (let edge = perSubband; edge < mp3Block; edge += perSubband) {
            butterflies.forEach(({ keep, mix }, i) => {
              const below = coefficients[edge - 1 - i]!;
              const above = coefficients[edge + i]!;
              coefficients[edge - 1 - i] = below * keep + above * mix;
              coefficients[edge + i] = above * keep - below * mix;
            });
          }
          addBands(coefficients, sampleRate, energy, step * subbands + sample, 1 / (runs.length * blocksPerRun));
        }
      }
    }
  }
  return energy;
}

/** How each encoder takes audio apart, and how many starts its blocks can have. AAC picks between two windows, and its holes are clearest through the one it used. */
const filterbanks: { codec: Codec; block: number; measure: (runs: Float32Array[], sampleRate: number) => Float64Array }[] = [
  { codec: "mp3", block: mp3Block, measure: mp3Energy },
  { codec: "aac", block: aacBlock, measure: (runs, sampleRate) => aacEnergy(sineWindow(), runs, sampleRate) },
  { codec: "aac", block: aacBlock, measure: (runs, sampleRate) => aacEnergy(kaiserBesselWindow(), runs, sampleRate) },
];

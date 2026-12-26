// What a file's audio really holds, as against what its format and bitrate
// say: how high its frequencies reach and how many of its bits carry sound.
// A lossy encoder cuts everything above a frequency set by its bitrate
// (about 16 kHz at 128 kbps), and decoding it into a lossless file doesn't
// bring that back; a 16-bit recording padded to 24 bits leaves the low 8 at
// zero; a 44.1 kHz recording resampled to 96 kHz has nothing above 22 kHz.
// A cutoff doesn't settle it, though: some music has nothing up there, and some
// encoders cut nothing off. The marks of the encoding itself do (encoder-trace.ts).
import type { Codec } from "./encoder-trace";
import { Fft, periodicHann } from "./fft";

/**
 * What the audio was heard to hold: its sample rate and channels (as decoded,
 * which is what the file says), how many bits of each sample carry sound
 * (32 for anything decoded from floats, as lossy audio is; 0 for silence),
 * the frequency in Hz it is cut off at, or null when it reaches the top, and
 * the encoders whose marks are in it (`findTraces`), a lossy file's own among
 * them. `traces` is missing when they haven't been looked for.
 *
 * `loudness` is how loud all of it is, in LUFS (EBU R128), which volume is
 * evened out from (track-gain.ts). Missing when it hasn't been measured, and
 * null when there was nothing to measure.
 */
export type Heard = { sampleRate: number; channels: number; bits: number; cutoff: number | null; traces?: Codec[]; loudness?: number | null };

/** Samples each spectrum is taken over. At 44.1 kHz a bin is 11 Hz wide. */
const fftSize = 4096;
/** Spectra must add up to this many before a cutoff is looked for: about 2 seconds at 44.1 kHz. */
const minFrames = 20;
/** The spectrum is read in bands this wide, in Hz. */
const bandHz = 100;
/** A cutoff is looked for above this. Below it a quiet stretch is music, not an encoder. */
const lowestCutoff = 10_000;
/**
 * How far the level must fall across a cutoff, in dB, and stay down to the
 * top, for it to be one. A lossy file decoded to a lossless one usually
 * clipped on the way, which leaves a flat floor of noise above the cutoff
 * not far under the music, so this can't ask for much more.
 */
const cliffDb = 15;

/**
 * Measures float WAV, as ffmpeg writes it to a pipe (`-c:a pcm_f32le -f
 * wav`), as it arrives in chunks: the header for the rate and channels, then
 * every sample for the bits in use and the first channel for the spectrum.
 * Floats, because a loud lossy file decodes past full scale, and integers
 * would clip it into noise that covers its cutoff. `heard` is null until the
 * header has come.
 */
export function qualityMeter() {
  let header: Uint8Array = new Uint8Array(0);
  let format: { sampleRate: number; channels: number } | null = null;
  let carry: Uint8Array = new Uint8Array(0);
  let used = 0;
  const fft = new Fft(fftSize);
  const hann = periodicHann(fftSize);
  const frame = new Float64Array(fftSize);
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const power = new Float64Array(fftSize / 2 + 1);
  let filled = 0;
  let frames = 0;

  const spectrum = () => {
    for (let i = 0; i < fftSize; i++) {
      re[i] = frame[i]! * hann[i]!;
      im[i] = 0;
    }
    fft.transform(re, im);
    for (let k = 0; k < power.length; k++) power[k]! += re[k]! * re[k]! + im[k]! * im[k]!;
    frames++;
    filled = 0;
  };

  /** Takes the header off the front, once it is all there. Returns what follows it, or null while it is still coming. */
  const readHeader = (bytes: Uint8Array) => {
    header = concat(header, bytes);
    const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
    if (header.length < 12) return null;
    if (ascii(header, 0) !== "RIFF" || ascii(header, 8) !== "WAVE") throw new Error("The decoded audio isn't WAV.");
    let at = 12;
    let found: { sampleRate: number; channels: number } | null = null;
    while (at + 8 <= header.length) {
      const id = ascii(header, at);
      if (id === "data") {
        if (!found) throw new Error("The decoded audio has no format.");
        format = found;
        return header.subarray(at + 8);
      }
      const size = view.getUint32(at + 4, true);
      if (id === "fmt ") {
        if (at + 16 > header.length) return null;
        found = { channels: view.getUint16(at + 10, true), sampleRate: view.getUint32(at + 12, true) };
      }
      // Chunks are padded to an even length.
      at += 8 + size + (size % 2);
    }
    return null;
  };

  return {
    add(chunk: Uint8Array) {
      let bytes: Uint8Array | null = chunk;
      if (!format) {
        bytes = readHeader(chunk);
        if (!bytes || !format) return;
      }
      const { channels } = format;
      const step = 4 * channels;
      bytes = carry.length ? concat(carry, bytes) : bytes;
      const whole = bytes.length - (bytes.length % step);
      const view = new DataView(bytes.buffer, bytes.byteOffset, whole);
      for (let at = 0; at < whole; at += step) {
        for (let channel = 0; channel < channels; channel++) {
          // A sample from up to 24 bits of integers is a whole number at this scale; anything else uses every bit.
          const scaled = view.getFloat32(at + 4 * channel, true) * 2 ** 31;
          used |= Number.isInteger(scaled) && Math.abs(scaled) <= 2 ** 31 ? scaled : -1;
        }
        frame[filled++] = view.getFloat32(at, true);
        if (filled === fftSize) spectrum();
      }
      carry = bytes.slice(whole);
    },
    get heard(): Heard | null {
      if (!format) return null;
      return { ...format, bits: bitsIn(used), cutoff: frames >= minFrames ? cutoffOf(power, frames, format.sampleRate) : null };
    },
  };
}

const ascii = (bytes: Uint8Array, at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));

function concat(a: Uint8Array, b: Uint8Array) {
  const joined = new Uint8Array(a.length + b.length);
  joined.set(a);
  joined.set(b, a.length);
  return joined;
}

/** The bits in use, from every sample ORed together: those above the lowest that is ever set. */
function bitsIn(used: number) {
  if (used === 0) return 0;
  let zeros = 0;
  while (((used >>> zeros) & 1) === 0) zeros++;
  return 32 - zeros;
}

/**
 * Where the spectrum falls off a cliff and stays down to the top, in Hz: the
 * band edge with the biggest fall of at least `cliffDb` from the half
 * kilohertz under it to what is above it, all the way up (all but its
 * loudest tenth, so one stray band doesn't hide a cliff). Music that fades
 * out toward the top slopes, and doesn't count. Null when there is no cliff.
 */
export function cutoffOf(power: Float64Array, frames: number, sampleRate: number) {
  const binHz = sampleRate / 2 / (power.length - 1);
  const perBand = Math.max(1, Math.round(bandHz / binHz));
  const levels: number[] = [];
  for (let start = 1; start + perBand <= power.length; start += perBand) {
    let sum = 0;
    for (let k = start; k < start + perBand; k++) sum += power[k]!;
    levels.push(10 * Math.log10(sum / perBand / frames + 1e-30));
  }
  const hz = (band: number) => (1 + band * perBand) * binHz;
  /** The level that all but the loudest tenth of the bands from `band` to the top are under. */
  const above = (band: number) => {
    const rest = levels.slice(band).toSorted((a, b) => a - b);
    return rest[Math.floor(rest.length * 0.9)] ?? -Infinity;
  };

  const under = Math.round(500 / (perBand * binHz));
  const gap = Math.max(1, Math.round(200 / (perBand * binHz)));
  let best: { at: number; fall: number } | null = null;
  for (let band = under; band + gap < levels.length; band++) {
    if (hz(band) < lowestCutoff) continue;
    let sum = 0;
    for (let b = band - under; b < band; b++) sum += levels[b]!;
    const fall = sum / under - above(band + gap);
    if (fall >= cliffDb && (!best || fall > best.fall)) best = { at: band, fall };
  }
  // The fall is biggest from just under the cliff to just past it: the cliff is between, nearer the top.
  return best ? Math.round(hz(best.at + gap / 2) / 100) * 100 : null;
}

/** Formats a file can be in that lose nothing. An .m4a is Apple Lossless when its bitrate says so. */
const losslessSuffixes = new Set(["flac", "wav", "aiff", "aif", "aifc", "ape", "wv", "alac"]);
export const isLossless = (file: { suffix: string; bitRate: number | null }) =>
  losslessSuffixes.has(file.suffix.toLowerCase()) || (file.suffix.toLowerCase() === "m4a" && (file.bitRate ?? 0) >= 500);

/**
 * The MP3 bitrate whose encoder cuts off around `cutoff` Hz (LAME's lowpass
 * at each), the lowest that would. A cutoff above 20.7 kHz is none of them.
 */
function lossyRateAt(cutoff: number) {
  const steps: [number, number][] = [
    [11_500, 64],
    [15_500, 96],
    [17_200, 128],
    [18_000, 160],
    [19_000, 192],
    [19_600, 256],
    [20_700, 320],
  ];
  return steps.find(([below]) => cutoff <= below)?.[1] ?? null;
}

/** The encoder a lossy file was made with, whose marks belong in it. */
const ownCodec = (suffix: string): Codec | null => (/^mp3$/i.test(suffix) ? "mp3" : /^(m4a|m4b|mp4|aac)$/i.test(suffix) ? "aac" : null);

const khz = (hz: number) => `${Number((hz / 1000).toFixed(1))} kHz`;

/**
 * A verdict on a track's audio. `stamp` names it in a word: Lossy (a
 * lossless file made from a lossy one), Upscaled (resampled or padded to
 * look hi-res), Re-encoded (a lossy file at a higher bitrate than it was
 * made at, or from another format), Unclear (lossless, but cut off like a
 * lossy file with no encoder's marks to prove it), Genuine (lossless, with
 * nothing found against it) or As it says (lossy, and what it says). `bits` is
 * how many of a lossless file's bits carry sound, and `fileBits` how many a
 * WAV or AIFF holds; null where they don't apply.
 */
export type Verdict = {
  suspect: boolean;
  stamp: "Lossy" | "Upscaled" | "Re-encoded" | "Unclear" | "Genuine" | "As it says";
  real: string;
  why: string;
  bits: number | null;
  fileBits: number | null;
};

/**
 * What a track's audio is, said plainly, and whether it is less than the file
 * makes out (`suspect`): a lossless file made from a lossy one, a hi-res file
 * resampled from CD rate or padded from 16 bits, or a lossy file re-encoded
 * at a higher bitrate than it was first made at, or from another lossy format.
 * `real` is the quality it really has, in a few words.
 */
export function qualityVerdict(file: { suffix: string; bitRate: number | null }, heard: Heard): Verdict {
  const { sampleRate, cutoff, bits, traces = [] } = heard;
  const top = sampleRate / 2;
  if (isLossless(file)) {
    // Claimed for uncompressed PCM by its bitrate; FLAC and Apple Lossless don't say. 32 is floats, which
    // a studio exports 24-bit audio as, so it claims no more than 24.
    const claimedBits = file.bitRate && /^(wav|aiff?|aifc)$/i.test(file.suffix) ? Math.round((file.bitRate * 1000) / (sampleRate * heard.channels)) : null;
    const realBits = bits > 0 && bits <= 32 ? Math.min(bits, 24) : null;
    const counted = { bits: realBits, fileBits: claimedBits === null ? null : Math.min(claimedBits, 24) };
    const [codec] = traces;
    if (codec) {
      const name = codec.toUpperCase();
      // The cutoffs are MP3's, so they say nothing of an AAC's bitrate.
      const rate = codec === "mp3" && cutoff !== null ? lossyRateAt(cutoff) : null;
      return {
        suspect: true,
        stamp: "Lossy",
        real: rate ? `Lossy, about ${rate} kbps` : `Lossy, from an ${name}`,
        why: `The marks of ${name} encoding are in the sound${cutoff === null ? "" : `, and nothing is above ${khz(cutoff)}`}. Made from an ${name}.`,
        ...counted,
      };
    }
    const resampled = sampleRate > 48_000 && cutoff !== null && cutoff <= 24_500;
    const padded = realBits !== null && ((claimedBits !== null && realBits < Math.min(claimedBits, 24)) || (sampleRate > 48_000 && realBits <= 16));
    const rate = resampled ? (cutoff! <= 22_050 ? 44_100 : 48_000) : sampleRate;
    const real = `Lossless, ${realBits ? `${realBits}-bit, ` : ""}${khz(rate)}`;
    if (resampled || padded) {
      const reasons = [
        resampled ? `nothing above ${khz(cutoff!)} in a ${khz(sampleRate)} file, so it was made at ${khz(rate)}` : null,
        padded ? `only ${realBits} of its bits carry sound` : null,
      ].filter(Boolean);
      return { suspect: true, stamp: "Upscaled", real, why: `${capitalise(reasons.join(", and "))}.`, ...counted };
    }
    if (cutoff !== null && lossyRateAt(cutoff) !== null) {
      return {
        suspect: false,
        stamp: "Unclear",
        real: "Could be either",
        why: `Nothing above ${khz(cutoff)}, as in a lossy file, but no marks of an encoder. Some music is made that way.`,
        ...counted,
      };
    }
    return { suspect: false, stamp: "Genuine", real, why: cutoff === null ? `Sound reaches the top, ${khz(top)}.` : `Sound reaches ${khz(cutoff)}.`, ...counted };
  }

  const claimed = file.bitRate;
  const other = traces.find((codec) => codec !== ownCodec(file.suffix))?.toUpperCase();
  if (other) {
    return {
      suspect: true,
      stamp: "Re-encoded",
      real: `Made from an ${other}`,
      why: `The marks of ${other} encoding are in the sound of this ${file.suffix.toUpperCase()}, so it was encoded twice and lost something each time.`,
      bits: null,
      fileBits: null,
    };
  }
  const heardRate = cutoff === null ? null : lossyRateAt(cutoff);
  if (claimed && heardRate && heardRate < claimed * 0.7) {
    return {
      suspect: true,
      stamp: "Re-encoded",
      real: `About ${heardRate} kbps`,
      why: `Nothing above ${khz(cutoff!)}, where a ${heardRate} kbps MP3 is cut off: re-encoded at ${claimed} kbps from a lower one.`,
      bits: null,
      fileBits: null,
    };
  }
  return {
    suspect: false,
    stamp: "As it says",
    real: claimed ? `As it says, ${claimed} kbps` : "Lossy",
    why: cutoff === null ? `Sound reaches the top, ${khz(top)}.` : `Sound reaches ${khz(cutoff)}, as at this bitrate.`,
    bits: null,
    fileBits: null,
  };
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

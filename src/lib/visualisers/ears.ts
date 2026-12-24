import type { Ears } from "./engine";

/** The same size and smoothing as the website's analyser, so that a visualiser moves alike on both. */
const size = 4096;
const smoothing = 0.5;
/** The Blackman window an `AnalyserNode` uses. */
const window = Float32Array.from({ length: size }, (_, i) => 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / size) + 0.08 * Math.cos((4 * Math.PI * i) / size));

/** A fast Fourier transform in place: `real` and `imaginary` hold a power of two of samples, and then the spectrum. */
function transform(real: Float32Array, imaginary: Float32Array) {
  const n = real.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [real[i], real[j], imaginary[i], imaginary[j]] = [real[j]!, real[i]!, imaginary[j]!, imaginary[i]!];
  }
  for (let length = 2; length <= n; length <<= 1) {
    const half = length / 2;
    for (let k = 0; k < half; k++) {
      const [c, s] = [Math.cos((-2 * Math.PI * k) / length), Math.sin((-2 * Math.PI * k) / length)];
      for (let a = k; a < n; a += length) {
        const b = a + half;
        const [re, im] = [real[b]! * c - imaginary[b]! * s, real[b]! * s + imaginary[b]! * c];
        [real[b], imaginary[b], real[a], imaginary[a]] = [real[a]! - re, imaginary[a]! - im, real[a]! + re, imaginary[a]! + im];
      }
    }
  }
}

/**
 * Stands in for an `AnalyserNode` where the sound isn't the page's own: the
 * app's native player hands it over a piece at a time (`hear`), and it is
 * read as if it had been listening.
 */
export function ears() {
  const samples = new Float32Array(size);
  const real = new Float32Array(size);
  const imaginary = new Float32Array(size);
  const levels = new Float32Array(size / 2);
  const context = { sampleRate: 48000, currentTime: 0 };
  return {
    fftSize: size,
    frequencyBinCount: size / 2,
    context,
    /** The latest sound, 16-bit, `scale` times as loud as it came, at `rate` samples a second. */
    hear(piece: Int16Array, rate: number, scale = 1) {
      const fresh = piece.length > size ? piece.subarray(piece.length - size) : piece;
      samples.copyWithin(0, fresh.length);
      for (let i = 0; i < fresh.length; i++) samples[size - fresh.length + i] = (fresh[i]! / 32768) * scale;
      context.sampleRate = rate;
      context.currentTime += piece.length / rate;
    },
    getFloatTimeDomainData(into: Float32Array) {
      into.set(samples);
    },
    getFloatFrequencyData(into: Float32Array) {
      for (let i = 0; i < size; i++) real[i] = samples[i]! * window[i]!;
      imaginary.fill(0);
      transform(real, imaginary);
      for (let i = 0; i < levels.length; i++) {
        levels[i] = smoothing * levels[i]! + ((1 - smoothing) * Math.hypot(real[i]!, imaginary[i]!)) / size;
        into[i] = 20 * Math.log10(levels[i]! || 1e-9);
      }
    },
  } satisfies Ears & { hear: unknown };
}

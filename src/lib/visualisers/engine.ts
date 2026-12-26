import type { SectionType, Structure } from "~/lib/structure";
import { drums, ease, ranger } from "./listening";
import { timeline, type Moment, type PlacedSection, type Timeline } from "./timeline";

/** A colour as hue (degrees), saturation and lightness (0 to 100). */
export type Hsl = [number, number, number];
/** Three colours a scene paints with: the main one, a second and a deep one. */
export type Palette = [Hsl, Hsl, Hsl];

/** Each kind of section's colours. Builds warm up, drops run hot, breakdowns go deep and cool. */
export const palettes: Record<SectionType, Palette> = {
  drive: [[186, 72, 52], [160, 62, 46], [212, 64, 30]],
  "drive-break": [[186, 40, 72], [160, 40, 64], [212, 50, 40]],
  build: [[38, 96, 56], [16, 90, 52], [52, 90, 34]],
  "rhythmic-build": [[30, 92, 54], [8, 86, 50], [46, 88, 32]],
  "pre-drop": [[45, 40, 92], [30, 60, 80], [0, 0, 60]],
  drop: [[332, 92, 56], [18, 96, 56], [276, 82, 36]],
  "fake-drop": [[300, 70, 58], [200, 80, 56], [260, 70, 34]],
  "drop-break": [[0, 0, 96], [330, 60, 80], [276, 60, 40]],
  breakdown: [[228, 72, 56], [266, 62, 50], [204, 66, 26]],
  solo: [[290, 72, 58], [190, 80, 56], [250, 60, 30]],
  outro: [[192, 42, 46], [170, 32, 40], [214, 40, 22]],
  unknown: [[200, 24, 62], [180, 20, 50], [220, 24, 28]],
};

/** What a visualiser draws from, once a frame. */
export type Frame = Moment & {
  /** Seconds since the last frame, and a clock that runs only while playing, for motion. */
  dt: number;
  clock: number;
  /** The spectrum in `bandCount` bands from 30 Hz to 16 kHz, 0 to 1, and its low, middle, high and overall level. */
  bands: Float32Array;
  /** The last moment of the sound wave itself, `waveLength` samples from -1 to 1. */
  wave: Float32Array;
  bass: number;
  mid: number;
  treble: number;
  level: number;
  /**
   * Hits heard in the audio itself, on the grid or off it: the kick (lows),
   * snare and claps (mids) and hats (highs). Each jumps toward 1 on a hit, by
   * how hard it was, and falls away within about a tenth of a second.
   */
  kick: number;
  snare: number;
  hat: number;
  /** How loud the sound is against the last few seconds of the track, 0 to 1, whatever the mastering. */
  loudness: number;
  /** Where the sound's weight sits from bass to treble against the last few seconds, 0 to 1: it climbs through a filter sweep. */
  brightness: number;
  /** 1 on each beat, falling away through it; `barPulse` the same on each bar's first beat. */
  pulse: number;
  barPulse: number;
  /** The section's energy (0 to 1), already moving to the next section's through the lead-in so it arrives with it. */
  energy: number;
  /** Tension to release, 0 to 1: through a build, held through the stop before a drop, and climbing over the last two bars into any drop. */
  rise: number;
  /** 1 as a drop lands, falling away over two bars. */
  impact: number;
  /** In a stop or fill: the music holds its breath. */
  stop: boolean;
  /** The section's colours, turning to the next section's through the lead-in. */
  palette: Palette;
  /**
   * The change into the next section, seen coming: the current and next
   * sections' indexes, and `p` running 0 to 1 (eased) through the lead-in to
   * reach 1 on the next section's first beat. Scenes read it through `pick`
   * and `blend`, so what they change lands on the change instead of chasing it.
   */
  change: { from: number; to: number; p: number };
  /** Every section of the track, and its length in seconds. */
  sections: readonly PlacedSection[];
  duration: number;
  /** The track's cover, as WebGL takes a picture, once it has arrived. */
  cover: TexImageSource | Pixels | null;
};

/** A picture as its numbers: red, green, blue and alpha, from the top, in bytes or in light (floats). */
export type Pixels = { data: Uint8Array | Float32Array; width: number; height: number };

export const bandCount = 48;
export const waveLength = 512;

/**
 * A whole number from 0 to `count - 1` that is the same every time for the
 * same `seed` (a section's index, a phrase) and `salt` (a visualiser's own
 * word), so a track looks the same on every play while each part of it differs.
 */
export function vary(seed: number, count: number, salt = 0) {
  let h = Math.imul((seed + 1) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(salt + 7, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x27d4eb2d);
  return ((h ^ (h >>> 13)) >>> 0) % count;
}

const builds = new Set<SectionType>(["build", "rhythmic-build"]);
const drops = new Set<SectionType>(["drop", "fake-drop"]);

/** Eases 0 to 1 in and out, so a change starts gently and settles gently. */
export const smooth = (p: number) => p * p * (3 - 2 * p);

/**
 * 0 until the last `share` of a beat, bar or phrase (from its `phase`), then
 * easing to 1 as it ends: for a move that should arrive on the next one's
 * first beat rather than start there.
 */
export const landing = (phase: number, share: number) => smooth(Math.min(1, Math.max(0, (phase - (1 - share)) / share)));

/**
 * How far through the lead-in to the next section a moment is, 0 to 1 and
 * eased. The lead-in is two bars, or one beat into a drop or a stop (which
 * should land, not fade in; the build before it is the run-up), and never more
 * than half the section it leaves.
 */
function leadIn(moment: Moment) {
  const { next, section, time, beatLength } = moment;
  if (!next) return 0;
  const beats = drops.has(next.type) || next.stop ? 1 : 8;
  const lead = Math.min(beats * beatLength, (next.start - (section?.start ?? 0)) / 2);
  return lead > 0 ? smooth(Math.min(1, Math.max(0, 1 - (next.start - time) / lead))) : 1;
}

/**
 * A pick of `count` variants (see `vary`) for the current section and for the
 * next, with how far the change from one to the other has come. When both
 * sections pick the same, there is nothing to change and `p` is 0.
 */
export function pick(f: Frame, count: number, salt: number) {
  const from = vary(f.change.from, count, salt);
  const to = vary(f.change.to, count, salt);
  return { from, to, p: from === to ? 0 : f.change.p };
}

/** Draws a section's pick of `count` variants, cross-faded into the next section's through the lead-in: `draw` gets each variant with its weight. */
export function blend(f: Frame, count: number, salt: number, draw: (variant: number, weight: number) => void) {
  const { from, to, p } = pick(f, count, salt);
  if (p < 1) draw(from, 1 - p);
  if (p > 0) draw(to, p);
}

/** `a` to `b` by `p`. */
export const mix = (a: number, b: number, p: number) => a + (b - a) * p;

export function mixHsl(from: Hsl, to: Hsl, amount: number): Hsl {
  // Hue the short way round.
  const turn = ((((to[0] - from[0]) % 360) + 540) % 360) - 180;
  return [(from[0] + turn * amount + 360) % 360, from[1] + (to[1] - from[1]) * amount, from[2] + (to[2] - from[2]) * amount];
}

export const css = ([h, s, l]: Hsl, alpha = 1, lighten = 0) => `hsl(${h.toFixed(1)} ${s.toFixed(1)}% ${Math.min(100, l + lighten).toFixed(1)}% / ${alpha})`;

/** What is needed of an `AnalyserNode`. The iOS app has its own, fed from its native mixer. */
export type Ears = Pick<AnalyserNode, "fftSize" | "frequencyBinCount" | "getFloatFrequencyData" | "getFloatTimeDomainData"> & { context: Pick<BaseAudioContext, "sampleRate" | "currentTime"> };

/**
 * An analyser's spectrum in `bandCount` log-spaced bands: into `into` each 0
 * to 1, and into `loud` the same scale unclamped, so loudness still moves on a
 * master loud enough to pin the bands.
 */
function readBands(analyser: Ears, scratch: Float32Array<ArrayBuffer>, into: Float32Array, loud: Float32Array) {
  analyser.getFloatFrequencyData(scratch);
  const binHz = analyser.context.sampleRate / analyser.fftSize;
  for (let band = 0; band < bandCount; band++) {
    const low = 30 * (16000 / 30) ** (band / bandCount);
    const high = 30 * (16000 / 30) ** ((band + 1) / bandCount);
    const first = Math.max(1, Math.floor(low / binHz));
    const last = Math.max(first, Math.min(scratch.length - 1, Math.ceil(high / binHz)));
    let top = -Infinity;
    for (let bin = first; bin <= last; bin++) top = Math.max(top, scratch[bin]!);
    // -85 dB is silence and -25 dB full; highs are quieter in music, so they get a lift.
    loud[band] = Math.max(0, (top + 85 + band * 0.35) / 60);
    into[band] = Math.min(1, loud[band]!);
  }
}

const average = (values: Float32Array, from: number, to: number) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += values[i]!;
  return sum / (to - from);
};

/** What a visualiser hears, frame by frame, and its clock. Kept apart from the track so that both run on through a mix. */
export function hearing() {
  let scratch = new Float32Array(1024);
  const raw = new Float32Array(bandCount);
  const unclamped = new Float32Array(bandCount);
  const bands = new Float32Array(bandCount);
  let samples = new Float32Array(2048);
  const wave = new Float32Array(waveLength);
  let clock = 0;
  let hear: ReturnType<typeof drums> | null = null;
  let heardUntil = -1;
  const loud = ranger(6, 0.08);
  const bright = ranger(8, 0.06);
  let heard = { kick: 0, snare: 0, hat: 0, loudness: 0, brightness: 0 };

  /** The sound as it is `dt` seconds after the last call; without an analyser it stays as it was. */
  return (dt: number, analyser: Ears | null) => {
    clock += dt;
    if (analyser) {
      if (scratch.length !== analyser.frequencyBinCount) scratch = new Float32Array(analyser.frequencyBinCount);
      readBands(analyser, scratch, raw, unclamped);
      // Quick to rise, slower to fall, so bands move smoothly.
      for (let i = 0; i < bandCount; i++) bands[i] = bands[i]! + (raw[i]! - bands[i]!) * ease(dt, raw[i]! > bands[i]! ? 0.03 : 0.18);
      if (samples.length !== analyser.fftSize) samples = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(samples);
      // The drums are heard in the samples that arrived since the last frame, counted by the audio clock.
      const rate = analyser.context.sampleRate;
      hear ??= drums(rate);
      const until = analyser.context.currentTime;
      const fresh = heardUntil < 0 ? 0 : Math.min(samples.length, Math.max(0, Math.round((until - heardUntil) * rate)));
      heardUntil = until;
      const hits = hear(samples.subarray(samples.length - fresh));
      // The latest 2048 samples (about 45 ms, a few cycles of the bass), averaged down rather than picked, so treble can't alias into noise.
      const span = Math.min(samples.length, 2048);
      const group = span / waveLength;
      const first = samples.length - span;
      for (let i = 0; i < waveLength; i++) {
        let sum = 0;
        for (let k = 0; k < group; k++) sum += samples[first + Math.floor(i * group) + k]!;
        wave[i] = sum / group;
      }
      let [total, weighted] = [0, 0];
      for (let i = 0; i < bandCount; i++) [total, weighted] = [total + unclamped[i]!, weighted + unclamped[i]! * i];
      heard = {
        ...hits,
        loudness: heard.loudness + (loud(total / bandCount, dt) - heard.loudness) * ease(dt, 0.06),
        brightness: heard.brightness + (bright(total > 0.5 ? weighted / total / bandCount : 0, dt) - heard.brightness) * ease(dt, 0.15),
      };
    }
    return {
      dt,
      clock,
      bands,
      wave,
      bass: average(bands, 0, 10),
      mid: average(bands, 10, 30),
      treble: average(bands, 30, bandCount),
      level: average(bands, 0, bandCount),
      ...heard,
    };
  };
}

/**
 * Turns a playing track into frames: its structure (`timeline`) read at the
 * playhead, and the live spectrum from an analyser on its audio. One a track;
 * make another when the track changes, on the same `hear`.
 */
export function director(structure: Structure, duration: number, hear = hearing()) {
  const line: Timeline = timeline(structure, duration);
  let lastDrop = -1;
  let impact = 0;

  return {
    timeline: line,
    /** The frame at `time` seconds into the track, `dt` seconds after the last; without an analyser the spectrum stays still. */
    frame(time: number, dt: number, analyser: Ears | null, cover: Frame["cover"] = null): Frame {
      const sound = hear(dt, analyser);
      const moment = line.at(time);
      const { section, next } = moment;
      const type = section?.type ?? "unknown";
      // Read straight from where the track is, not eased toward it, so a change lands on its beat and a seek lands at once.
      const p = leadIn(moment);
      const into = next ?? section;
      const energy = mix(section?.energy ?? into?.energy ?? 0.3, into?.energy ?? 0.3, p);
      const palette = palettes[type].map((colour, i) => mixHsl(colour, palettes[into?.type ?? type][i]!, p)) as Palette;
      const intoDrop = next !== null && drops.has(next.type);
      const rise = builds.has(type) ? moment.sectionPhase : intoDrop && type === "pre-drop" ? 1 : intoDrop ? Math.min(1, Math.max(0, 1 - (next.start - time) / (moment.beatLength * 8))) : 0;
      const from = section?.index ?? next?.index ?? 0;
      if (section && drops.has(section.type) && section.index !== lastDrop && time - section.start < moment.beatLength * 2) {
        lastDrop = section.index;
        impact = 1;
      }
      impact *= 1 - ease(dt, moment.beatLength * 4);
      const pulse = Math.exp(-moment.beatPhase * 5);
      return {
        ...moment,
        ...sound,
        pulse: section?.stop ? pulse * 0.3 : pulse,
        barPulse: moment.barBeat === 0 ? pulse : 0,
        energy,
        rise,
        impact,
        stop: section?.stop ?? false,
        palette,
        change: { from, to: next?.index ?? from, p },
        sections: line.sections,
        duration,
        cover,
      };
    },
  };
}

export type Director = ReturnType<typeof director>;

/** A dial a visualiser offers for tuning. */
export type Dial = { label: string; min: number; max: number; step: number; value: number };

/** A visualiser drawing on one canvas. `resize` gets its size in device pixels. */
export type Scene<Values> = { draw(frame: Frame, values: Values): void; resize(width: number, height: number): void; dispose?(): void };

export type Visualiser<Dials extends Record<string, Dial> = Record<string, Dial>> = {
  id: string;
  name: string;
  /** What it looks like and how it follows the music, shown beside its name. */
  about: string;
  /** Drawn with a canvas's 2D context, and not in the `studio`: an Apple TV has a different canvas for each. */
  flat?: boolean;
  dials: Dials;
  create(canvas: HTMLCanvasElement): Scene<{ [K in keyof Dials]: number }>;
};

/** Defines a visualiser with its dials' values typed from the dials. */
export const defineVisualiser = <Dials extends Record<string, Dial>>(visualiser: Visualiser<Dials>) => visualiser as unknown as Visualiser;

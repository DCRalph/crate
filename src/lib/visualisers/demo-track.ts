import type { Section, SectionType, Structure } from "~/lib/structure";

/**
 * A three-minute house track synthesised in the browser from a structure
 * written out here, so visualisers can be tried with every kind of section
 * (drive, build, stop, drop, breakdown, outro) before any track is analysed.
 * Its structure is exact by construction, as the model's would be on a real track.
 */

const bpm = 124;
const beat = 60 / bpm;
const start = 0.1;

/** The sections in order, with how many beats each lasts and its energy. */
const plan: [SectionType, number, number][] = [
  ["drive", 64, 0.34],
  ["build", 31, 0.42],
  ["pre-drop", 1, 0.2],
  ["drop", 62, 0.56],
  ["drop-break", 2, 0.3],
  ["drop", 32, 0.58],
  ["breakdown", 64, 0.22],
  ["build", 31, 0.46],
  ["pre-drop", 1, 0.2],
  ["drop", 64, 0.62],
  ["outro", 32, 0.3],
];
const stops = new Set<SectionType>(["pre-drop", "drop-break"]);

const sections: Section[] = [];
for (let at = 0, i = 0; i < plan.length; at += plan[i]![1], i++) {
  const [type, , energy] = plan[i]!;
  sections.push({ beat: at, type, confidence: 1, energy, stop: stops.has(type) });
}
const beatCount = plan.reduce((sum, [, beats]) => sum + beats, 0);

export const demoStructure: Structure = {
  runs: { grid: "demo", sections: "demo" },
  bpm,
  steady: true,
  confidence: 1,
  beats: Array.from({ length: beatCount }, (_, i) => start + i * beat),
  bars: Array.from({ length: beatCount / 4 }, (_, i) => i * 4),
  sections,
};
export const demoDuration = start + beatCount * beat + 2;

/** A minor, F, C, G: one chord a bar, as frequencies of its notes. */
const chords = [
  [220, 261.63, 329.63],
  [174.61, 220, 261.63],
  [261.63, 329.63, 392],
  [196, 246.94, 293.66],
];

/** Renders the demo track to audio. Takes a second or two. */
export async function renderDemo(): Promise<AudioBuffer> {
  const rate = 32000;
  const ctx = new OfflineAudioContext(1, Math.ceil(demoDuration * rate), rate);
  const master = ctx.createDynamicsCompressor();
  master.threshold.value = -14;
  master.ratio.value = 4;
  master.connect(ctx.destination);
  const noise = ctx.createBuffer(1, rate, rate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

  const envelope = (t: number, peak: number, attack: number, decay: number) => {
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(peak, t + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    gain.connect(master);
    return gain;
  };
  const noiseHit = (t: number, peak: number, decay: number, type: BiquadFilterType, freq: number) => {
    const source = ctx.createBufferSource();
    source.buffer = noise;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    source.connect(filter).connect(envelope(t, peak, 0.002, decay));
    source.start(t, Math.random() * 0.5, decay + 0.05);
  };
  const kick = (t: number, peak = 0.9) => {
    const osc = ctx.createOscillator();
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    osc.connect(envelope(t, peak, 0.003, 0.32));
    osc.start(t);
    osc.stop(t + 0.4);
  };
  const tone = (t: number, freq: number, length: number, peak: number, cutoff: number, type: OscillatorType = "sawtooth") => {
    const filter = ctx.createBiquadFilter();
    filter.frequency.value = cutoff;
    filter.Q.value = 4;
    filter.connect(envelope(t, peak, 0.01, length));
    for (const detune of [-8, 8]) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      osc.detune.value = detune;
      osc.connect(filter);
      osc.start(t);
      osc.stop(t + length + 0.05);
    }
  };

  for (const [index, section] of sections.entries()) {
    const end = sections[index + 1]?.beat ?? beatCount;
    const length = end - section.beat;
    if (section.stop) continue;
    if (section.type === "build") {
      // A rising wash of noise over the whole build.
      const source = ctx.createBufferSource();
      source.buffer = noise;
      source.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.Q.value = 3;
      const t0 = start + section.beat * beat;
      const t1 = start + end * beat;
      filter.frequency.setValueAtTime(300, t0);
      filter.frequency.exponentialRampToValueAtTime(9000, t1);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.35, t1);
      source.connect(filter).connect(gain).connect(master);
      source.start(t0);
      source.stop(t1);
    }
    for (let b = section.beat; b < end; b++) {
      const t = start + b * beat;
      const along = (b - section.beat) / length;
      const inBar = b % 4;
      const chord = chords[Math.floor(b / 4) % 4]!;
      const drop = section.type === "drop";
      if (drop && b === section.beat) noiseHit(t, 0.5, 1.8, "highpass", 3000);
      if (section.type === "drive" || drop || section.type === "outro") {
        kick(t);
        noiseHit(t + beat / 2, drop ? 0.22 : 0.14, 0.05, "highpass", 8000);
        if (drop) noiseHit(t + beat / 4, 0.08, 0.03, "highpass", 10000);
        if (drop) noiseHit(t + (3 * beat) / 4, 0.08, 0.03, "highpass", 10000);
        if (inBar % 2 === 1) noiseHit(t, 0.35, 0.14, "bandpass", 1600);
        if (section.type !== "outro") tone(t + beat / 2, chord[0]! / 4, beat * 0.4, drop ? 0.5 : 0.3, drop ? 900 : 500);
      }
      if (section.type === "build") {
        // Claps that double up through the build: quarters, eighths, then sixteenths.
        const per = along < 0.5 ? 1 : along < 0.75 ? 2 : 4;
        for (let k = 0; k < per; k++) noiseHit(t + (k * beat) / per, 0.12 + along * 0.3, 0.08, "bandpass", 1400 + along * 1500);
        if (along < 0.5) kick(t, 0.6);
      }
      if ((section.type === "breakdown" || section.type === "build" || drop) && inBar === 0) {
        const cutoff = section.type === "breakdown" ? 700 : section.type === "build" ? 600 + along * 3000 : 2600;
        for (const freq of chord) tone(t, freq, beat * 4, section.type === "breakdown" ? 0.12 : 0.08, cutoff);
      }
      if (section.type === "breakdown" && inBar === 0 && b % 8 === 0) tone(t, chord[2]! * 2, beat * 2, 0.08, 3000, "triangle");
    }
  }
  return ctx.startRendering();
}

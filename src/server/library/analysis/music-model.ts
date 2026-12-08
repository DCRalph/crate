import "server-only";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

import { env } from "~/env";
import { gridOf, type GridConfig } from "./grid";
import { gridFeatures, melSpectrogram, type MelConfig, type MelFrames } from "./mel";
import { sectionTypes, type Structure } from "~/lib/structure";
import { beatFeatureCount, beatFeatures, decodeSections, type SectionDecodeConfig } from "./sections";

/**
 * Prolink Lights' music-model, run at analysis time. GRID_MODEL_DIR names a
 * folder holding a model export; its weights aren't part of Crate.
 *
 * - `grid.onnx` and `grid.json` (required): the beat grid network, which reads
 *   a track's log-mel and gives, for every frame, how likely a beat and a bar
 *   line are. Decoded to the track's beats, bar lines and tempo (`grid.ts`).
 * - `sections.onnx` and `model.json` (optional): the per-beat section model,
 *   which reads the track on that grid and names its sections (drop, build,
 *   breakdown...) with an energy each (`sections.ts`).
 */

const mel = z.object({ sampleRate: z.number(), nFft: z.number(), hopLength: z.number(), nMels: z.number(), fMin: z.number(), fMax: z.number(), logFloor: z.number() });

const gridManifest = z.object({
  run: z.string(),
  mel,
  features: z.object({ count: z.number(), framesPerSecond: z.number() }),
  outputs: z.object({ beat: z.number(), bar: z.number() }),
  decode: z.object({
    min_bpm: z.number(),
    max_bpm: z.number(),
    peak: z.number(),
    strong: z.number(),
    merge: z.number(),
    reach: z.number(),
    reach_floor: z.number(),
    window_beats: z.number(),
    window_peaks: z.number(),
    window_share: z.number(),
    steady_share: z.number(),
    bad_windows: z.number(),
    slowest_within: z.number(),
    tightness: z.number(),
    min_peaks: z.number(),
    same_beats: z.number(),
    fast_bpm: z.number(),
    tempo_window: z.number(),
    tempo_reach: z.number(),
    bar_switch: z.number(),
  }),
});

const sectionsManifest = z.object({
  // The decode here is the format 4 one; another would be read wrong without a word.
  format: z.literal(4),
  run: z.string(),
  mel,
  features: z.object({ stepsPerBeat: z.number(), window: z.number(), count: z.number() }),
  outputs: z.object({ start: z.number(), labels: z.number(), energy: z.number(), stop: z.number() }),
  labels: z.array(z.string()).refine((labels) => labels.join() === sectionTypes.join(), "its labels aren't the ones Crate decodes"),
  stopLabels: z.array(z.enum(sectionTypes)),
  startThreshold: z.number(),
  stopThreshold: z.number(),
});

type Session = Awaited<ReturnType<(typeof import("onnxruntime-node"))["InferenceSession"]["create"]>>;

type SectionModel = { run: string; features: z.infer<typeof sectionsManifest>["features"]; decode: SectionDecodeConfig; session: Session };

type MusicModel = {
  run: string;
  mel: MelConfig;
  fps: number;
  width: number;
  columns: { beat: number; bar: number };
  decode: GridConfig;
  session: Session;
  sections: SectionModel | null;
};

/** The grid network reads this many frames at once (ten minutes), with this many either side for context, so a long file costs no more memory than a track. */
const chunk = 45_000;
const context = 2_400;

/** Fewer beats than this is not a grid the section model can read a track on. */
const minBeats = 8;

// Loaded once and kept across dev hot reloads. A failed load is remembered too, and said once.
const state = globalThis as unknown as { crateMusicModel?: Promise<MusicModel | null> };

const sameMel = (a: MelConfig, b: MelConfig) => (Object.keys(a) as (keyof MelConfig)[]).every((key) => a[key] === b[key]);

const exists = (file: string) => access(file).then(() => true, () => false);

/** One thread each: tracks are already analysed several at a time. */
async function open(file: string) {
  const ort = await import("onnxruntime-node");
  return ort.InferenceSession.create(file, { executionProviders: ["cpu"], intraOpNumThreads: 1, interOpNumThreads: 1 });
}

async function loadSections(dir: string, gridMel: MelConfig): Promise<SectionModel | null> {
  if (!(await exists(path.join(dir, "model.json"))) || !(await exists(path.join(dir, "sections.onnx")))) return null;
  try {
    const found = sectionsManifest.parse(JSON.parse(await readFile(path.join(dir, "model.json"), "utf8")));
    if (!sameMel(found.mel, gridMel)) throw new Error("its mel settings aren't the grid model's.");
    if (found.features.count !== beatFeatureCount(found.features, found.mel.nMels)) throw new Error(`it reads ${found.features.count} numbers a beat, and its settings give ${beatFeatureCount(found.features, found.mel.nMels)}.`);
    return {
      run: found.run,
      features: found.features,
      decode: { outputs: found.outputs, stopLabels: found.stopLabels, startThreshold: found.startThreshold, stopThreshold: found.stopThreshold },
      session: await open(path.join(dir, "sections.onnx")),
    };
  } catch (error) {
    console.error(`[analysis] the section model in ${dir} couldn't be loaded, so tracks get a beat grid without sections:`, error);
    return null;
  }
}

async function load(dir: string): Promise<MusicModel | null> {
  try {
    const found = gridManifest.parse(JSON.parse(await readFile(path.join(dir, "grid.json"), "utf8")));
    const d = found.decode;
    return {
      run: found.run,
      mel: found.mel,
      fps: found.features.framesPerSecond,
      width: found.features.count,
      columns: found.outputs,
      decode: {
        minBpm: d.min_bpm,
        maxBpm: d.max_bpm,
        peak: d.peak,
        strong: d.strong,
        merge: d.merge,
        reach: d.reach,
        reachFloor: d.reach_floor,
        windowBeats: d.window_beats,
        windowPeaks: d.window_peaks,
        windowShare: d.window_share,
        steadyShare: d.steady_share,
        badWindows: d.bad_windows,
        slowestWithin: d.slowest_within,
        tightness: d.tightness,
        minPeaks: d.min_peaks,
        sameBeats: d.same_beats,
        fastBpm: d.fast_bpm,
        tempoWindow: d.tempo_window,
        tempoReach: d.tempo_reach,
        barSwitch: d.bar_switch,
      },
      session: await open(path.join(dir, "grid.onnx")),
      sections: await loadSections(dir, found.mel),
    };
  } catch (error) {
    console.error(`[analysis] the beat grid model in ${dir} couldn't be loaded, so tempos come from tags only:`, error);
    return null;
  }
}

/** The music model, loaded on first use. Null when GRID_MODEL_DIR isn't set or the grid model in it can't be loaded. */
export function musicModel(): Promise<MusicModel | null> {
  if (!env.GRID_MODEL_DIR) return Promise.resolve(null);
  return (state.crateMusicModel ??= load(env.GRID_MODEL_DIR));
}

/** What the model can measure: nothing (no model), a beat grid, or a beat grid and its sections. */
export async function modelReach() {
  const model = await musicModel();
  return model ? (model.sections ? "sections" : "grid") : null;
}

/** The sample rate the model reads audio at, or null without a model. */
export async function modelSampleRate() {
  return (await musicModel())?.mel.sampleRate ?? null;
}

const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

/** `[frames, outputs]` logits for a track's grid features, run a stretch at a time past `chunk` frames. */
async function gridLogits(model: MusicModel, features: Float32Array, frames: number) {
  const ort = await import("onnxruntime-node");
  const run = async (first: number, count: number) => {
    const output = await model.session.run({ features: new ort.Tensor("float32", features.subarray(first * model.width, (first + count) * model.width), [count, model.width]) });
    const logits = output.logits?.data;
    if (!(logits instanceof Float32Array)) throw new Error("The grid model gave no logits.");
    return logits;
  };
  if (frames <= chunk + 2 * context) return run(0, frames);
  const columns = (await run(0, 1)).length;
  const out = new Float32Array(frames * columns);
  for (let first = 0; first < frames; first += chunk) {
    const low = Math.max(0, first - context);
    const high = Math.min(frames, first + chunk + context);
    const part = await run(low, high - low);
    const kept = Math.min(chunk, frames - first);
    out.set(part.subarray((first - low) * columns, (first - low + kept) * columns), first * columns);
  }
  return out;
}

async function sectionsOf(sections: SectionModel, frames: MelFrames, beats: number[], fps: number) {
  if (beats.length < minBeats) return [];
  const ort = await import("onnxruntime-node");
  const output = await sections.session.run({ features: new ort.Tensor("float32", beatFeatures(frames, beats, fps, sections.features), [beats.length, sections.features.count]) });
  const logits = output.logits;
  if (!logits || !(logits.data instanceof Float32Array)) throw new Error("The section model gave no logits.");
  return decodeSections(logits.data, logits.dims[1]!, sections.decode).map((section) => ({
    ...section,
    confidence: round(section.confidence, 3),
    energy: round(section.energy, 3),
  }));
}

/** Mono samples at the model's sample rate to the track's structure. Null without a model. */
export async function listen(samples: Float32Array): Promise<Structure | null> {
  const model = await musicModel();
  if (!model) return null;
  const frames = melSpectrogram(samples, model.mel);
  if (2 * frames.mels !== model.width) throw new Error(`The grid model reads ${model.width} numbers a frame; its mel settings give ${2 * frames.mels}.`);
  const logits = await gridLogits(model, gridFeatures(frames), frames.frames);
  const columns = logits.length / frames.frames;
  const curve = (column: number) => Float64Array.from({ length: frames.frames }, (_, frame) => 1 / (1 + Math.exp(-logits[frame * columns + column]!)));
  const duration = frames.frames / model.fps;
  const grid = gridOf(curve(model.columns.beat), curve(model.columns.bar), model.fps, duration, model.decode);
  const beats = (grid?.beats ?? []).filter((time) => time >= 0 && time < duration);
  return {
    runs: { grid: model.run, sections: model.sections?.run ?? null },
    bpm: grid ? round(grid.bpm, 2) : 0,
    steady: grid?.steady ?? false,
    confidence: grid ? round(grid.confidence, 3) : 0,
    beats: beats.map((time) => round(time, 3)),
    bars: (grid?.bars ?? []).filter((index) => index < beats.length),
    sections: model.sections ? await sectionsOf(model.sections, frames, beats, model.fps) : null,
  };
}

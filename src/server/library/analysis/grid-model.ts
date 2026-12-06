import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

import { env } from "~/env";
import { gridFeatures, melSpectrogram, type MelConfig } from "./mel";
import { tempoOf, type Tempo, type TempoConfig } from "./tempo";

/**
 * The beat grid model, from Prolink Lights' music-model: a network that reads
 * a track's log-mel and gives, for every frame, how likely a beat and a bar
 * line are. Its weights aren't part of Crate; GRID_MODEL_DIR names a folder
 * holding an export's `grid.onnx` and `grid.json` (the manifest with the mel
 * settings and the decode settings it was tuned with).
 */

const manifest = z.object({
  run: z.string(),
  mel: z.object({ sampleRate: z.number(), nFft: z.number(), hopLength: z.number(), nMels: z.number(), fMin: z.number(), fMax: z.number(), logFloor: z.number() }),
  features: z.object({ count: z.number(), framesPerSecond: z.number() }),
  outputs: z.object({ beat: z.number() }),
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
    min_peaks: z.number(),
    fast_bpm: z.number(),
  }),
});

type Session = Awaited<ReturnType<(typeof import("onnxruntime-node"))["InferenceSession"]["create"]>>;
type GridModel = { run: string; mel: MelConfig; fps: number; width: number; beatColumn: number; decode: TempoConfig; session: Session };

// Loaded once and kept across dev hot reloads. A failed load is remembered too, and said once.
const state = globalThis as unknown as { crateGridModel?: Promise<GridModel | null> };

async function load(dir: string): Promise<GridModel | null> {
  try {
    const found = manifest.parse(JSON.parse(await readFile(path.join(dir, "grid.json"), "utf8")));
    const ort = await import("onnxruntime-node");
    // One thread each: tracks are already analysed several at a time.
    const session = await ort.InferenceSession.create(path.join(dir, "grid.onnx"), { executionProviders: ["cpu"], intraOpNumThreads: 1, interOpNumThreads: 1 });
    const d = found.decode;
    return {
      run: found.run,
      mel: found.mel,
      fps: found.features.framesPerSecond,
      width: found.features.count,
      beatColumn: found.outputs.beat,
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
        minPeaks: d.min_peaks,
        fastBpm: d.fast_bpm,
      },
      session,
    };
  } catch (error) {
    console.error(`[analysis] the beat grid model in ${dir} couldn't be loaded, so tempos come from tags only:`, error);
    return null;
  }
}

/** The beat grid model, loaded on first use. Null when GRID_MODEL_DIR isn't set or the model in it can't be loaded. */
export function gridModel(): Promise<GridModel | null> {
  if (!env.GRID_MODEL_DIR) return Promise.resolve(null);
  return (state.crateGridModel ??= load(env.GRID_MODEL_DIR));
}

/** The sample rate the model reads audio at, or null without a model. */
export async function gridSampleRate() {
  return (await gridModel())?.mel.sampleRate ?? null;
}

/**
 * The tempo of mono samples at the model's sample rate. Null without a model;
 * a tempo of 0 is music the model hears no beat in.
 */
export async function measureTempo(samples: Float32Array): Promise<Tempo | null> {
  const model = await gridModel();
  if (!model) return null;
  const mel = melSpectrogram(samples, model.mel);
  if (2 * mel.mels !== model.width) throw new Error(`The grid model reads ${model.width} numbers a frame; its mel settings give ${2 * mel.mels}.`);
  const ort = await import("onnxruntime-node");
  const output = await model.session.run({ features: new ort.Tensor("float32", gridFeatures(mel), [mel.frames, model.width]) });
  const logits = output.logits?.data;
  if (!(logits instanceof Float32Array)) throw new Error("The grid model gave no logits.");
  const columns = logits.length / mel.frames;
  const beat = Float64Array.from({ length: mel.frames }, (_, frame) => 1 / (1 + Math.exp(-logits[frame * columns + model.beatColumn]!)));
  return tempoOf(beat, model.fps, model.decode) ?? { bpm: 0, confidence: 0, steady: false };
}

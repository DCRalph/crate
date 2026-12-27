import { movesAt, type Channel } from "./moves";
import { cutUnder, entersAt, glideSeconds, type MixPlan } from "./plan";

/** One thing done in a mix: which deck's knob is turned, and from when until when, in seconds into the outgoing track. */
export type Cue = { deck: "out" | "into"; knob: keyof Channel | "tempo"; from: number; to: number; label: string };

/**
 * Everything `movesAt` does in a mix, and the tempo glides around it, as a
 * list in the order it starts: for showing what is about to happen. The times
 * are the ones the knobs move by (`cues.test.ts` holds the two together).
 */
export function cuesOf(plan: MixPlan): Cue[] {
  const { kind, start, swap, end, beat, harmonic, inStep, drums, speed, rate } = plan;
  const lead = swap - start;
  const cues: Cue[] = [];
  const add = (deck: Cue["deck"], knob: Cue["knob"], from: number, to: number, label: string) => cues.push({ deck, knob, from, to, label });

  if (speed !== 1) add("out", "tempo", plan.glide, entersAt(plan), speed > 1 ? "Speeds up" : "Slows down");
  if (kind === "cut") {
    add("out", "filter", start, swap, drums ? "Filter lifts the bass away" : "Filter closes");
    add("into", "fader", swap - (drums ? 0.5 : cutUnder) * beat, swap, "Comes in");
    if (drums) add("out", "fader", swap - beat / 4, swap + beat / 4, "Cut");
    else add("out", "fader", swap - 4 * beat, end, "Fades out");
  } else {
    const melody = harmonic ? start + lead / 4 : swap - 4 * beat;
    add("into", "fader", start, start + lead * 0.6, inStep ? "Comes in, no bass" : "Comes in, no bass or hats");
    if (inStep) add("into", "high", start + lead * 0.1, start + lead * 0.8, "Highs up");
    else add("into", "high", swap - beat / 2, swap, "Hats in");
    add("into", "mid", melody, swap, "Mids up");
    add("out", "mid", melody, swap, "Mids down");
    if (inStep) add("out", "high", start + lead / 2, swap, "Highs down");
    else add("out", "high", swap - beat / 2, swap, "Hats out");
    add("out", "low", swap - beat / 2, swap, "Bass out");
    add("into", "low", swap - beat / 2, swap, "Bass in");
    add("out", "filter", swap, end, "Filters out");
    add("out", "fader", swap, end, "Fades out");
  }
  const matched = rate * speed;
  if (Math.abs(matched - 1) > 0.002) add("into", "tempo", end, end + glideSeconds(matched) / rate, "Back to its own tempo");
  return cues.sort((a, b) => a.from - b.from);
}

/** What is being done `t` seconds into the outgoing track, and what comes after, with how many beats off each is (0 once it is under way). */
export const cuesFrom = (cues: readonly Cue[], plan: MixPlan, t: number) =>
  cues.filter((cue) => cue.to > t).map((cue) => ({ cue, beats: Math.max(0, Math.ceil((cue.from - t) / plan.beat - 1e-6)) }));

/** Where a knob is headed: the next cue for it that hasn't started, and where that leaves it. */
export function headedFor(cues: readonly Cue[], plan: MixPlan, t: number, deck: Cue["deck"], knob: keyof Channel) {
  const next = cuesFrom(cues, plan, t).find(({ cue, beats }) => cue.deck === deck && cue.knob === knob && beats > 0);
  return next ? { beats: next.beats, value: movesAt(plan, next.cue.to)[deck][knob] } : null;
}

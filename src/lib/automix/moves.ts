import { cutUnder, type MixPlan } from "./plan";

/** One channel of a DJ mixer. */
export type Channel = {
  /** The channel fader, 0 to 1. */
  fader: number;
  /** The three EQ knobs, in dB. 0 is flat, `kill` is all the way down. */
  low: number;
  mid: number;
  high: number;
  /** The filter knob: 0 is off, down to -1 closes a low-pass, up to 1 a high-pass. */
  filter: number;
};

/** An EQ knob turned all the way down. */
export const kill = -36;
/**
 * How far the mixer turns everything down while Automix is on: 3 dB. Tracks
 * are mastered to the very top of the range. A change of speed adds to their
 * peaks, and so does a second track, and a limiter that has to push all of
 * that back down can be heard working.
 */
export const headroom = 10 ** (-3 / 20);
export const flat: Channel = { fader: 1, low: 0, mid: 0, high: 0, filter: 0 };

/** How far `t` is from `from` to `to`, 0 to 1. */
const along = (t: number, from: number, to: number) => (to <= from ? Number(t >= to) : Math.min(1, Math.max(0, (t - from) / (to - from))));
const blend = (a: number, b: number, share: number) => a + (b - a) * share;

/**
 * Where both channels' knobs are `t` seconds into the outgoing track. Pure, so
 * a mix can be picked up at any moment of it: after a pause, or a busy page.
 */
export function movesAt(plan: MixPlan, t: number): { out: Channel; into: Channel } {
  const { start, swap, end, beat, harmonic, inStep, drums } = plan;
  if (plan.kind === "cut") {
    const sweep = along(t, start, swap);
    // Lifted away when drums come next, so the bass comes back with them. A quiet start comes up from under the old track, which sinks into it.
    if (drums) return { out: { ...flat, fader: 1 - along(t, swap - beat / 4, swap + beat / 4), filter: 0.75 * sweep }, into: { ...flat, fader: Number(t >= swap - beat / 2) } };
    return { out: { ...flat, fader: 1 - along(t, swap - 4 * beat, end), filter: -0.75 * sweep }, into: { ...flat, fader: along(t, swap - cutUnder * beat, swap) } };
  }
  const bringIn = along(t, start, swap);
  const takeOut = along(t, swap, end);
  // The basslines change places over half a beat, done as the phrase starts: two at once is mud.
  const bass = along(t, swap - beat / 2, swap);
  // Melodies that may clash are kept apart: the incoming one's is held down until just before the swap.
  const melody = harmonic ? along(bringIn, 0.25, 1) : along(t, swap - 4 * beat, swap);
  // Hats that would stumble over each other are never up together: they change places with the basslines.
  const out: Channel = {
    fader: 1 - takeOut,
    low: blend(0, kill, bass),
    mid: blend(blend(0, harmonic ? -6 : -12, melody), -18, takeOut),
    high: inStep ? blend(blend(0, -4, along(bringIn, 0.5, 1)), -12, takeOut) : blend(0, kill, bass),
    filter: 0.6 * takeOut,
  };
  const into: Channel = {
    fader: along(bringIn, 0, 0.6),
    low: blend(kill, 0, bass),
    mid: blend(harmonic ? -10 : -20, 0, melody),
    high: inStep ? blend(-14, 0, along(bringIn, 0.1, 0.8)) : blend(kill, 0, bass),
    filter: 0,
  };
  // Two full tracks at once are louder than either, so the pair is kept near the power of one. A track without its bass counts for half.
  const power = Math.max(1, Math.hypot(out.fader, into.fader * (0.5 + bass / 2)));
  return { out: { ...out, fader: out.fader / power }, into: { ...into, fader: into.fader / power } };
}

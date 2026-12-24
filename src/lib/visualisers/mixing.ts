import type { MixState } from "~/lib/automix/moment";
import { mix, mixHsl, palettes, smooth, type Frame, type Palette } from "./engine";
import type { Timeline } from "./timeline";

/** Beats before the swap over which the picture turns to the next track. */
const turnBeats = 8;
const clamp = (value: number) => Math.min(1, Math.max(0, value));

/**
 * A frame of the current track with the mix it is in drawn into it, so every
 * visualiser follows a mix without knowing of one. While the next track comes
 * up, its colour comes in as the second one. Over the last two bars before the
 * swap the picture turns to the next track's section there, the way it turns
 * to any section, and tension builds, so that it lands on the swap. `other` is
 * the track the current one is mixed with.
 */
export function withMix(frame: Frame, { plan, swapped }: MixState, other: Timeline): Frame {
  if (swapped) {
    const since = (frame.time - plan.cue) / (plan.beat * plan.rate);
    // The same fall as a drop's own: away over two bars.
    return since < 0 ? frame : { ...frame, impact: Math.max(frame.impact, Math.exp(-since / 4)) };
  }
  const { section, next } = other.at(plan.cue);
  const into = section ?? next;
  if (!into || frame.time < plan.start) return frame;
  const near = clamp(1 - (plan.swap - frame.time) / (turnBeats * plan.beat));
  const p = smooth(near);
  const share = clamp((frame.time - plan.start) / (plan.swap - plan.start));
  const colours = palettes[into.type];
  const [main, second, deep] = frame.palette.map((colour, i) => mixHsl(colour, colours[i]!, p)) as Palette;
  const turned = near > 0 && { next: { ...into, start: plan.swap }, change: { from: frame.change.from, to: into.index, p } };
  return {
    ...frame,
    ...turned,
    palette: [main, mixHsl(second, colours[0], share * (1 - p)), deep],
    energy: mix(frame.energy, into.energy, p),
    rise: Math.max(frame.rise, near * (plan.drums ? 1 : 0.5)),
  };
}

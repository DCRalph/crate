import { movesAt, type Channel } from "~/lib/automix/moves";
import { entersAt, glideSeconds, type MixPlan } from "~/lib/automix/plan";

/** How often the knobs are written down, in seconds of the outgoing track. The mixer moves them evenly in between. */
const step = 0.05;
const written = ({ fader, low, mid, high, filter }: Channel) => [fader, low, mid, high, filter];

/**
 * A mix as the native mixer takes it (`modules/mixer`): the plan's times, and
 * where every knob is at each step from its start to its end. It is worked out
 * here, by the same code as the website's, and run there, so that a mix stays
 * on the beat with the phone locked.
 */
export function scriptOf(plan: MixPlan, out: 0 | 1) {
  const { speed, rate, glide, start, swap, end, cue } = plan;
  // A step either side, so that both ends of a cut's quick moves are in it.
  const from = start - step;
  const steps = Array.from({ length: Math.ceil((end - from) / step) + 2 }, (_, i) => movesAt(plan, from + i * step));
  return {
    out,
    glide,
    enters: entersAt(plan),
    swap,
    end,
    cue,
    speed,
    rate,
    outEase: glideSeconds(speed),
    intoEase: glideSeconds(rate * speed),
    from,
    step,
    outKnobs: steps.flatMap((knobs) => written(knobs.out)),
    intoKnobs: steps.flatMap((knobs) => written(knobs.into)),
  };
}
export type MixScript = ReturnType<typeof scriptOf>;

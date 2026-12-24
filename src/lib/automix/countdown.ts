import type { MixPlan } from "./plan";

/** Beats in the row of lights that count towards a change. */
export const phraseLights = 16;

/**
 * What a mix is waiting for, `t` seconds into the outgoing track, and how many
 * beats off it is: its start, then the swap, then the end of the last track.
 * `light` is which of `phraseLights` the count is on, so the last one is the
 * beat right before.
 */
export function countdown(plan: MixPlan, t: number) {
  const until = t < plan.start ? "start" : t < plan.swap ? "swap" : "end";
  const beats = Math.max(0, Math.ceil((plan[until] - t) / plan.beat - 1e-6));
  return { until, beats, light: beats ? phraseLights - 1 - ((beats - 1) % phraseLights) : phraseLights } as const;
}

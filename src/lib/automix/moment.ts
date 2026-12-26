import { countdown } from "./countdown";
import { cuesFrom, type Cue } from "./cues";
import type { MixPlan } from "./plan";

/** A mix as it stands: the plan, and whether the next track has taken over yet. */
export type MixState = { plan: MixPlan; swapped: boolean };

/**
 * Where both tracks of a mix are, from where the current one is (`now`, which
 * after the swap is the incoming one), all in seconds of the track they are
 * about. The other is where the plan has it, not where its deck says it is:
 * that is set going a moment before it is heard and only then brought into
 * step, which would be seen. `count` is what is counted down to.
 */
export function momentOf({ plan, swapped }: MixState, now: number) {
  const outAt = swapped ? plan.swap + (now - plan.cue) / plan.rate : now;
  const intoAt = swapped ? now : plan.cue + (now - plan.swap) * plan.rate;
  // Taken over before its time: the last track is all but gone.
  const cutShort = swapped && outAt < plan.swap - plan.beat;
  return { outAt, intoAt, count: countdown(plan, cutShort ? Infinity : outAt) };
}

/** Minutes and seconds, "3:05". Not `~/lib/format`'s, which needs more of `Intl` than the iOS app has. */
export function clock(seconds: number) {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** Furthest off a move is counted in beats. Before that it is told by the clock. */
const countedBeats = 64;

/**
 * `most` moves of a mix, in words: what, on which deck, and when. What is
 * under way comes first, but never crowds out the next two.
 */
export function movesAhead(cues: readonly Cue[], plan: MixPlan, outAt: number, most: number) {
  const left = cuesFrom(cues, plan, outAt);
  const underWay = left.filter(({ beats }) => beats === 0);
  const ahead = left.filter(({ beats }) => beats > 0).slice(0, Math.max(2, most - underWay.length));
  return [...underWay.slice(-(most - ahead.length)), ...ahead].map(({ cue, beats }) => {
    const counted = beats <= countedBeats;
    return {
      key: `${cue.deck}-${cue.knob}-${cue.from}`,
      deck: cue.deck,
      label: cue.label,
      when: beats === 0 ? "Now" : counted ? `${beats}` : clock(cue.from - outAt),
      unit: beats === 0 || !counted ? null : beats === 1 ? "beat" : "beats",
    };
  });
}
export type MoveAhead = ReturnType<typeof movesAhead>[number];

/** Beats before anything is done that a visualiser starts to say what a mix does next. */
const announceBeats = 32;

/** What a mix does next, once it is near, where the current track is at `now`. */
export function comingUp(mix: MixState, cues: readonly Cue[], now: number) {
  const { outAt } = momentOf(mix, now);
  if (!cues[0] || outAt < cues[0].from - announceBeats * mix.plan.beat) return [];
  return movesAhead(cues, mix.plan, outAt, 4);
}

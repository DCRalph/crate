import { lift } from "~/lib/bands";
import { flat, kill, movesAt, type Channel } from "./moves";
import type { MixPlan } from "./plan";

// What of each track comes through the mixer, for drawing its waveform as it will be heard.

/** How tall bass, mids and highs are drawn for how the mixer has them: 0 when none is let through, 1 when all is. */
export type Share = readonly [low: number, mid: number, high: number];
const none: Share = [0, 0, 0];

/** The filter takes bass away as it turns up and highs as it turns down, and either way some of the mids. */
export function shareOf({ fader, low, mid, high, filter }: Channel): Share {
  const share = (knob: number, kept: number) => (knob <= kill ? 0 : (fader * 10 ** (knob / 20) * kept) ** lift);
  return [share(low, (1 - Math.max(0, filter)) ** 3), share(mid, 1 - 0.6 * Math.abs(filter)), share(high, (1 + Math.min(0, filter)) ** 3)];
}

/** Knobs a hand has, and where in the deck's track it turned them: the plan has the rest, and had all of them before. */
export type Turned = { since: number; knobs: Partial<Channel> };

/** Moments a second the plan is followed at. */
const perSecond = 50;

/**
 * What of a deck's track is heard, by how many seconds into that track. The
 * outgoing one stops where the mix ends, and the incoming one is silent until
 * it starts. With no mix each plays whole. Worked out once, as it is asked
 * for hundreds of times a frame.
 */
export function heardAlong(plan: MixPlan | undefined, deck: "out" | "into", turned?: Turned): (seconds: number) => Share {
  const at = (seconds: number, channel: Channel) => shareOf(turned && seconds >= turned.since ? { ...channel, ...turned.knobs } : channel);
  const [before, after] = [at(-Infinity, flat), at(Infinity, flat)];
  const whole = (seconds: number) => (turned && seconds >= turned.since ? after : before);
  if (!plan) return whole;
  /** Seconds into the outgoing track, as seconds into this one, and back. */
  const own = (t: number) => (deck === "out" ? t : plan.cue + (t - plan.swap) * plan.rate);
  const back = (seconds: number) => (deck === "out" ? seconds : plan.swap + (seconds - plan.cue) / plan.rate);
  const [start, end] = [own(plan.start), own(plan.end)];
  const mixed = Array.from({ length: Math.ceil((end - start) * perSecond) }, (_, i) => {
    const seconds = start + i / perSecond;
    return at(seconds, movesAt(plan, back(seconds))[deck]);
  });
  return (seconds) => {
    if (seconds < start) return deck === "out" ? whole(seconds) : none;
    return mixed[Math.floor((seconds - start) * perSecond)] ?? (deck === "into" ? whole(seconds) : none);
  };
}

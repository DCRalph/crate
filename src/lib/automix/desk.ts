import { phraseStarts } from "~/lib/automix/plan";
import type { Structure } from "~/lib/structure";
import type { countdown } from "./countdown";
import { cuesOf, headedFor, type Cue } from "./cues";
import type { LaneCue, LaneTrack } from "./lanes";
import { clock, momentOf, movesAhead, type MixState, type MoveAhead } from "./moment";
import { flat, movesAt, type Channel } from "./moves";
import type { MixPlan } from "./plan";

// What the two decks and the mixer show in Now playing's Mix, on the website and in the app.

/** One of the player's two decks. */
export type Slot = 0 | 1;
/** Why there is no mix into the next track: next on the same album, still being looked up, one of the two never analysed, or no place left to do it. */
export type NoMix = "album" | "loading" | "unheard" | "room";
export const noMix: Record<NoMix, string> = {
  album: "Next on the same album, so it plays straight on.",
  loading: "Working out the mix.",
  unheard: "Not both analysed yet, so they can't be mixed.",
  room: "No place left to mix from here.",
};

/** A deck with nothing to be heard on it. */
export const silent: Channel = { ...flat, fader: 0 };
/** How long a knob stays lit after it last moved, at most, in milliseconds. */
const litMs = 400;
/** Beats ahead that a knob says it is going to be turned. */
const warnBeats = 32;
const knobs = ["high", "mid", "low", "filter", "fader"] as const satisfies (keyof Channel)[];

/** A knob: where it is, whether it is moving, whether a hand has it, and where the mix turns it next, in how many beats. */
export type Setting = { value: number; lit: boolean; held: boolean; next: ReturnType<typeof headedFor> };
export type Strip = Record<(typeof knobs)[number], Setting>;
/** What of the desk isn't drawn afresh every frame: only what has changed enough to see. */
export type Shown = { strips: [Strip, Strip]; count: ReturnType<typeof countdown> | null; moves: MoveAhead[] };

const round = (value: number, step: number) => Math.round(value / step) * step;
const stripOf = (channel: Channel, before: Channel | undefined, nextOf: (knob: keyof Channel) => Setting["next"] = () => null, hand: Partial<Channel> = {}) =>
  Object.fromEntries(
    knobs.map((knob) => {
      const held = hand[knob] !== undefined;
      // Only what the mix turns is lit. One a hand has stays where it is, whatever was coming.
      const lit = !held && !!before && Math.abs(channel[knob] - before[knob]) > 1e-4;
      return [knob, { value: round(channel[knob], knob === "filter" || knob === "fader" ? 0.01 : 0.25), lit, held, next: held ? null : nextOf(knob) }];
    }),
  ) as Strip;
/** A desk with nothing on it. */
export const nothingShown: Shown = { strips: [stripOf(silent, undefined), stripOf(silent, undefined)], count: null, moves: [] };

/** What the player says of its decks this moment. */
export type Heard = {
  /** Where the current track is, and the other while a mix has it running, in seconds. */
  now: number;
  next: number | null;
  /** How long the current track is, in seconds. */
  duration: number;
  /** How fast the current track plays. */
  speed: number;
  /** Where the mixer's own knobs are, if there is one. */
  channels: readonly [Channel, Channel] | null;
  /** The knobs a hand has, where it put them. Only the iPad app has a mixer that can be used. */
  hands?: readonly [Partial<Channel>, Partial<Channel>];
  playing: boolean;
};

/** Reads the desk a moment at a time, remembering where the knobs were so that the ones that move are lit. One for each time Mix is opened. */
export function deskReader() {
  let before: { at: number; channels: readonly [Channel, Channel] }[] = [];
  let shown = nothingShown;
  let planBefore: MixPlan | undefined;
  return ({ mix, cues, out, heard, time }: { mix: MixState | null; cues: readonly Cue[]; out: Slot; heard: Heard; /** In milliseconds. */ time: number }) => {
    const plan = mix?.plan;
    const moment = mix && momentOf(mix, heard.now, heard.next);
    // With no mix the next track plays once this one ends, and until then is that long before its own start.
    const { outAt, intoAt } = moment ?? { outAt: heard.now, intoAt: heard.now - heard.duration };
    const outSpeed = mix?.swapped ? mix.plan.speed : heard.speed;
    const planned = plan ? movesAt(plan, outAt) : { out: flat, into: silent };
    let channels: readonly [Channel, Channel] = out === 0 ? [planned.out, planned.into] : [planned.into, planned.out];
    // The mixer's own word for it once a mix is running: one cut short by hand doesn't go by the plan.
    if (heard.channels && mix && (mix.swapped || heard.next !== null)) channels = heard.channels;

    // What a hand has is where the hand put it, mix or no mix.
    const hands = heard.hands ?? [{}, {}];
    channels = [
      { ...channels[0], ...hands[0] },
      { ...channels[1], ...hands[1] },
    ];

    // Another plan sets the knobs elsewhere, which isn't turning them.
    if (plan !== planBefore) before = [];
    planBefore = plan;
    const [then, sooner] = before;
    if (!sooner || time - sooner.at > litMs / 2) before = [sooner ?? { at: time, channels }, { at: time, channels }];
    const headed = (slot: Slot) => (knob: keyof Channel) => {
      const next = plan ? headedFor(cues, plan, outAt, slot === out ? "out" : "into", knob) : null;
      return next && next.beats <= warnBeats ? next : null;
    };
    const next: Shown = {
      strips: [stripOf(channels[0], heard.playing ? then?.channels[0] : undefined, headed(0), hands[0]), stripOf(channels[1], heard.playing ? then?.channels[1] : undefined, headed(1), hands[1])],
      count: moment?.count ?? null,
      moves: plan ? movesAhead(cues, plan, outAt, 4) : [],
    };
    // The same object until there is something new to see.
    if (JSON.stringify(shown) !== JSON.stringify(next)) shown = next;
    return {
      shown,
      channels,
      /** Where each deck is and how fast it moves, the outgoing one first. */
      out: { at: outAt, speed: outSpeed },
      into: { at: intoAt, speed: (plan?.rate ?? 1) * outSpeed },
      /** Seconds until the change from one to the other. */
      swapIn: plan ? (plan.swap - outAt) / outSpeed : null,
      /** What the next track's lane says until its start comes into sight. */
      waiting: !plan ? `${clock(-intoAt)} until it plays` : moment?.count.until === "start" ? `${clock(moment.count.beats * plan.beat)} until it comes in` : null,
    };
  };
}

/** A mix's moves by the track they are made on, in that track's own time. */
export function laneCues(plan: MixPlan): Record<Cue["deck"], LaneCue[]> {
  const cues = cuesOf(plan);
  const of = (deck: Cue["deck"], at: (t: number) => number) => cues.filter((cue) => cue.deck === deck).map(({ from, to, label }) => ({ from: at(from), to: at(to), label }));
  return { out: of("out", (t) => t), into: of("into", (t) => plan.cue + (t - plan.swap) * plan.rate) };
}

/** What a deck's lane is drawn from: `fine` is `library.waveformDetail`'s answer, and `coarse` stands in until that has been decoded. */
export const laneTrack = (duration: number, structure: Structure | null | undefined, coarse: readonly number[] | null | undefined, fine: string | null | undefined): LaneTrack => ({
  peaks: fine ? Uint8Array.from(atob(fine), (char) => char.charCodeAt(0)) : (coarse ?? null),
  duration,
  beats: structure?.beats ?? [],
  bars: new Set(structure?.bars),
  phrases: new Set(structure ? phraseStarts(structure) : []),
  sections: structure?.sections ?? [],
});

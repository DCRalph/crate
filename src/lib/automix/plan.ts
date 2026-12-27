import { compatibleKeys, type Camelot } from "~/lib/musical-key";
import type { SectionType, Structure } from "~/lib/structure";
import { inStep, type Swing } from "~/lib/swing";

/** What Automix knows of a track: its beats and sections, its waveform (0 to 255 a slice), its length in seconds, its key and its swing. */
export type MixTrack = { structure: Structure; peaks: readonly number[]; duration: number; key: Camelot | null; swing: Swing | null };

/**
 * How one track goes into the next. Times are seconds into the outgoing
 * track, except `cue`, which is where the incoming one is at `swap`, and
 * `entry`, where it starts to play, unheard until `start`.
 *
 * - `blend`: beats matched and phrases lined up. The incoming track comes up
 *   under the outgoing one without its bass, the basslines swap on the first
 *   beat of a phrase, and the outgoing one goes.
 * - `cut`: tempos too far apart to match. The outgoing track is filtered away
 *   over the end of a phrase and the incoming one takes over on the next first
 *   beat. One that starts without drums is faded up under that instead.
 */
export type MixPlan = {
  kind: "blend" | "cut";
  start: number;
  swap: number;
  end: number;
  cue: number;
  entry: number;
  /** How fast the incoming track plays against the outgoing one, for their beats to match. Seconds of one for a second of the other. */
  rate: number;
  /** How fast the outgoing track itself plays through the mix. The two meet in the middle, so neither is far from its own tempo. */
  speed: number;
  /** When the outgoing track starts to move to `speed`. It is there by the time the incoming one starts (`entersAt`). */
  glide: number;
  /** Seconds a beat of the outgoing track lasts. */
  beat: number;
  /** Whether the two keys are known to go together, so their melodies can be heard at once. */
  harmonic: boolean;
  /** Whether the two swing alike, as far as is known, so their hats can be heard at once. */
  inStep: boolean;
  /** Whether the incoming track has its drums in at the swap. */
  drums: boolean;
};

/** The furthest either track's speed is changed to meet the other, so tempos up to a quarter apart can be blended. */
export const reach = 0.12;
/** Tempos closer than this are matched by the incoming track alone: shared out, each change would be too small to matter. */
const shareFrom = 0.01;
/** Beats between places inside a long section where a phrase also starts. */
const phraseBeats = 16;
/** How far a beat may sit from an even count, in seconds, before the two tracks would be heard to drift. */
const beatSlack = 0.03;
/** Beats a blend may bring the next track up over. Whole phrases line up best. */
const leads = [8, 16, 24, 32, 48, 64, 96];
/** The incoming track is started this long before it is brought in, in seconds, to bring the beats together unheard. */
const runIn = 2;

/** Beats a blend takes up to the swap, and half as many after it: half a minute or so at any tempo, or as short as still sounds like one when it is asked for this moment. */
const usualLead = (bpm: number, soon: boolean) => (soon ? 16 : bpm >= 105 ? 64 : 32);
/** Beats the outgoing track is filtered away over before a cut. */
const cutBeats = (soon: boolean) => (soon ? 8 : 16);
/** The longest a skip waits for its mix, in seconds. Past that there is none. */
const patience = 20;
/** Beats before a cut that a track which starts without drums is faded up over. */
export const cutUnder = 8;

const dropSections: ReadonlySet<SectionType> = new Set(["drop", "fake-drop", "drop-break"]);
/** Turnarounds: they close a phrase, so none starts on them. */
const fills: ReadonlySet<SectionType> = new Set(["pre-drop", "drop-break", "drive-break"]);
const drumless: ReadonlySet<SectionType> = new Set(["breakdown", "build", "pre-drop"]);

type OnAlbum = { albumId: number; discNumber: number | null; trackNumber: number | null };
/** Whether a track follows another on their album. Played in order, an album is left as it was made. */
export const isNextOnAlbum = (a: OnAlbum, b: OnAlbum) => a.albumId === b.albumId && a.discNumber === b.discNumber && a.trackNumber !== null && b.trackNumber === a.trackNumber + 1;

/** Where a track can first and last be heard, in seconds. Files often end in silence that the beat grid counts on through. */
export function heardFrom({ peaks, duration }: Pick<MixTrack, "peaks" | "duration">) {
  const first = peaks.findIndex((peak) => peak > 255 * 0.05);
  const last = peaks.findLastIndex((peak) => peak > 255 * 0.15);
  return first < 0 || last < 0 ? { from: 0, to: duration } : { from: (first / peaks.length) * duration, to: ((last + 1) / peaks.length) * duration };
}

/** The bar lines where a phrase starts: the first beat of each section that isn't a fill, and every sixteenth beat on from it in a long one. With no sections known, every sixteenth beat from the first bar line. */
export function phraseStarts({ beats, bars, sections }: Structure) {
  const lines = new Set(bars);
  const starts = (sections ?? [])
    .filter(({ beat, type, stop }, i, all) => {
      if (stop || fills.has(type) || !lines.has(beat)) return false;
      const length = (all[i + 1]?.beat ?? beats.length) - beat;
      return length >= 8 || type === "outro" || dropSections.has(type);
    })
    .map((section) => section.beat);
  if (!sections?.length && bars[0] !== undefined) starts.push(bars[0]);
  return starts.flatMap((beat, i) => {
    const end = starts[i + 1] ?? beats.length;
    return Array.from({ length: Math.ceil((end - beat) / phraseBeats) }, (_, k) => beat + k * phraseBeats);
  });
}

/** Seconds a beat lasts between two beats of a track, or null when they aren't even enough to match another track to. */
function evenBeat(beats: readonly number[], from: number, to: number) {
  const [first, last] = [beats[from], beats[to]];
  if (first === undefined || last === undefined || to <= from) return null;
  const length = (last - first) / (to - from);
  for (let i = from; i <= to; i++) if (Math.abs(beats[i]! - (first + (i - from) * length)) > beatSlack) return null;
  return length;
}


const energyAt = (sections: Structure["sections"], beat: number) => sections?.findLast((section) => section.beat <= beat)?.energy ?? 0.5;

/** What leaving out so many seconds of a track costs: next to nothing for a few, and more and more from half a minute on. */
const leaving = (seconds: number) => (Math.max(0, seconds) / 20) ** 2;

/**
 * The beats a track can be left on, and what each costs by itself: less where
 * a section starts, more for every bar of a drop that is missed. Not before
 * it has had its first drop and most of its length, unless it is to go
 * `soon`: then any phrase will do, or the middle of one.
 */
function waysOut({ structure, ...track }: MixTrack, soon: boolean) {
  const { beats, bars } = structure;
  const sections = structure.sections ?? [];
  const { to } = heardFrom(track);
  const end = beats.findLastIndex((time) => time <= to) + 1;
  const phrases = phraseStarts(structure).filter((beat) => beat <= end);
  if (soon) {
    const lines = new Set(bars);
    const halves = phrases.map((beat) => beat + phraseBeats / 2).filter((beat) => lines.has(beat) && beat <= end);
    return { end, outs: [...phrases.map((beat) => ({ beat, cost: 0 })), ...halves.map((beat) => ({ beat, cost: 3 }))] };
  }

  const drops = sections.map(({ beat, type }, i) => ({ from: beat, to: Math.min(end, sections[i + 1]?.beat ?? end), isDrop: dropSections.has(type) }));
  const firstDrop = drops.findIndex(({ isDrop }) => isDrop);
  const dropOver = firstDrop < 0 ? 0 : (drops.slice(firstDrop).find(({ isDrop }) => !isDrop)?.from ?? 0);
  const earliest = Math.max(dropOver, end * 0.6);
  const outs = phrases
    .filter((beat) => beat >= earliest)
    .map((beat) => {
      const missed = drops.reduce((sum, drop) => sum + (drop.isDrop ? Math.max(0, drop.to - Math.max(drop.from, beat)) : 0), 0);
      const starts = drops.find(({ from }) => from === beat);
      return { beat, cost: missed / 8 + (starts?.isDrop ? 8 : starts ? -4 : 0) };
    });
  // One too short or too broken up to have a phrase left is left on its last bar line.
  const lastBar = bars.findLast((beat) => beat <= end);
  return { end, outs: outs.length || lastBar === undefined ? outs : [{ beat: lastBar, cost: 0 }] };
}

/**
 * The beats a track can take over on, up to its first drop, and what each
 * costs by itself: least on the drop, less where a section starts. `first` is
 * the first bar line that is heard, which none is brought in before.
 */
function waysIn({ structure, ...track }: MixTrack) {
  const { beats, bars, sections } = structure;
  const { from } = heardFrom(track);
  const first = bars.find((beat) => beats[beat]! >= from - 0.1) ?? 0;
  const drop = sections?.find((section) => section.beat >= first && dropSections.has(section.type))?.beat ?? null;
  const starts = new Set(sections?.map((section) => section.beat));
  const ins = phraseStarts(structure)
    .filter((beat) => beat > first && beat <= (drop ?? beats.length / 3))
    .map((beat) => ({ beat, cost: beat === drop ? -8 : starts.has(beat) ? -4 : 0 }));
  return { first, drop, from, ins };
}

const bpmOf = (beat: number) => 60 / beat;

/** Seconds into the outgoing track at which the incoming one starts to play. */
export const entersAt = (plan: Pick<MixPlan, "swap" | "cue" | "entry" | "rate">) => plan.swap - (plan.cue - plan.entry) / plan.rate;

/** Seconds a track takes to move between its own speed and `speed`: slowly enough to pass for the music, half a percent a second. */
export const glideSeconds = (speed: number) => Math.min(24, Math.max(4, Math.abs(speed - 1) * 200));

/** A track with its beats moved onto its drums, which land `offset` seconds off the beat grid: a few milliseconds, and each track by its own amount. */
const onItsHits = (track: MixTrack, offset: number): MixTrack => ({ ...track, structure: { ...track.structure, beats: track.structure.beats.map((time) => Math.max(0, time + offset)) } });

type Asked = {
  /** Nothing in the plan comes before this, in seconds into the outgoing track. */
  after?: number;
  /** False when where the outgoing track is can't be trusted to a beat, which leaves a cut. */
  exact?: boolean;
  /** False when the incoming track can't be started part way in and be on the beat. It then plays from its very start, unheard until it is brought in. */
  seeks?: boolean;
  /** The listener has skipped: at the first place that will do, however much of the track is left. */
  soon?: boolean;
};

/**
 * Works out how to mix `from` into `to`, the way a DJ with two decks would:
 * meet in tempo, bring the next track in under the end of a drop or the
 * outro, and hand over where a phrase starts in both. The next one needn't
 * play from its start, nor the last one to its end: every place to leave the
 * one is weighed against every place to take up the other, by how much music
 * that leaves out, how long there is to blend them, whether something starts
 * there in either, and whether the energy holds. Beats are matched by where the
 * drums are heard, once that is known of both.
 *
 * Null when there is no beat to go by or no time left.
 */
export function planMix(outgoing: MixTrack, incoming: MixTrack, { after = 0, exact = true, seeks = true, soon = false }: Asked = {}): MixPlan | null {
  const [late, later] = [outgoing.swing?.offset ?? null, incoming.swing?.offset ?? null];
  const [from, to] = late === null || later === null ? [outgoing, incoming] : [onItsHits(outgoing, late), onItsHits(incoming, later)];
  const a = from.structure.beats;
  const b = to.structure.beats;
  const { end, outs } = waysOut(from, soon);
  const into = waysIn(to);
  const harmonic = !!from.key && !!to.key && compatibleKeys(from.key).includes(to.key);
  const clash = !!from.key && !!to.key && !harmonic;
  const swingsAlike = inStep({ bpm: from.structure.bpm, swing: from.swing }, { bpm: to.structure.bpm, swing: to.swing });
  /** The time of a beat that may be the one after the last. */
  const timeOf = (beat: number, length: number) => a[beat] ?? a[a.length - 1]! + (beat - a.length + 1) * length;
  /** Where the incoming track is started for it to be at `cue` when it is brought in. */
  const entryFor = (cue: number, rate: number) => (seeks ? Math.max(0, cue - (soon ? runIn / 2 : runIn) * rate) : 0);

  let best: { cost: number; plan: MixPlan } | null = null;
  const consider = (cost: number, plan: Omit<MixPlan, "glide">) => {
    const enters = entersAt(plan);
    const wanted = glideSeconds(plan.speed);
    // Short of time the glide is a quicker one, but never a lurch.
    const room = plan.speed === 1 ? 0 : wanted / (soon ? 6 : 3);
    if (enters - room < after || plan.start < after || (soon && plan.swap - after > patience)) return;
    // Skipped, a second's wait costs more than anything else about it.
    const total = soon ? cost + plan.swap - after : cost;
    if (!best || total < best.cost) best = { cost: total, plan: { ...plan, glide: Math.max(after, enters - wanted) } };
  };

  for (const out of exact ? outs : []) {
    const last = out.beat;
    const near = evenBeat(a, Math.max(0, last - phraseBeats), Math.min(last, a.length - 1));
    if (!near) continue;
    // Left before a drop, it is gone by the time that comes.
    const nextDrop = from.structure.sections?.find((section) => section.beat > last && section.type === "drop")?.beat ?? end;
    for (const anchor of into.ins) {
      const nearB = evenBeat(b, Math.max(into.first, anchor.beat - phraseBeats), anchor.beat);
      if (!nearB) continue;
      // Beats of the incoming track to one of the outgoing: 1, or 2 or a half where one counts double the other.
      const per = [1, 2, 0.5].reduce((x, y) => (Math.abs(Math.log((nearB * y) / near)) < Math.abs(Math.log((nearB * x) / near)) ? y : x));
      for (const lead of leads) {
        const enter = anchor.beat - lead * per;
        if (enter < into.first || lead > last) break;
        const beat = evenBeat(a, last - lead, Math.min(last, a.length - 1));
        const beatB = evenBeat(b, enter, anchor.beat);
        if (!beat || !beatB) break;
        const rate = (beatB * per) / beat;
        // There is no time to bring the outgoing track to meet a skip, unless the other can't get there alone.
        const speed = Math.abs(rate - 1) < (soon ? reach : shareFrom) ? 1 : 1 / Math.sqrt(rate);
        if (Math.max(speed, 1 / speed) - 1 > reach) break;

        const usual = usualLead(bpmOf(beat / speed), soon);
        // After the swap both melodies are up for a while, which is kept short when they clash, and over the next one's drop.
        const usualTail = Math.min(usual / (clash ? 4 : 2), anchor.beat === into.drop ? 16 : Infinity);
        const tail = Math.min(end - last, nextDrop - last, usualTail, anchor.beat === into.drop ? 16 : Math.max(8, ((into.drop ?? Infinity) - anchor.beat) / per));
        const cost =
          out.cost +
          anchor.cost / (soon ? 2 : 1) +
          (lead < usual ? 12 * Math.log2(usual / lead) : 6 * Math.log2(lead / usual)) +
          (lead % phraseBeats ? 6 : 0) +
          16 * (1 - tail / usualTail) +
          (soon ? 0 : leaving((end - last - tail) * beat)) +
          leaving(b[enter]! - into.from) +
          8 * Math.max(0, energyAt(from.structure.sections, last - 1) - energyAt(to.structure.sections, anchor.beat));
        const swap = timeOf(last, beat);
        const section = to.structure.sections?.findLast((one) => one.beat <= anchor.beat)?.type;
        consider(cost, {
          kind: "blend",
          start: swap - lead * beat,
          swap,
          // At least a beat, so that a track that ends on the swap isn't chopped off.
          end: swap + Math.max(1, tail) * beat,
          cue: b[anchor.beat]!,
          entry: entryFor(b[enter]!, rate),
          rate,
          speed,
          beat,
          harmonic,
          inStep: swingsAlike,
          drums: !section || !drumless.has(section),
        });
      }
    }
  }
  if (best && !soon) return (best as { plan: MixPlan }).plan;

  // No blend, or for a skip one that keeps the listener waiting: out on a phrase start, and the next track takes over on the beat.
  const opens = to.structure.sections?.findLast((section) => section.beat <= into.first)?.type;
  const drums = !!opens && !drumless.has(opens);
  for (const { beat: last, cost } of outs) {
    const beat = evenBeat(a, Math.max(0, last - cutBeats(soon)), Math.min(last, a.length - 1));
    if (!beat) continue;
    const swap = timeOf(last, beat);
    // Drums come in on their first beat. Anything else has been coming up under the last bars.
    const opening = drums ? (b[into.first] ?? into.from) : into.from;
    consider(cost + (soon ? 8 : leaving((end - last) * beat)), {
      kind: "cut",
      start: swap - cutBeats(soon) * beat,
      swap,
      end: swap + (drums ? 1 : 4) * beat,
      cue: drums ? opening : opening + cutUnder * beat,
      entry: entryFor(opening, 1),
      rate: 1,
      speed: 1,
      beat,
      harmonic,
      inStep: swingsAlike,
      drums,
    });
  }
  return best ? (best as { plan: MixPlan }).plan : null;
}

import { compatibleKeys, type Camelot } from "~/lib/musical-key";
import type { SectionType, Structure } from "~/lib/structure";

/** What Automix knows of a track: its beats and sections, its waveform (0 to 255 a slice), its length in seconds and its key. */
export type MixTrack = { structure: Structure; peaks: readonly number[]; duration: number; key: Camelot | null };

/**
 * How one track goes into the next. Times are seconds into the outgoing
 * track, except `cue`, which is where the incoming one is at `swap`. The
 * incoming track always plays from its very start (`entersAt`), unheard until
 * `start`: a browser can miss a seek by half a second, and then no beat lines up.
 *
 * - `blend`: beats matched and phrases lined up. The incoming track comes up
 *   under the outgoing one without its bass, the basslines swap on the first
 *   beat of a phrase, and the outgoing one goes.
 * - `cut`: tempos too far apart to match. The outgoing track is filtered away
 *   over the end of a phrase and the incoming one starts on the next first beat.
 */
export type MixPlan = {
  kind: "blend" | "cut";
  start: number;
  swap: number;
  end: number;
  cue: number;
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
  /** Whether the incoming track has its drums in at the swap. */
  drums: boolean;
};

/** The furthest either track's speed is changed to meet the other, so tempos up to a quarter apart can be blended. */
const reach = 0.12;
/** Tempos closer than this are matched by the incoming track alone: shared out, each change would be too small for a browser to make. */
const shareFrom = 0.01;
/** Beats at this tempo or over go by fast enough that a blend takes twice as many. */
const fastBpm = 155;
/** Beats between places inside a long section where a phrase also starts. */
const phraseBeats = 16;
/** Fewest beats a blend brings the next track up over. */
const shortestLead = 8;
const longestLead = 96;
/** How far a beat may sit from an even count, in seconds, before the two tracks would be heard to drift. */
const beatSlack = 0.03;
/** The outgoing track is filtered away over this many beats before a cut. */
const cutBeats = 8;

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

/** The bar lines where a phrase starts: the first beat of each section that isn't a fill, and every sixteenth beat on from it in a long one. */
export function phraseStarts({ beats, bars, sections }: Structure) {
  const lines = new Set(bars);
  const starts = (sections ?? [])
    .filter(({ beat, type, stop }, i, all) => {
      if (stop || fills.has(type) || !lines.has(beat)) return false;
      const length = (all[i + 1]?.beat ?? beats.length) - beat;
      return length >= 8 || type === "outro" || dropSections.has(type);
    })
    .map((section) => section.beat);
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

/** What the end of a track offers: the phrase starts it can be left on, and the beat its music stops at. */
function wayOut({ structure, ...track }: MixTrack) {
  const { beats, bars, sections } = structure;
  const { to } = heardFrom(track);
  const end = beats.findLastIndex((time) => time <= to) + 1;
  // Never out before the last drop is over. A track with none can be left in its last third.
  const lastDrop = (sections ?? []).findLastIndex((section) => section.type === "drop");
  const after = lastDrop < 0 ? undefined : sections!.findIndex((section, i) => i > lastDrop && !dropSections.has(section.type));
  const earliest = after === undefined ? Math.floor((beats.length * 2) / 3) : after < 0 ? end : sections![after]!.beat;
  const outs = phraseStarts(structure).filter((beat) => beat >= earliest && beat <= end);
  // A drop that runs to the end of the file is left on its last bar line.
  const lastBar = bars.findLast((beat) => beat <= end);
  return { end, outs: outs.length || lastBar === undefined ? outs : [lastBar] };
}

/** What the start of a track offers: its first bar line that is heard, and the phrase starts up to its first drop. */
function wayIn({ structure, ...track }: MixTrack) {
  const { beats, bars, sections } = structure;
  const { from } = heardFrom(track);
  const first = bars.find((beat) => beats[beat]! >= from - 0.1) ?? 0;
  const drop = sections?.find((section) => section.beat >= first && dropSections.has(section.type))?.beat ?? Infinity;
  return { first, drop, from, ins: phraseStarts(structure).filter((beat) => beat > first && beat <= drop) };
}

const bpmOf = (beat: number) => 60 / beat;

/** Seconds into the outgoing track at which the incoming one starts to play. */
export const entersAt = (plan: Pick<MixPlan, "swap" | "cue" | "rate">) => plan.swap - plan.cue / plan.rate;

/** Seconds a track takes to move between its own speed and `speed`: slowly enough to pass for the music, half a percent a second. */
export const glideSeconds = (speed: number) => Math.min(24, Math.max(4, Math.abs(speed - 1) * 200));

/**
 * Works out how to mix `from` into `to`, the way a DJ with two decks would:
 * meet in tempo, bring the intro in under the end of the last drop or the
 * outro, and hand over where a phrase starts in both. Every pair of phrase
 * starts is weighed by how much music it leaves out, how close the blend is
 * to its usual length and whether it lands on something in the next track.
 *
 * Nothing in the plan comes before `after` (seconds into `from`). `exact` is
 * false when where `from` is can't be trusted to a beat, which leaves a cut.
 * Null when there is no beat to go by or no time left.
 */
export function planMix(from: MixTrack, to: MixTrack, { after = 0, exact = true }: { after?: number; exact?: boolean } = {}): MixPlan | null {
  const a = from.structure.beats;
  const b = to.structure.beats;
  const out = wayOut(from);
  if (!out.outs.length) return null;
  const into = wayIn(to);
  const harmonic = !!from.key && !!to.key && compatibleKeys(from.key).includes(to.key);
  const clash = !!from.key && !!to.key && !harmonic;

  let best: { cost: number; plan: MixPlan } | null = null;
  const consider = (cost: number, plan: Omit<MixPlan, "glide">) => {
    const enters = entersAt(plan);
    const wanted = glideSeconds(plan.speed);
    // Short of time the glide is a quicker one, but never a lurch.
    const room = plan.speed === 1 ? 0 : wanted / 3;
    if (enters - room >= after && plan.start >= after && (!best || cost < best.cost)) best = { cost, plan: { ...plan, glide: Math.max(after, enters - wanted) } };
  };

  if (exact && b.length) {
    for (const last of out.outs) {
      for (const anchor of into.ins) {
        const beatB = evenBeat(b, into.first, anchor);
        const near = evenBeat(a, Math.max(0, last - phraseBeats), Math.min(last, a.length - 1));
        if (!beatB || !near) continue;
        // Beats of the incoming track to one of the outgoing: 1, or 2 or a half where one counts double the other.
        const per = [1, 2, 0.5].reduce((x, y) => (Math.abs(Math.log((beatB * y) / near)) < Math.abs(Math.log((beatB * x) / near)) ? y : x));
        const lead = (anchor - into.first) / per;
        if (lead < shortestLead || lead > longestLead || lead % 8 || lead > last) continue;
        const beat = evenBeat(a, last - lead, Math.min(last, a.length - 1));
        if (!beat) continue;
        const rate = (beatB * per) / beat;
        const speed = Math.abs(rate - 1) < shareFrom ? 1 : 1 / Math.sqrt(rate);
        if (Math.max(speed, 1 / speed) - 1 > reach) continue;

        const usual = (bpmOf(beat / speed) >= fastBpm ? 64 : 32) / (clash ? 2 : 1);
        // What is left of the outgoing track rings on without its bass, but not far into the next one's drop.
        const tail = Math.min(out.end - last, usual / 2, anchor === into.drop ? 8 : Math.max(8, (into.drop - anchor) / per));
        const lost = out.end - last - tail;
        const cost =
          Math.abs(lead - usual) + (lead % phraseBeats ? 8 : 0) + lost + (usual / 2 - tail) / 4 - (anchor === into.drop ? 8 : 0) - (to.structure.sections?.some((section) => section.beat === anchor) ? 4 : 0);
        const swap = last < a.length ? a[last]! : a[a.length - 1]! + (last - a.length + 1) * beat;
        const section = to.structure.sections?.findLast((one) => one.beat <= anchor)?.type;
        consider(cost, {
          kind: "blend",
          start: swap - lead * beat,
          swap,
          // At least a beat, so that a track that ends on the swap isn't chopped off.
          end: swap + Math.max(1, tail) * beat,
          cue: b[anchor]!,
          rate,
          speed,
          beat,
          harmonic,
          drums: !section || !drumless.has(section),
        });
      }
    }
    if (best) return (best as { plan: MixPlan }).plan;
  }

  // No blend: out on the last phrase start, with the next track's first sound on the beat that follows.
  for (const last of out.outs) {
    const beat = evenBeat(a, Math.max(0, last - cutBeats), Math.min(last, a.length - 1));
    if (!beat) continue;
    const swap = last < a.length ? a[last]! : a[a.length - 1]! + beat;
    const type = to.structure.sections?.[0]?.type;
    consider(out.end - last, { kind: "cut", start: swap - cutBeats * beat, swap, end: swap + beat, cue: into.from, rate: 1, speed: 1, beat, harmonic, drums: !!type && !drumless.has(type) });
  }
  return best ? (best as { plan: MixPlan }).plan : null;
}

import type { Slot } from "./desk";
import type { MixPlan } from "./plan";

/** The strip's own units: what the outlines are drawn in, to be stretched to its width. */
export const overviewBox = { width: 1000, height: 36 };
const rowHeight = overviewBox.height / 2;
/** How finely an outline is drawn. */
const step = 1.5;
/** Drawn for a track with no waveform: a thin line as long as it is. */
const flatLine = [50];

type Whole = { peaks: readonly number[] | null; duration: number };
/** A stretch of a track as an outline to fill, and whether it is played or left out. */
type Piece = { path: string; isPlayed: boolean };

/**
 * Both decks' tracks from start to end on one line of time, a row each, for
 * the strip under them: what of each is played, where the mix is, and with
 * `at`, how far along it is. `out` is the deck that plays first, and times
 * are seconds into its track. Places are shares of the strip, 0 to 1.
 */
export function overviewOf(plan: MixPlan | undefined, out: Slot, tracks: readonly [Whole | null, Whole | null]) {
  const [first, next] = out === 0 ? tracks : ([tracks[1], tracks[0]] as const);
  // With no mix the next track follows the end of this one.
  const { cue, swap, rate, start, end } = plan ?? { cue: 0, swap: first?.duration ?? 0, rate: 1, start: 0, end: Infinity };
  const nextFrom = swap - cue / rate;
  const from = next ? Math.min(0, nextFrom) : 0;
  const to = Math.max(first?.duration ?? 0, next ? nextFrom + next.duration / rate : 0, 1);
  const at = (t: number) => (t - from) / (to - from);

  const piecesOf = ({ peaks, duration }: Whole, slot: Slot): Piece[] => {
    const isOut = slot === out;
    const own = isOut ? { from: 0, length: duration, played: [0, end] } : { from: nextFrom, length: duration / rate, played: [start, Infinity] };
    const [left, wide] = [at(own.from) * overviewBox.width, (own.length / (to - from)) * overviewBox.width];
    const levels = peaks?.length ? peaks : flatLine;
    const middle = (slot + 0.5) * rowHeight;
    const steps = Math.max(1, Math.round(wide / step));
    const tallAt = (i: number) => {
      const [a, b] = [Math.floor((i * levels.length) / steps), Math.ceil(((i + 1) * levels.length) / steps)];
      return Math.max(0.4, (Math.max(...levels.slice(a, b), 0) / 255) ** 1.5 * (rowHeight / 2 - 1.5));
    };
    /** The step a moment falls on. */
    const stepAt = (t: number) => Math.round(Math.min(1, Math.max(0, (t - own.from) / own.length)) * steps);
    const edges = [0, stepAt(own.played[0]!), stepAt(own.played[1]!), steps];
    return [0, 1, 2].flatMap((part) => {
      const inPart = Array.from({ length: edges[part + 1]! - edges[part]! }, (_, i) => edges[part]! + i);
      if (!inPart.length) return [];
      const point = (i: number, side: 1 | -1, edge: 0 | 1) => `${(left + ((i + edge) / steps) * wide).toFixed(1)} ${(middle + side * tallAt(i)).toFixed(1)}`;
      const over = inPart.map((i) => `${point(i, -1, 0)}L${point(i, -1, 1)}`);
      const under = inPart.toReversed().map((i) => `${point(i, 1, 1)}L${point(i, 1, 0)}`);
      return [{ path: `M${[...over, ...under].join("L")}Z`, isPlayed: part === 1 }];
    });
  };

  return { rows: [tracks[0] && piecesOf(tracks[0], 0), tracks[1] && piecesOf(tracks[1], 1)] as const, mix: plan ? { from: at(start), to: at(end) } : null, at };
}

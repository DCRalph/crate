import { reach } from "~/lib/automix/plan";
import { compatibleKeys, type Camelot } from "~/lib/musical-key";
import { inStep, type Swing } from "~/lib/swing";

/** `swing` is missing from a track that was queued before there was one. */
type Mixable = { bpm: number | null; key: Camelot | null; swing?: Swing | null };

/** How many tracks are drawn for each place when the order is to suit Automix. One of them gets it. */
const drawn = 5;

/** How far apart two tempos are, 0 to 1, where 1 is as far as Automix can blend. Half and double time count as the same. */
function tempoGap(a: number, b: number) {
  const apart = Math.abs(Math.log2(a / b)) % 1;
  return (Math.min(apart, 1 - apart) * Math.LN2) / (2 * Math.log(1 + reach));
}

/** How many times likelier one track is to be followed by another than by one that can't be mixed with it. Never nothing: any track can follow any other. */
export function suits(a: Mixable, b: Mixable) {
  const gap = a.bpm && b.bpm ? tempoGap(a.bpm, b.bpm) : 1;
  // Drums that stumble over each other are heard as soon as the beats are matched.
  const inTempo = gap < 1 ? (5 - 2 * gap) * (inStep(a, b) ? 1 : 0.4) : 1;
  return inTempo * (a.key && b.key && compatibleKeys(a.key).includes(b.key) ? 2 : 1);
}

/**
 * A copy in a random order. With `after`, the track they are to follow, the
 * order suits Automix as well: a few tracks are drawn at random for each
 * place, and the one that gets it is drawn from those, with better odds the
 * closer it is in tempo, swing and key to the one before. Every track is as
 * likely as any other to be drawn, so what plays is still down to chance.
 */
export function shuffled<T extends Mixable>(tracks: readonly T[], after?: T): T[] {
  const result = [...tracks];
  let before = after;
  for (let i = 0; i < result.length - 1; i++) {
    const draw = () => i + Math.floor(Math.random() * (result.length - i));
    let pick = draw();
    if (before) {
      const hand = [pick, ...Array.from({ length: drawn - 1 }, draw)];
      const odds = hand.map((at) => suits(before!, result[at]!));
      let left = Math.random() * odds.reduce((sum, value) => sum + value, 0);
      pick = hand.find((_, n) => (left -= odds[n]!) < 0) ?? pick;
      before = result[pick];
    }
    [result[i], result[pick]] = [result[pick]!, result[i]!];
  }
  return result;
}

import { useMemo } from "react";

import type { Slot } from "~/lib/automix/desk";
import { deckColours } from "~/lib/automix/lanes";
import { overviewBox, overviewOf } from "~/lib/automix/overview";
import type { MixPlan } from "~/lib/automix/plan";
import { cn } from "~/lib/utils";

type Whole = { peaks: readonly number[] | null; duration: number } | null;

/** Both decks' tracks from start to end, with what isn't played left dark, the mix boxed and now lit. `at` is seconds into the track of deck `out`. */
export function MixOverview({ plan, out, first, second, at, className }: { plan: MixPlan | undefined; out: Slot; first: Whole; second: Whole; at: number; className?: string }) {
  const overview = useMemo(() => overviewOf(plan, out, [first, second]), [plan, out, first, second]);
  const { mix } = overview;
  const percent = (share: number) => `${(share * 100).toFixed(2)}%`;
  return (
    <div aria-hidden className={cn("bg-field relative overflow-hidden rounded-sm", className)}>
      <svg viewBox={`0 0 ${overviewBox.width} ${overviewBox.height}`} preserveAspectRatio="none" className="absolute inset-0 size-full">
        {overview.rows.map((row, slot) => row?.map(({ path, isPlayed }, i) => <path key={`${slot}-${i}`} d={path} fill={isPlayed ? deckColours[slot]!.mid : "var(--cab-3)"} />))}
      </svg>
      {mix ? <span className="border-strip bg-strip/12 absolute inset-y-px rounded-[3px] border-[1.5px]" style={{ left: percent(mix.from), width: percent(mix.to - mix.from) }} /> : null}
      <span className="bg-lamp absolute inset-y-0 -ml-px w-0.5 shadow-[0_0_0_3px_rgb(255_196_77/0.18)]" style={{ left: percent(overview.at(at)) }} />
    </div>
  );
}

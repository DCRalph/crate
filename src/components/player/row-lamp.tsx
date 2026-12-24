"use client";

import { LoadLine } from "~/components/ui/load-line";
import { cn } from "~/lib/utils";
import { useTrackLoading } from "./loading";

/**
 * The lamp on a track's row, lit on the one that is on (`current`). While
 * that track is still loading the lamp only warms, and a line fills along the
 * foot of the row, which has to be `relative`.
 */
export function RowLamp({ current }: { current: boolean }) {
  return current ? <CurrentLamp /> : <span className="lamp" data-lit={false} aria-hidden />;
}

/** Apart, so only the row that is on follows the loading. */
function CurrentLamp() {
  const loading = useTrackLoading();
  return (
    <>
      {/* Keyed, so the lamp pops once as it lights. */}
      <span key={String(loading === null)} className={cn("lamp", loading === null && "animate-pop")} data-lit={loading ? "warming" : true} aria-hidden />
      <LoadLine stage={loading} className="inset-x-0 bottom-0 h-0.5" />
    </>
  );
}

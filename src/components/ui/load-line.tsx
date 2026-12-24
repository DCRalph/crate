"use client";

import { useState } from "react";

import { cn } from "~/lib/utils";

/** How far a wait has got: it has been asked for, or the answer has begun to arrive. */
export type LoadStage = "asked" | "answered";

/**
 * A line that fills while something is waited for: quickly at first and then
 * ever slower until the answer begins, most of the way once it has, and to
 * the end as it finishes, when it goes. It is not a measurement, since a
 * browser can't say how long an answer will take. It moves once and never
 * loops, takes the text colour, and stays unseen when the wait is over in a
 * blink. Null is not waiting. Place it with `className`, in something positioned.
 */
export function LoadLine({ stage, className }: { stage: LoadStage | null; className?: string }) {
  const waiting = stage !== null;
  // Each wait is a new line, so it starts from nothing instead of running back from the end of the last.
  const [wait, setWait] = useState({ count: 0, waiting: false });
  if (wait.waiting !== waiting) setWait({ count: wait.count + (waiting ? 1 : 0), waiting });
  if (!wait.count) return null;
  return <span key={wait.count} data-stage={stage ?? "done"} className={cn("load-line pointer-events-none absolute", className)} aria-hidden />;
}

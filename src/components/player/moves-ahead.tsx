import type { MoveAhead } from "~/lib/automix/moment";
import { cn } from "~/lib/utils";

/** What a mix does next, soonest first: in how many beats, what, and to which of its two tracks. What is being done now is lit. */
export function MovesAhead({ moves, titles, className }: { moves: MoveAhead[]; titles: Record<MoveAhead["deck"], string>; className?: string }) {
  return (
    <ol aria-label="Coming up in the mix" className={cn("grid shrink-0 grid-cols-2 gap-x-5 gap-y-2 @4xl:grid-cols-4", className)}>
      {moves.map((move) => (
        <li key={move.key} className="flex min-w-0 items-baseline gap-2">
          <span className={cn("shrink-0 whitespace-nowrap", move.when === "Now" ? "text-lamp" : "text-foreground")}>
            <span className="t-num text-[19px]">{move.when}</span>
            {move.unit ? <span className="text-muted-foreground ml-1 text-[11px]">{move.unit}</span> : null}
          </span>
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-[13px] font-medium">{move.label}</span>
            <span className="text-muted-foreground block truncate text-xs">{titles[move.deck]}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

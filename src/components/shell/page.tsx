import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { PageScroller } from "./content-scroller";
import { BarSlot } from "./page-bar";

/**
 * A page behind the glass, in its own scroller, under the bar with its name
 * (`PageBar`). `detail` (a count, say) goes beside the name there, and
 * `actions` on the right. Going from one page to another, the new one rises
 * into place (`page-enter` in globals.css).
 */
export function Page({
  maxWidth = "max-w-7xl",
  detail,
  actions,
  className,
  children,
}: {
  maxWidth?: "max-w-2xl" | "max-w-4xl" | "max-w-5xl" | "max-w-6xl" | "max-w-7xl";
  detail?: ReactNode;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <PageScroller>
      {detail ? <BarSlot slot="detail">{detail}</BarSlot> : null}
      {actions ? <BarSlot slot="actions">{actions}</BarSlot> : null}
      {/* Clipped, so the light of the last covers doesn't make the page any longer. */}
      <div className="min-h-full overflow-clip">
        {/* `isolate`: the light covers throw goes under everything on the page, and no further. */}
        <div className={cn("page-enter isolate mx-auto w-full min-w-0 px-4 pt-(--page-bar) pb-8 sm:px-6 lg:px-8 lg:pb-10", maxWidth, className)}>{children}</div>
      </div>
    </PageScroller>
  );
}

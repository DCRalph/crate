"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft } from "lucide-react";

import { useCrumbLeaf } from "./crumb";
import { navItemFor } from "./navigation";
import { ScrollEdge } from "./scroll-edge";

/** Pages that are not keys on the rail but still open with a title. */
const untabbedPages: Partial<Record<string, string>> = { "/search": "Search" };

const slots = { detail: "page-bar-detail", actions: "page-bar-actions" } as const;

/**
 * The bar over every page: no bar at all but pieces of glass, floating, as in
 * the iOS app. The page's name is on one, worked out from where it is; a page
 * inside a section (an album, a library) has the way back on another before
 * it, and its own name as it announces it (`PageCrumb`). The page's keys are
 * on one on the right (`BarSlot`). What scrolls up under them goes out of
 * focus (`ScrollEdge`).
 *
 * It belongs to the shell and stays as pages come and go beneath it, so one
 * name can melt into the next. A page with a headline of its own (marked
 * `data-headline`) has its name here only once that has scrolled away.
 */
export function PageBar() {
  const pathname = usePathname();
  const leaf = useCrumbLeaf();
  const item = navItemFor(pathname);
  const isInside = item !== undefined && pathname !== item.url;
  const name = isInside ? leaf : (item?.title ?? untabbedPages[pathname]);
  return (
    <div className="group/bar pointer-events-none absolute inset-x-0 top-0 z-10">
      <ScrollEdge />
      <div className="relative flex items-center gap-2 px-2.5 pt-2.5 *:pointer-events-auto sm:px-3.5 sm:pt-3.5">
        {isInside ? (
          <Link href={item.url} aria-label={`Back to ${item.title}`} className="island animate-melt t-label focus-visible:ring-ring/60 grid shrink-0 grid-flow-col items-center gap-1 pr-4 pl-2.5 text-[12px] outline-none focus-visible:ring-[3px] max-sm:w-10 max-sm:p-0 max-sm:place-items-center">
            <ChevronLeft className="size-[18px]" aria-hidden />
            <span className="max-sm:hidden">{item.title}</span>
          </Link>
        ) : null}
        {name ? (
          <div className="island animate-melt min-w-0 shrink-0 transition-[opacity,visibility] duration-200 group-has-[[data-headline]]/page:invisible group-has-[[data-headline]]/page:opacity-0 group-has-[[data-scrolled=far]]/page:visible group-has-[[data-scrolled=far]]/page:opacity-100">
            <Name>{name}</Name>
          </div>
        ) : null}
        <div id={slots.actions} className="island island-keys no-scrollbar ml-auto flex min-w-0 items-center gap-1 overflow-x-auto p-[5px] empty:hidden" />
      </div>
    </div>
  );
}

/**
 * The page's name, and what it says beside it (a count). A new name comes
 * into focus as the old one goes out of it, while the glass round them
 * stretches from the one's width to the other's. Only the change moves.
 */
function Name({ children: name }: { children: string }) {
  const [names, setNames] = useState<{ now: string; before: string | null }>({ now: name, before: null });
  if (names.now !== name) setNames({ now: name, before: names.now });
  const inside = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number>();
  useLayoutEffect(() => {
    const watcher = new ResizeObserver(([entry]) => setWidth(entry!.borderBoxSize[0]!.inlineSize));
    watcher.observe(inside.current!);
    return () => watcher.disconnect();
  }, []);
  return (
    <div className="relative h-full overflow-hidden rounded-full transition-[width] duration-350 ease-(--ease-out-expo)" style={{ width }}>
      {names.before === null ? null : (
        <span key={names.before} aria-hidden className="font-title animate-melt-away absolute inset-y-0 left-4 flex items-center text-[22px] whitespace-nowrap">
          {names.before}
        </span>
      )}
      <div ref={inside} className="flex h-full w-max items-center gap-2.5 px-4">
        <h1 key={name} className="font-title animate-melt max-w-[min(46vw,26rem)] truncate pt-px text-[22px] leading-none">
          {name}
        </h1>
        <span id={slots.detail} className="text-muted-foreground text-[13px] whitespace-nowrap tabular-nums empty:hidden max-md:hidden" />
      </div>
    </div>
  );
}

const subscribeNothing = () => () => {};

/** Puts what a page has for the bar in its place there: a line beside the name (`detail`) or its keys (`actions`). */
export function BarSlot({ slot, children }: { slot: keyof typeof slots; children: ReactNode }) {
  // The bar is in the page the server sent, so it is there by the time this first runs in the browser.
  const place = useSyncExternalStore(
    subscribeNothing,
    () => document.getElementById(slots[slot]),
    () => null,
  );
  return place ? createPortal(children, place) : null;
}

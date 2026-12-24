"use client";

import { memo, useCallback, useState } from "react";
import { GripVertical, X } from "lucide-react";

import { Cover } from "~/components/library/cover";
import { Button } from "~/components/ui/button";
import { formatDuration } from "~/lib/format";
import { cn } from "~/lib/utils";
import type { WebTrack } from "~/server/api/routers/library";
import { RowLamp } from "./row-lamp";
import { usePlayer } from "./store";

const keys = new WeakMap<WebTrack, number>();
let lastKey = 0;

/**
 * A key for each queued track that follows it when it moves. The same track
 * can be queued twice, so a second copy gets its place among the copies added.
 */
function keysFor(queue: WebTrack[]) {
  const seen = new Map<number, number>();
  return queue.map((item) => {
    let key = keys.get(item);
    if (key === undefined) keys.set(item, (key = ++lastKey));
    const copy = seen.get(key) ?? 0;
    seen.set(key, copy + 1);
    return `${key}:${copy}`;
  });
}

/**
 * The queue's rows, in the sheet behind Q and in the docked column. Choose
 * one to play it, drag one to move it (or hold Alt and press an arrow on it),
 * and its X takes it out. The sheet lists the whole queue, opened on the
 * track that is playing; the dock (`upNext`) lists only what comes after it,
 * numbered, each with its cover. On its own and memoised, because what
 * surrounds it is drawn again every time the clock ticks, and a long queue
 * shouldn't be.
 */
export const QueueList = memo(function QueueList({ upNext = false }: { upNext?: boolean }) {
  const queue = usePlayer((state) => state.queue);
  const index = usePlayer((state) => state.index);
  const playing = usePlayer((state) => state.playing);
  const { jump, remove, move } = usePlayer.getState();
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  // The sheet opens on the track that is playing, with what comes next below it, and follows it from one track to
  // the next. A ref, not an effect: the sheet's rows don't exist yet when it is told to open.
  const showCurrent = useCallback((row: HTMLLIElement | null) => row?.scrollIntoView({ block: "start" }), []);

  const start = upNext ? index + 1 : 0;
  if (!queue.length) return <p className="text-muted-foreground p-4 text-sm">The queue is empty. Line something up.</p>;
  if (start >= queue.length) return <p className="text-muted-foreground px-3.5 py-3 text-sm">Nothing after this one.</p>;
  const rowKeys = keysFor(queue);
  return (
    <ol className={cn("no-scrollbar min-h-0 flex-1 overflow-y-auto", !upNext && "p-2")}>
      {queue.slice(start).map((item, place) => {
        const i = start + place;
        return (
          <li
            key={rowKeys[i]}
            ref={!upNext && i === index ? showCurrent : undefined}
            aria-current={i === index ? "true" : undefined}
            draggable
            onDragStart={(event) => {
              setDragging(i);
              event.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(event) => {
              event.preventDefault();
              setOver(i);
            }}
            onDragEnd={() => {
              setDragging(null);
              setOver(null);
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (dragging !== null) move(dragging, i);
              setDragging(null);
              setOver(null);
            }}
            className={cn(
              "group hover:bg-accent/50 has-focus-visible:bg-accent/50 relative flex items-center transition-colors",
              upNext ? "h-11 gap-2 border-b pr-1.5 pl-3" : "scroll-mt-1 gap-1.5 rounded-md pr-1 pl-1",
              dragging === i && "opacity-40",
              // A line on the edge the row will land against.
              over === i && dragging !== null && dragging !== i && (dragging < i ? "shadow-[inset_0_-2px_0_var(--brand)]" : "shadow-[inset_0_2px_0_var(--brand)]"),
            )}
          >
            {upNext ? (
              <>
                <span className="t-num text-muted-foreground w-4 shrink-0 text-center text-[14px]">{place + 1}</span>
                <Cover type="track" id={item.id} size={64} className="size-7 rounded-[3px]" />
              </>
            ) : (
              <>
                <GripVertical aria-hidden className="text-muted-foreground size-3.5 shrink-0 cursor-grab opacity-0 group-hover:opacity-100 pointer-coarse:hidden" />
                <RowLamp current={i === index && playing} />
              </>
            )}
            <button
              type="button"
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
              className={cn("min-w-0 flex-1 text-left outline-none", upNext ? "py-1 leading-tight" : "px-1 py-1.5")}
              onClick={() => jump(i)}
              onKeyDown={(event) => {
                if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
                event.preventDefault();
                move(i, event.key === "ArrowUp" ? i - 1 : i + 1);
              }}
            >
              <p className={cn("truncate group-has-focus-visible:underline", upNext ? "text-[13px] font-medium" : "text-sm", i === index && "text-brand-text")}>
                {item.title}
              </p>
              <p className="text-muted-foreground truncate text-xs">{item.artistName}</p>
            </button>
            <span className="text-muted-foreground text-xs tabular-nums">{formatDuration(item.duration)}</span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Remove ${item.title} from queue`}
              className="text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
              onClick={() => remove(i)}
            >
              <X />
            </Button>
            {upNext ? <GripVertical aria-hidden className="text-muted-foreground size-3.5 shrink-0 cursor-grab opacity-60 pointer-coarse:hidden" /> : null}
          </li>
        );
      })}
    </ol>
  );
});

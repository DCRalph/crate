"use client";

import { Pause, Play, Shuffle } from "lucide-react";

import { useListLoading } from "~/components/player/loading";
import { usePlayer, usePlayingFrom } from "~/components/player/store";
import { Button } from "~/components/ui/button";
import { LoadLine } from "~/components/ui/load-line";
import { cn } from "~/lib/utils";
import type { WebTrack } from "~/server/api/routers/library";

/**
 * The Play key for a whole list: an album, a playlist, an artist, Liked.
 * `from` names the list ("album:12"). While that is what the queue was played
 * from, the key pauses and resumes it, and reads Pause while it sounds. A
 * line fills along its foot from the press until the sound starts.
 * `compact` is the key with its sign alone, for sitting on a cover. `start`
 * is the track it always begins on, even with shuffle on.
 */
export function PlayKey({
  from,
  tracks,
  size,
  compact = false,
  start,
  className,
}: {
  from: string;
  tracks: WebTrack[];
  size?: "sm";
  compact?: boolean;
  start?: number;
  className?: string;
}) {
  const { mine, sounding, toggle } = usePlayingFrom(from);
  const loading = useListLoading(from);
  return (
    <Button
      variant="brand"
      size={size}
      aria-label={compact ? (sounding ? "Pause" : "Play") : undefined}
      aria-busy={loading !== null}
      disabled={!tracks.length}
      onClick={() => (mine ? toggle() : usePlayer.getState().play(tracks, start, from))}
      className={cn(compact && "h-10 w-12 shadow-[0_2px_6px_rgb(0_0_0/0.35)] disabled:opacity-100", className)}
    >
      {sounding ? <Pause className="fill-current" /> : <Play className="fill-current" />}
      {compact ? null : sounding ? "Pause" : "Play"}
      <LoadLine stage={loading} className="inset-x-2 bottom-1 h-0.5 rounded-full" />
    </Button>
  );
}

/**
 * Plays a whole list in a random order, turning the queue's shuffle on as the
 * deck's Shuffle key would. Sits beside `PlayKey`. `iconOnlyOnPhone` keeps its
 * sign alone on a phone, as the keys under a record's name do.
 */
export function ShuffleKey({ from, tracks, size, iconOnlyOnPhone = false }: { from: string; tracks: WebTrack[]; size?: "sm"; iconOnlyOnPhone?: boolean }) {
  const shuffle = () => {
    const player = usePlayer.getState();
    if (player.lineup === null) player.toggleShuffle();
    player.play(tracks, undefined, from);
  };
  return (
    <Button variant="secondary" size={size} disabled={!tracks.length} onClick={shuffle} aria-label={iconOnlyOnPhone ? "Shuffle" : undefined}>
      <Shuffle />
      <span className={cn(iconOnlyOnPhone && "max-sm:sr-only")}>Shuffle</span>
    </Button>
  );
}

/**
 * The same key on a cover tile, where the tracks have to be fetched first
 * (`onPlay`). It comes up when the tile is hovered or focused, and stays up
 * on the tile that is playing. From the press until the sound starts a line
 * fills along the foot of the cover. Sits in a box sized to the cover.
 */
export function TilePlayKey({ from, name, onPlay }: { from: string; name: string; onPlay: () => void }) {
  const { mine, sounding, toggle } = usePlayingFrom(from);
  const loading = useListLoading(from);
  return (
    <>
      <button
        type="button"
        aria-busy={loading !== null}
        aria-label={sounding ? `Pause ${name}` : `Play ${name}`}
        onClick={() => (mine ? toggle() : onPlay())}
        className={cn(
          "key bg-brand text-ink focus-visible:ring-ring/60 pointer-events-auto absolute right-2 bottom-2 grid h-9 w-11 place-items-center rounded-md outline-none transition-[opacity,translate] duration-200 ease-(--ease-out-expo) focus-visible:translate-y-0 focus-visible:opacity-100 focus-visible:ring-[3px]",
          // A phone has no hover, so only the tile that is playing shows its key there.
          sounding || loading ? "opacity-100" : "translate-y-1.5 opacity-0 group-hover:translate-y-0 group-hover:opacity-100 pointer-coarse:hidden",
        )}
      >
        {sounding ? <Pause className="size-4 fill-current" /> : <Play className="size-4 fill-current" />}
      </button>
      <LoadLine stage={loading} className="text-glass-ink inset-x-0 bottom-0 h-[3px]" />
    </>
  );
}

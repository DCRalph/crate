"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Pause, Play } from "lucide-react";

import { useCurrentTrack, usePlayer } from "~/components/player/store";
import { LoadError } from "~/components/shell/states";
import { Popover, PopoverContent, PopoverTrigger } from "~/components/ui/popover";
import { Skeleton } from "~/components/ui/skeleton";
import { count, formatDuration } from "~/lib/format";
import { cn } from "~/lib/utils";
import type { VersionTrack } from "~/server/api/routers/versions";
import { useTRPC } from "~/trpc/react";
import { TrackInfoDialog } from "./track-info";
import { TrackMenu } from "./track-table";

/** "3 versions", or "2 copies" when they are all the same recording. */
export const versionsWord = (versions: number, copies: boolean) => count(versions, copies ? "copy" : "version", copies ? "copies" : "versions");

/**
 * The quiet mark on a track row whose song has other versions or copies. It
 * opens the list of them over the row. Clicks inside it stay inside it, so
 * the row under it is neither chosen nor played.
 */
export function VersionsMark({ trackId, versions, copies }: { trackId: number; versions: number; copies: boolean }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/60 data-[state=open]:text-foreground shrink-0 rounded-sm text-xs font-normal tabular-nums outline-none focus-visible:ring-[3px]"
        >
          {versionsWord(versions, copies)}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[28rem] p-2"
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onContextMenu={(event) => event.stopPropagation()}
      >
        <VersionList trackId={trackId} />
      </PopoverContent>
    </Popover>
  );
}

/** Every version of a track's song, fetched when it is shown. Draws nothing when the track is the only one. */
export function VersionList({ trackId }: { trackId: number }) {
  const trpc = useTRPC();
  const versions = useQuery(trpc.versions.ofTrack.queryOptions({ trackId }));
  if (versions.isError) return <LoadError error={versions.error} />;
  if (!versions.data) return <VersionsSkeleton />;
  return <VersionRows tracks={versions.data} current={trackId} from={`versions:${trackId}`} />;
}

/**
 * Versions as rows of print: each one's label (Original when it has none)
 * and the folder it sits in, its format, bit rate and length, with a key
 * that plays it and the usual track menu. `current` is the track the list
 * was opened from, set in bold; `from` names the list for the queue.
 */
export function VersionRows({ tracks, current, from }: { tracks: VersionTrack[]; current?: number; from: string }) {
  const playingTrack = useCurrentTrack();
  const playing = usePlayer((state) => state.playing);
  const [info, setInfo] = useState<{ track: VersionTrack; open: boolean } | null>(null);

  return (
    <>
      <ul className="text-sm">
        {tracks.map((track, index) => {
          const isPlaying = playingTrack?.id === track.id;
          return (
            <li key={track.id} className="group grid grid-cols-[auto_minmax(0,1fr)_auto_auto_auto_auto] items-center gap-x-3 border-b py-1.5 pl-1 last:border-b-0">
              <button
                type="button"
                aria-label={isPlaying && playing ? `Pause ${track.title}` : `Play ${track.title}`}
                onClick={() => (isPlaying ? usePlayer.getState().setPlaying(!playing) : usePlayer.getState().play(tracks, index, from))}
                className="focus-visible:ring-ring/60 inline-flex h-6 items-center gap-1.5 rounded-sm outline-none focus-visible:ring-[3px]"
              >
                <span key={String(isPlaying)} className={cn("lamp", isPlaying && "animate-pop")} data-lit={isPlaying} aria-hidden />
                {isPlaying && playing ? <Pause className="size-3.5 fill-current" /> : <Play className="size-3.5 fill-current" />}
              </button>
              <span className="min-w-0">
                <span className={cn("block truncate", track.id === current && "font-semibold")} aria-current={track.id === current || undefined}>
                  {track.label ?? "Original"}
                </span>
                <span className="text-muted-foreground block truncate text-xs" title={track.folder || undefined}>
                  {track.folder || "Top folder"}
                </span>
              </span>
              <span className="text-muted-foreground text-xs uppercase">{track.suffix}</span>
              <span className="text-muted-foreground text-right text-xs tabular-nums">{track.bitRate ? `${track.bitRate} kbps` : null}</span>
              <span className="text-muted-foreground w-10 text-right tabular-nums">{formatDuration(track.duration)}</span>
              <TrackMenu track={track} onInfo={() => setInfo({ track, open: true })} />
            </li>
          );
        })}
      </ul>
      {info ? <TrackInfoDialog track={info.track} open={info.open} onOpenChange={(open) => setInfo({ ...info, open })} /> : null}
    </>
  );
}

/** Static lines in the shape of the rows, while they load. */
export function VersionsSkeleton({ rows = 2 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-2 py-1" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-9 w-full" />
      ))}
    </div>
  );
}

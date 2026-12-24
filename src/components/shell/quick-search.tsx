"use client";

import Link from "next/link";
import { useEffect, useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Play } from "lucide-react";
import { toast } from "sonner";

import { Cover } from "~/components/library/cover";
import { useListLoading } from "~/components/player/loading";
import { playWhenLoaded, usePlayer } from "~/components/player/store";
import { Button } from "~/components/ui/button";
import { LoadLine } from "~/components/ui/load-line";
import { PopoverContent } from "~/components/ui/popover";
import { Skeleton } from "~/components/ui/skeleton";
import { finder } from "~/lib/find";
import { count, formatDuration } from "~/lib/format";
import { searchHref, type SearchKind } from "~/lib/search";
import { cn } from "~/lib/utils";
import type { WebTrack } from "~/server/api/routers/library";
import { useTRPC, type RouterOutputs } from "~/trpc/react";

/** How many of each kind the box shows. */
const few = 3;

type Found = RouterOutputs["library"]["search"];
type PlaylistRow = RouterOutputs["playlists"]["list"][number];

/** One result in the box, in the order the arrows step through them. */
type Option =
  | { kind: "artist"; key: string; artist: Found["artists"][number]; top: boolean }
  | { kind: "album"; key: string; album: Found["albums"][number] }
  | { kind: "track"; key: string; track: WebTrack; number: number }
  | { kind: "playlist"; key: string; playlist: PlaylistRow };

type Group = { title: string; total: number; all: string; options: Option[] };

/**
 * The results under the search box while typing, anywhere but the results
 * page itself: the closest artist on top, then a few albums, tracks and
 * playlists, then any other artists, each group with its full count. The
 * arrows choose, Enter plays what is chosen (or, with nothing chosen, opens
 * the results page), Shift Enter opens the results page, Escape closes.
 *
 * The box keeps the keyboard throughout: the results are its listbox
 * (`inputProps`), and its own key handler asks `onKeyDown` first. `panel` is
 * the popover's content, to sit in the `Popover` the box is anchored in.
 */
export function useQuickSearch({ query, enabled, onSeeAll, onLeave }: { query: string; enabled: boolean; onSeeAll: () => void; onLeave: () => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const listId = useId();

  // Asked for once typing pauses, so every letter isn't a search of its own.
  const [debounced, setDebounced] = useState(query.trim());
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 150);
    return () => clearTimeout(timer);
  }, [query]);
  const asking = enabled && debounced.length > 0;
  const results = useQuery(trpc.library.search.queryOptions({ query: debounced, limit: few }, { enabled: asking, placeholderData: keepPreviousData }));
  const allPlaylists = useQuery(trpc.playlists.list.queryOptions(undefined, { enabled: asking }));

  /** Which option the arrows are on; -1 is none, the box itself. */
  const [active, setActive] = useState(-1);
  const [dismissed, setDismissed] = useState(false);
  // New text opens the results again, with nothing chosen.
  const [seen, setSeen] = useState(query);
  if (query !== seen) {
    setSeen(query);
    setActive(-1);
    setDismissed(false);
  }

  const found = results.data;
  const matches = finder(debounced);
  const playlists = (allPlaylists.data ?? []).filter((playlist) => matches(playlist.name));
  const all = (kind?: SearchKind) => searchHref(debounced, kind);
  const everyGroup: Group[] = found
    ? [
        { title: "Top result", total: found.totals.artists, all: all("artists"), options: found.artists.slice(0, 1).map((artist) => ({ kind: "artist", key: `artist:${artist.id}`, artist, top: true })) },
        { title: "Albums", total: found.totals.albums, all: all("albums"), options: found.albums.map((album) => ({ kind: "album", key: `album:${album.id}`, album })) },
        { title: "Tracks", total: found.totals.tracks, all: all("tracks"), options: found.tracks.map((track, index) => ({ kind: "track", key: `track:${track.id}`, track, number: index + 1 })) },
        { title: "Playlists", total: playlists.length, all: all(), options: playlists.slice(0, few).map((playlist) => ({ kind: "playlist", key: `playlist:${playlist.id}`, playlist })) },
        { title: "Artists", total: found.totals.artists, all: all("artists"), options: found.artists.slice(1).map((artist) => ({ kind: "artist", key: `artist:${artist.id}`, artist, top: false })) },
      ]
    : [];
  const groups = everyGroup.filter((group) => group.options.length > 0);
  const options = groups.flatMap((group) => group.options);
  const chosen = options[active];
  const open = enabled && query.trim().length > 0 && !dismissed;

  const playList = async (name: string, from: string, load: () => Promise<WebTrack[]>) => {
    try {
      const result = await playWhenLoaded(load, from);
      if (result === "empty") toast(`${name} has no tracks.`);
    } catch {
      toast.error(`Couldn't play ${name}.`);
    }
  };
  const play = (option: Option) => {
    switch (option.kind) {
      case "track":
        return usePlayer.getState().play([option.track], 0, option.key);
      case "album":
        return void playList(option.album.name, `album:${option.album.id}`, async () => (await queryClient.fetchQuery(trpc.library.album.queryOptions({ id: option.album.id }))).tracks);
      case "artist":
        return void playList(option.artist.name, `artist:${option.artist.id}`, async () => (await queryClient.fetchQuery(trpc.library.artist.queryOptions({ id: option.artist.id }))).tracks);
      case "playlist":
        return void playList(option.playlist.name, `playlist:${option.playlist.id}`, async () => (await queryClient.fetchQuery(trpc.playlists.byId.queryOptions({ id: option.playlist.id }))).tracks);
    }
  };

  /** Takes a key pressed in the box. Says whether it was the results'. */
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!open) {
      if (event.key !== "ArrowDown" || !enabled || !query.trim()) return false;
      event.preventDefault();
      setDismissed(false);
      return true;
    }
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
        event.preventDefault();
        setActive(Math.max(-1, Math.min(options.length - 1, (chosen ? active : -1) + (event.key === "ArrowDown" ? 1 : -1))));
        return true;
      case "Enter":
        if (!event.shiftKey && !chosen) return false;
        event.preventDefault();
        if (chosen && !event.shiftKey) play(chosen);
        else onSeeAll();
        return true;
      case "Escape":
        event.preventDefault();
        setDismissed(true);
        return true;
      default:
        return false;
    }
  };

  const optionId = (option: Option) => `${listId}-${option.key}`;
  const inputProps = {
    role: "combobox",
    "aria-expanded": open,
    "aria-controls": open ? listId : undefined,
    "aria-autocomplete": "list",
    "aria-activedescendant": open && chosen ? optionId(chosen) : undefined,
  } as const;

  const panel = (
    <PopoverContent
      align="start"
      sideOffset={6}
      className="w-[26rem] p-0"
      // The box keeps the keyboard: nothing in here takes focus, and a press in here doesn't take it away.
      onOpenAutoFocus={(event) => event.preventDefault()}
      onCloseAutoFocus={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
      // A press on the box itself isn't outside it.
      onInteractOutside={(event) => event.target instanceof Element && event.target.closest("[role=search]") && event.preventDefault()}
      // Escape is the box's to handle, so it closes these and not anything behind them.
      onEscapeKeyDown={(event) => event.preventDefault()}
    >
      {!found || (!options.length && (results.isPlaceholderData || allPlaylists.isLoading)) ? (
        results.isError ? (
          <p className="text-muted-foreground px-3 py-3 text-sm">{results.error.message}</p>
        ) : (
          <SearchSkeleton />
        )
      ) : options.length ? (
        <div id={listId} role="listbox" aria-label="Results" className={cn("py-1 transition-opacity", results.isPlaceholderData && "opacity-60")}>
          {groups.map((group) => (
            <div key={group.title} role="group" aria-label={group.title} className="py-1">
              <div className="flex items-baseline justify-between px-3 pt-1 pb-1">
                <span className="t-label text-muted-foreground text-[11px]">{group.title}</span>
                {group.title === "Top result" ? null : (
                  <Link href={group.all} onClick={onLeave} tabIndex={-1} className="text-muted-foreground hover:text-foreground t-num text-[13px] hover:underline">
                    All {group.total.toLocaleString()}
                  </Link>
                )}
              </div>
              {group.options.map((option) => {
                const index = options.indexOf(option);
                return (
                  <Row key={option.key} id={optionId(option)} from={option.key} active={index === active} onHover={() => setActive(index)}>
                    <OptionRow option={option} onPlay={() => play(option)} onLeave={onLeave} />
                  </Row>
                );
              })}
            </div>
          ))}
        </div>
      ) : (
        <p className="text-muted-foreground px-3 py-3 text-sm">Nothing in the crate for “{debounced}”.</p>
      )}
      <div className="flex items-center gap-3 border-t px-3 py-2 text-[11px]">
        <span className="text-muted-foreground flex flex-wrap items-center gap-x-2.5 gap-y-1 pointer-coarse:hidden">
          <Hint keys={["↑", "↓"]}>choose</Hint>
          <Hint keys={["Enter"]}>play</Hint>
          <Hint keys={["Shift", "Enter"]}>all</Hint>
        </span>
        <Link href={searchHref(debounced)} onClick={onLeave} tabIndex={-1} className="t-label ml-auto text-[11px] hover:underline">
          See everything
        </Link>
      </div>
    </PopoverContent>
  );

  return { open, setOpen: (next: boolean) => setDismissed(!next), inputProps, onKeyDown, panel };
}

/** Static lines in the shape of the results while the first of them load. */
function SearchSkeleton() {
  return (
    <div className="animate-arrive flex flex-col gap-3 px-3 py-3" aria-hidden>
      {[55, 70, 40, 60].map((width) => (
        <div key={width} className="flex items-center gap-2.5">
          <Skeleton className="size-7 shrink-0 rounded-[3px]" />
          <Skeleton className="h-3.5" style={{ width: `${width}%` }} />
        </div>
      ))}
    </div>
  );
}

/**
 * One option's line: the arrows' choice is shaded with a coral edge, as a
 * chosen track row is. Once played, a line fills along its foot until it
 * sounds (`from` names it as the queue does).
 */
function Row({ id, from, active, onHover, children }: { id: string; from: string; active: boolean; onHover: () => void; children: ReactNode }) {
  return (
    <div
      id={id}
      role="option"
      aria-selected={active}
      onMouseMove={active ? undefined : onHover}
      className={cn("relative", active && "bg-muted shadow-[inset_3px_0_0_var(--brand)]")}
    >
      {children}
      <LoadLine stage={useListLoading(from)} className="inset-x-0 bottom-0 h-0.5" />
    </div>
  );
}

const line = "flex w-full min-w-0 items-center gap-2.5 px-3 text-left text-sm outline-none";

/** What an option shows. A track plays when pressed; anything else opens its page, and the top artist has a Play key too. */
function OptionRow({ option, onPlay, onLeave }: { option: Option; onPlay: () => void; onLeave: () => void }) {
  switch (option.kind) {
    case "track": {
      const { track } = option;
      return (
        <button type="button" tabIndex={-1} onClick={onPlay} className={cn(line, "h-9")}>
          <span className="t-num text-muted-foreground w-4 shrink-0 text-[15px]">{option.number}</span>
          <span className="min-w-0 truncate font-medium">{track.title}</span>
          <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">{track.albumName}</span>
          <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{formatDuration(track.duration)}</span>
        </button>
      );
    }
    case "artist": {
      const { artist } = option;
      if (!option.top) {
        return (
          <Link href={`/artists/${artist.id}`} tabIndex={-1} onClick={onLeave} className={cn(line, "h-10")}>
            <Cover type="artist" id={artist.id} size={64} className="size-7 shrink-0" />
            <span className="min-w-0 flex-1 truncate font-medium">{artist.name}</span>
            <span className="text-muted-foreground shrink-0 text-xs">{count(artist.albumCount, "album")}</span>
          </Link>
        );
      }
      return (
        <div className="flex items-center pr-3">
          <Link href={`/artists/${artist.id}`} tabIndex={-1} onClick={onLeave} className={cn(line, "h-14 flex-1")}>
            <Cover type="artist" id={artist.id} size={96} className="size-10 shrink-0" />
            <span className="min-w-0">
              <span className="font-title block truncate text-[19px] leading-tight">{artist.name}</span>
              <span className="text-muted-foreground block truncate text-xs">Artist, {count(artist.albumCount, "album")}</span>
            </span>
          </Link>
          <Button variant="brand" size="sm" tabIndex={-1} onClick={onPlay}>
            <Play className="fill-current" />
            Play
          </Button>
        </div>
      );
    }
    case "album": {
      const { album } = option;
      return (
        <Link href={`/albums/${album.id}`} tabIndex={-1} onClick={onLeave} className={cn(line, "h-10")}>
          <Cover type="album" id={album.id} size={64} className="size-7 shrink-0" />
          <span className="min-w-0 truncate font-medium">{album.name}</span>
          <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">{album.artistName}</span>
          {album.year ? <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{album.year}</span> : null}
        </Link>
      );
    }
    case "playlist": {
      const { playlist } = option;
      return (
        <Link href={`/playlists/${playlist.id}`} tabIndex={-1} onClick={onLeave} className={cn(line, "h-10")}>
          <Cover type="playlist" id={playlist.id} version={playlist.coverKey} size={64} className="size-7 shrink-0" />
          <span className="min-w-0 flex-1 truncate font-medium">{playlist.name}</span>
          <span className="text-muted-foreground shrink-0 text-xs">{count(playlist.trackCount, "track")}</span>
        </Link>
      );
    }
  }
}

/** A key hint in the strip under the results. */
function Hint({ keys, children }: { keys: string[]; children: ReactNode }) {
  return (
    <span className="flex items-center gap-1">
      {keys.map((key) => (
        <kbd key={key} className="min-w-5 rounded-sm border px-1 text-center font-sans text-[11px]">
          {key}
        </kbd>
      ))}
      {children}
    </span>
  );
}

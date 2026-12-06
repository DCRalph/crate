"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ListEnd, ListPlus, ListStart, Pause, Play } from "lucide-react";
import { toast } from "sonner";

import { DataTable, useDataTable, useTableWidth, type BulkAction, type DataTableColumn } from "~/components/data-table";
import { Cover } from "~/components/library/cover";
import { LikeButton } from "~/components/library/like-button";
import { RowWave } from "~/components/library/row-wave";
import { useTrackRows } from "~/components/library/track-rows";
import { usePendingTracks } from "~/components/library/pending-tracks";
import { contextKit, TrackActions } from "~/components/library/track-actions";
import { TrackInfoDialog } from "~/components/library/track-info";
import { TrackMenu } from "~/components/library/track-table";
import { VersionsMark } from "~/components/library/versions";
import { LocalTime } from "~/components/local-time";
import { startTrackAt } from "~/components/player/playhead";
import { rowNumber, useNumbered } from "~/components/player/selection";
import { useCurrentTrack, usePlayer } from "~/components/player/store";
import { Page } from "~/components/shell/page";
import { LoadError } from "~/components/shell/states";
import { Button } from "~/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "~/components/ui/context-menu";
import { count, formatDuration } from "~/lib/format";
import { camelotKeys, formatBpm, keyName } from "~/lib/musical-key";
import { cn } from "~/lib/utils";
import type { WebTrack } from "~/server/api/routers/library";
import { audioTypes } from "~/server/library/audio";
import { useTRPC, type RouterOutputs } from "~/trpc/react";
import { Duplicates } from "./duplicates";

type Track = RouterOutputs["library"]["tracks"]["rows"][number];
/** A track with its place on the page, which is the number printed on its row. */
type Row = Track & { index: number };

const formats = Object.keys(audioTypes).map((suffix) => ({ label: suffix.toUpperCase(), value: suffix }));
const keys = camelotKeys.map((code) => ({ label: `${code} ${keyName(code)}`, value: code }));

/**
 * Cover and title, and how many versions of the song there are when there are others. On a table too narrow for
 * the Artist column, the artist goes under the title so it is never lost.
 */
function TitleCell({ row, song }: { row: Row; song?: { versions: number; copies: boolean } }) {
  const width = useTableWidth();
  return (
    <span className="flex min-w-0 items-center gap-3">
      <Cover type="album" id={row.albumId} size={64} className="size-8" />
      <span className="min-w-0">
        <span className="flex items-baseline gap-2">
          <span className="truncate font-medium">{row.title}</span>
          {song?.versions ? <VersionsMark trackId={row.id} versions={song.versions} copies={song.copies} /> : null}
        </span>
        {width !== null && width < 560 ? <span className="text-muted-foreground block truncate text-xs">{row.artistName}</span> : null}
      </span>
    </span>
  );
}

/** A row's number and lamp. Clicking plays the page from that row; on the row that is playing it pauses. */
function PlayCell({ row, onPlay }: { row: Row; onPlay: (index: number) => void }) {
  const isCurrent = useCurrentTrack()?.id === row.id;
  const playing = usePlayer((state) => state.playing);
  return (
    <button
      type="button"
      aria-label={isCurrent && playing ? `Pause ${row.title}` : `Play ${row.title}`}
      onClick={() => (isCurrent ? usePlayer.getState().setPlaying(!playing) : onPlay(row.index))}
      className="group/play focus-visible:ring-ring/60 inline-flex h-6 items-center gap-2 rounded-sm outline-none focus-visible:ring-[3px]"
    >
      {/* Keyed, so the lamp pops once as it lights. */}
      <span key={String(isCurrent)} className={cn("lamp", isCurrent && "animate-pop")} data-lit={isCurrent} aria-hidden />
      <span className={cn("t-num w-6 text-left text-[15px] group-hover/play:hidden", isCurrent ? "text-foreground" : "text-muted-foreground")}>
        {rowNumber(row.index)}
      </span>
      <span className="hidden w-6 group-hover/play:block">
        {isCurrent && playing ? <Pause className="size-3.5 fill-current" /> : <Play className="size-3.5 fill-current" />}
      </span>
    </button>
  );
}

/**
 * Every track in the library as one table: search it, sort it by any column,
 * filter it by format, year or when it was added. Rows are numbered on the
 * page; a row's number, a double click, or typing the number and Enter plays
 * the page from there. Rows can be ticked and queued or made into a playlist
 * together, and a right-click on a row brings up its menu, for every ticked
 * row when it is one of them. Duplicates shows the sets of copies instead.
 */
export function TracksView() {
  const trpc = useTRPC();
  const pathname = usePathname();
  // Duplicates swaps the table for the sets of copies, kept in the address so Back finds it.
  const duplicates = useSearchParams().get("view") === "duplicates";
  const sets = useQuery(trpc.versions.duplicates.queryOptions(undefined, { enabled: duplicates }));
  const [info, setInfo] = useState<{ track: WebTrack; open: boolean } | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  /** The tracks a right-click was for. Kept after the menu closes, so it doesn't empty as it fades. */
  const [menuFor, setMenuFor] = useState<Row[]>([]);
  const router = useRouter();
  const play = (index: number) => usePlayer.getState().play(rows, index);
  // Each row's small waveform and how often this person has played it, for the page in one go.
  const extras = useTrackRows(useMemo(() => rows.map((row) => row.id), [rows]));

  const columns = useMemo<DataTableColumn<Row>[]>(
    () => [
      { id: "play", header: "No.", hideable: false, className: "w-16 pl-4", headerClassName: "pl-4", cell: (row) => <PlayCell row={row} onPlay={(index) => usePlayer.getState().play(rows, index)} /> },
      {
        id: "title",
        header: "Title",
        sortable: true,
        hideable: false,
        // On a phone the title takes all the room the other columns leave.
        className: "max-w-0 py-1.5 sm:w-2/5",
        cell: (row) => <TitleCell row={row} song={extras[row.id]} />,
      },
      {
        id: "artistName",
        header: "Artist",
        sortable: true,
        filterable: true,
        showFrom: 560,
        className: "max-w-0 w-1/4 truncate",
        cell: (row) => (
          <Link href={`/artists/${row.artistId}`} className="text-muted-foreground hover:text-foreground hover:underline" onClick={(event) => event.stopPropagation()}>
            {row.artistName}
          </Link>
        ),
      },
      {
        id: "albumName",
        header: "Album",
        sortable: true,
        filterable: true,
        showFrom: 960,
        className: "max-w-0 w-1/5 truncate",
        cell: (row) => (
          <Link href={`/albums/${row.albumId}`} className="text-muted-foreground hover:text-foreground hover:underline" onClick={(event) => event.stopPropagation()}>
            {row.albumName}
          </Link>
        ),
      },
      { id: "genre", header: "Genre", sortable: true, filterable: true, showFrom: 1180, cell: (row) => <span className="text-muted-foreground">{row.genre ?? ""}</span> },
      { id: "year", header: "Year", type: "number", sortable: true, filterable: true, showFrom: 1100, cell: (row) => <span className="text-muted-foreground tabular-nums">{row.year ?? ""}</span> },
      {
        id: "bpm",
        header: "BPM",
        type: "number",
        sortable: true,
        filterable: true,
        showFrom: 900,
        cell: (row) => <span className="t-num text-muted-foreground text-[15px]">{row.bpm ? formatBpm(row.bpm) : null}</span>,
      },
      {
        id: "key",
        header: "Key",
        type: "badge",
        sortable: true,
        filterable: true,
        options: keys,
        showFrom: 900,
        cell: (row) => (row.key ? <span className="t-num text-muted-foreground text-[15px]" title={keyName(row.key)}>{row.key}</span> : null),
      },
      { id: "suffix", header: "Format", type: "badge", sortable: true, filterable: true, options: formats, showFrom: 760, badge: (value) => ({ label: String(value).toUpperCase() }) },
      { id: "bitRate", header: "kbps", type: "number", align: "right", sortable: true, filterable: true, defaultHidden: true, showFrom: 760 },
      {
        id: "createdAt",
        header: "Added",
        type: "date",
        sortable: true,
        filterable: true,
        defaultHidden: true,
        showFrom: 760,
        cell: (row) => (
          <span className="text-muted-foreground">
            <LocalTime date={row.createdAt} format="relative" />
          </span>
        ),
      },
      {
        id: "waveform",
        header: "Waveform",
        showFrom: 1180,
        className: "w-32 py-0",
        cell: (row) => {
          const peaks = extras[row.id]?.peaks;
          if (!peaks) return null;
          const playFrom = (seconds: number) => {
            startTrackAt(row.id, seconds);
            usePlayer.getState().play(rows, row.index);
          };
          return <RowWave peaks={peaks} trackId={row.id} duration={row.duration} title={row.title} onPlayFrom={playFrom} />;
        },
      },
      {
        id: "plays",
        header: "Plays",
        align: "right",
        showFrom: 1040,
        cell: (row) => <span className="t-num text-muted-foreground text-[15px]">{extras[row.id]?.plays || null}</span>,
      },
      // Left off the narrowest screens, where the title needs the room more. Every column but the title waits for
      // the table to be wide enough (`showFrom`), in the order the title can spare them.
      { id: "duration", header: "Time", align: "right", sortable: true, showFrom: 430, cell: (row) => <span className="text-muted-foreground tabular-nums">{formatDuration(row.duration)}</span> },
      {
        id: "actions",
        header: "",
        hideable: false,
        className: "w-20 py-0",
        // The menu button normally waits for its row to be hovered; in this table it is always there.
        cell: (row) => (
          <span className="flex items-center justify-end [&_button]:opacity-100">
            <LikeButton track={row} />
            <TrackMenu track={row} onInfo={() => setInfo({ track: row, open: true })} />
          </span>
        ),
      },
    ],
    [rows, extras],
  );

  const table = useDataTable({ columns, getRowId: (row) => String(row.id), urlKey: "tracks", pageSize: 50, defaultSort: [{ id: "title", desc: false }] });
  const tracks = useQuery(trpc.library.tracks.queryOptions(table.queryInput, { placeholderData: (previous) => previous }));

  // The rows with their numbers. Kept in state so the cells above can start the page playing from any of them.
  const data = tracks.data?.rows;
  // Starts from nothing seen, so rows already in the cache (coming back to the page) are taken in at once.
  const [seen, setSeen] = useState<typeof data>(undefined);
  if (data !== seen) {
    setSeen(data);
    setRows((data ?? []).map((track, index) => ({ ...track, index })));
  }
  // Row numbers only play while the table is what is shown.
  useNumbered(duplicates ? 0 : rows.length, play);

  const said = (chosen: Row[]) => (chosen.length === 1 ? chosen[0]!.title : count(chosen.length, "track"));
  const bulkActions: BulkAction<Row>[] = [
    {
      label: "Play next",
      icon: ListStart,
      onClick: (chosen) => {
        usePlayer.getState().playNext(chosen);
        toast(`Playing next: ${said(chosen)}`);
      },
    },
    {
      label: "Add to queue",
      icon: ListEnd,
      onClick: (chosen) => {
        usePlayer.getState().enqueue(chosen);
        toast(`Added to queue: ${said(chosen)}`);
      },
    },
    {
      // The tracks wait while the person names the playlist on its own page. An existing playlist is in the right-click menu.
      label: "New playlist",
      icon: ListPlus,
      onClick: (chosen) => {
        usePendingTracks.getState().set(
          chosen.map((track) => track.id),
          said(chosen),
        );
        router.push("/playlists/new");
      },
    },
  ];

  const views = { All: pathname, Duplicates: `${pathname}?view=duplicates` };
  return (
    <Page
      detail={duplicates ? (sets.data ? count(sets.data.length, "set") : null) : tracks.data ? count(tracks.data.total, "track") : null}
      actions={
        <div role="group" aria-label="View" className="flex gap-1">
          {Object.entries(views).map(([label, href]) => {
            const current = (label === "Duplicates") === duplicates;
            return (
              <Button key={label} variant={current ? "default" : "outline"} size="sm" aria-pressed={current} onClick={() => router.replace(href)}>
                {label}
              </Button>
            );
          })}
        </div>
      }
    >
      {duplicates ? (
        <Duplicates />
      ) : tracks.isError ? (
        <LoadError error={tracks.error} />
      ) : (
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div
              onContextMenu={(event) => {
                const id = event.target instanceof Element ? event.target.closest<HTMLElement>("tr[data-row-id]")?.dataset.rowId : undefined;
                const row = rows.find((item) => String(item.id) === id);
                if (!row) return event.preventDefault();
                const ticked = table.getSelectedRows(rows);
                setMenuFor(ticked.includes(row) ? ticked : [row]);
              }}
            >
              <DataTable
                api={table}
                columns={columns}
                data={rows}
                total={tracks.data?.total ?? 0}
                isLoading={tracks.isPending}
                isFetching={tracks.isFetching}
                searchPlaceholder="Title, artist or album"
                onRowDoubleClick={(row) => play(row.index)}
                bulkActions={bulkActions}
                emptyMessage="No tracks match."
              />
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent className="w-52">
            <TrackActions kit={contextKit} tracks={menuFor} onInfo={(track) => setInfo({ track, open: true })} />
          </ContextMenuContent>
        </ContextMenu>
      )}
      {info ? <TrackInfoDialog track={info.track} open={info.open} onOpenChange={(open) => setInfo({ ...info, open })} /> : null}
    </Page>
  );
}

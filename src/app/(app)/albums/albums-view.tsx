"use client";

import Link from "next/link";
import { Disc3, History } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { AlbumGrid, AlbumGridSkeleton } from "~/components/library/album-grid";
import { PlayKey, ShuffleKey } from "~/components/library/play-key";
import { Page } from "~/components/shell/page";
import { Empty, LoadError } from "~/components/shell/states";
import { Button } from "~/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "~/components/ui/select";
import { albumsHref, browseFrom, decadeFrom, genreKey, shortDecadeName, type BrowseFilter } from "~/lib/browse";
import { cn } from "~/lib/utils";
import { useTRPC } from "~/trpc/react";

const sorts = {
  added: "Recently added",
  name: "Name",
  artist: "Artist",
  year: "Year",
  recent: "Recently played",
  frequent: "Most played",
} as const;
type Sort = keyof typeof sorts;

const isSort = (value: string | null): value is Sort => value !== null && value in sorts;

/**
 * Every album the user can reach, as a grid, a page at a time, or those of
 * one genre or decade (or both), which Browse opens. The order and the
 * filters are kept in the address (?sort=name&genre=Jazz&decade=1960), so
 * coming Back from an album finds the same grid. Changing either leaves the
 * old grid up, dimmed, until the new one is in. A filtered grid has Play and
 * Shuffle for every track in it.
 */
export function AlbumsView({ isAdmin }: { isAdmin: boolean }) {
  const trpc = useTRPC();
  const router = useRouter();
  const params = useSearchParams();
  const chosen = params.get("sort");
  const sort: Sort = isSort(chosen) ? chosen : "added";
  const filter: BrowseFilter = { genre: params.get("genre")?.trim() || undefined, decade: decadeFrom(params.get("decade")) ?? undefined };
  const filtered = filter.genre !== undefined || filter.decade !== undefined;
  const show = (next: BrowseFilter, nextSort = sort) => router.replace(albumsHref(next, nextSort === "added" ? undefined : nextSort));
  const albums = useInfiniteQuery(
    trpc.library.albums.infiniteQueryOptions({ sort, ...filter }, { getNextPageParam: (last) => last.nextCursor, placeholderData: keepPreviousData }),
  );
  const matching = useQuery(trpc.library.filtered.queryOptions(filter, { enabled: filtered, placeholderData: keepPreviousData }));
  const browse = useQuery(trpc.library.browse.queryOptions());
  const items = albums.data?.pages.flatMap((page) => page.items) ?? [];
  const byPlays = sort === "recent" || sort === "frequent";
  // While another filter's tracks stand in, the keys wait rather than play the wrong ones.
  const tracks = matching.isPlaceholderData ? [] : (matching.data?.tracks ?? []);

  return (
    <Page
      detail={filtered && matching.data && browse.data ? `${matching.data.albumCount.toLocaleString("en")} of ${browse.data.total.toLocaleString("en")}` : null}
      actions={
        <>
          {filtered ? (
            <>
              <ShuffleKey from={browseFrom(filter)} tracks={tracks} size="sm" />
              <PlayKey from={browseFrom(filter)} tracks={tracks} size="sm" />
            </>
          ) : null}
          <Select value={sort} onValueChange={(value) => isSort(value) && show(filter, value)}>
            <SelectTrigger size="sm" aria-label="Sort albums" className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {Object.entries(sorts).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </>
      }
    >
      {browse.data && (browse.data.genres.length || browse.data.decades.length) ? (
        <Filters filter={filter} genres={browse.data.genres} decades={browse.data.decades.map((row) => row.decade)} onChange={show} />
      ) : null}
      {albums.isPending ? (
        <AlbumGridSkeleton />
      ) : albums.isError ? (
        <LoadError error={albums.error} />
      ) : items.length === 0 ? (
        filtered ? (
          <Empty icon={Disc3}>No albums here.</Empty>
        ) : byPlays ? (
          <Empty icon={History}>Nothing played yet. This fills in as you listen.</Empty>
        ) : isAdmin ? (
          <Empty
            icon={Disc3}
            action={
              <Button asChild variant="brand">
                <Link href="/admin/libraries">Add a library</Link>
              </Button>
            }
          >
            The crate is empty. Point it at a folder of music and it fills itself.
          </Empty>
        ) : (
          <Empty icon={Disc3}>The crate is empty. Ask whoever runs this server for a library.</Empty>
        )
      ) : (
        <div className={cn("transition-opacity", albums.isPlaceholderData && "opacity-60")}>
          <AlbumGrid albums={items} />
          {albums.hasNextPage ? (
            <div className="mt-8 flex justify-center">
              <Button variant="outline" disabled={albums.isFetchingNextPage} onClick={() => albums.fetchNextPage()}>
                Show more
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </Page>
  );
}

/**
 * The genre and decade an Albums grid is narrowed to: a genre picker, a row
 * of decade keys (the decades the library has), and Clear while either is set.
 */
function Filters({
  filter,
  genres,
  decades,
  onChange,
}: {
  filter: BrowseFilter;
  genres: { key: string; name: string }[];
  decades: number[];
  onChange: (next: BrowseFilter) => void;
}) {
  const genre = filter.genre === undefined ? "any" : genreKey(filter.genre);
  return (
    <div className="-mt-1 mb-5 flex flex-wrap items-center gap-3">
      {genres.length ? (
        <Select
          value={genre}
          onValueChange={(key) => onChange({ ...filter, genre: key === "any" ? undefined : genres.find((row) => row.key === key)?.name })}
        >
          <SelectTrigger size="sm" aria-label="Genre" className="w-44">
            <SelectValue placeholder={filter.genre} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="any">Any genre</SelectItem>
            {genres.map((row) => (
              <SelectItem key={row.key} value={row.key}>
                {row.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
      {decades.length ? (
        <div role="group" aria-label="Decade" className="bg-field flex flex-wrap gap-0.5 rounded-[7px] p-[3px] shadow-[inset_0_0_0_1px_var(--border)]">
          {[undefined, ...decades].map((decade) => {
            const current = filter.decade === decade;
            return (
              <button
                key={decade ?? "any"}
                type="button"
                aria-pressed={current}
                aria-label={decade === undefined ? "Any decade" : `${decade}s`}
                onClick={() => onChange({ ...filter, decade })}
                className={cn(
                  "t-num focus-visible:ring-ring/60 grid h-[26px] min-w-[38px] place-items-center rounded-[5px] px-2 text-[15px] outline-none focus-visible:ring-[3px]",
                  current ? "bg-strip text-ink shadow-[inset_0_-2px_0_rgb(0_0_0/0.2)]" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {decade === undefined ? "Any" : shortDecadeName(decade)}
              </button>
            );
          })}
        </div>
      ) : null}
      {filter.genre !== undefined || filter.decade !== undefined ? (
        <button
          type="button"
          onClick={() => onChange({})}
          className="text-muted-foreground hover:text-foreground text-xs underline underline-offset-3 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60"
        >
          Clear
        </button>
      ) : null}
    </div>
  );
}

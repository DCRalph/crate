"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Disc3 } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { AlbumGrid, AlbumGridSkeleton } from "~/components/library/album-grid";
import { TilePlayKey } from "~/components/library/play-key";
import { oneRow, Tile, tileGrid } from "~/components/library/tile";
import { rowLetters, tileCode, useNumbered, type RowLetter } from "~/components/player/selection";
import { playWhenLoaded, usePlayer } from "~/components/player/store";
import { Page } from "~/components/shell/page";
import { Empty, LoadError, SectionHeading } from "~/components/shell/states";
import { Button } from "~/components/ui/button";
import { albumsHref, browseFrom, decadeName, type BrowseFilter } from "~/lib/browse";
import { count } from "~/lib/format";
import { cn } from "~/lib/utils";
import { useTRPC } from "~/trpc/react";

/** A genre or decade as a tile: what it shows, and the filter it opens on Albums and plays. */
type BrowseTile = { key: string; name: string; albumCount: number; filter: BrowseFilter; cover: { drawn: React.ReactNode; art?: string } };

/** "All 14" shows only while one row leaves some out: one row holds 2, 3, 4, 5 or 6 tiles as the screen widens (see `one-row`). */
const allKeyHidden: Partial<Record<number, string>> = { 3: "sm:hidden", 4: "lg:hidden", 5: "xl:hidden", 6: "2xl:hidden" };

/**
 * A way into the library by genre and by decade. Genres are record labels,
 * drawn as an album without art gets one, biggest first in one row that opens
 * to all of them; decades are plates. Each tile opens Albums with that filter
 * set, and plays it from its code ("A2") or its key. Then what is newest. Rows
 * are lettered in the order shown, as on Home.
 */
export function BrowseView({ isAdmin }: { isAdmin: boolean }) {
  const trpc = useTRPC();
  const browse = useQuery(trpc.library.browse.queryOptions());
  const added = useQuery(trpc.library.albums.queryOptions({ sort: "added", limit: 12 }));
  const [allGenres, setAllGenres] = useState(false);

  if (browse.isError) {
    return (
      <Page>
        <LoadError error={browse.error} />
      </Page>
    );
  }
  if (!browse.data) {
    return (
      <Page className="flex flex-col gap-9">
        {["Genres", "Decades"].map((title) => (
          <section key={title}>
            <SectionHeading title={title} />
            <AlbumGridSkeleton count={6} row />
          </section>
        ))}
      </Page>
    );
  }
  const { total, genres, decades } = browse.data;
  if (!total) {
    return (
      <Page>
        {isAdmin ? (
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
        )}
      </Page>
    );
  }

  // Letters go to the rows that are there, in order, so they always run A, B, C.
  const letters = [...rowLetters];
  const genreLetter = genres.length ? letters.shift() : undefined;
  const decadeLetter = decades.length ? letters.shift() : undefined;
  const addedLetter = added.data?.items.length ? letters.shift() : undefined;

  return (
    <Page detail={count(total, "album")} className="flex flex-col gap-9">
      {genreLetter ? (
        <section>
          <SectionHeading title="Genres" letter={genreLetter} detail={genres.length}>
            {genres.length > 2 ? (
              <button
                type="button"
                onClick={() => setAllGenres(!allGenres)}
                className={cn("t-label text-muted-foreground hover:text-foreground text-[11px] outline-none focus-visible:underline", allKeyHidden[genres.length])}
              >
                {allGenres ? "Fewer" : `All ${genres.length}`}
              </button>
            ) : null}
          </SectionHeading>
          <BrowseTiles
            letter={genreLetter}
            row={!allGenres}
            tiles={genres.map((genre) => ({
              key: genre.key,
              name: genre.name,
              albumCount: genre.albumCount,
              filter: { genre: genre.name },
              cover: {
                // Drawn on the server, with the letter as outlines, the same way as a cover for an album without art.
                // eslint-disable-next-line @next/next/no-img-element
                drawn: <img src={`data:image/svg+xml,${encodeURIComponent(genre.cover)}`} alt="" className="block aspect-square w-full rounded-t-[3px]" />,
                art: genre.colour,
              },
            }))}
          />
        </section>
      ) : null}
      {decadeLetter ? (
        <section>
          <SectionHeading title="Decades" letter={decadeLetter} />
          <BrowseTiles
            letter={decadeLetter}
            tiles={decades.map(({ decade, albumCount }) => ({
              key: String(decade),
              name: decadeName(decade),
              albumCount,
              filter: { decade },
              cover: {
                drawn: (
                  <span className="glass-inset grid aspect-square place-items-center rounded-t-[3px]">
                    <span className="t-num text-glass-ink text-[28px] sm:text-[34px]">{decadeName(decade)}</span>
                  </span>
                ),
              },
            }))}
          />
        </section>
      ) : null}
      {addedLetter && added.data ? (
        <section>
          <SectionHeading title="Recently added" letter={addedLetter}>
            <Link href="/albums" className="t-label text-muted-foreground hover:text-foreground text-[11px] outline-none focus-visible:underline">
              See all
            </Link>
          </SectionHeading>
          <AlbumGrid albums={added.data.items} letter={addedLetter} row />
        </section>
      ) : added.isPending ? (
        <section>
          <SectionHeading title="Recently added" />
          <AlbumGridSkeleton count={6} row />
        </section>
      ) : null}
    </Page>
  );
}

/**
 * A lettered row of genre or decade tiles. A tile opens Albums with its
 * filter set; its key, or typing its code and Enter, plays every track in it.
 * The one playing is lit. `row` keeps to one row of tiles.
 */
function BrowseTiles({ tiles, letter, row = false }: { tiles: BrowseTile[]; letter: RowLetter; row?: boolean }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const sounding = usePlayer((state) => (state.playing ? state.from : null));

  const play = async (tile: BrowseTile) => {
    try {
      const load = async () => (await queryClient.fetchQuery(trpc.library.filtered.queryOptions(tile.filter))).tracks;
      if ((await playWhenLoaded(load, browseFrom(tile.filter))) === "empty") toast(`${tile.name} has no tracks.`);
    } catch {
      toast.error(`Couldn't play ${tile.name}.`);
    }
  };

  const list = useRef<HTMLUListElement>(null);
  // Only a tile that is showing can be picked: one row leaves the rest out.
  const showing = (index: number) => {
    const tile = list.current?.children[index];
    return !tile || getComputedStyle(tile).display !== "none";
  };
  useNumbered(tiles.length, (index) => showing(index) && void play(tiles[index]!), true, letter);

  return (
    <ul ref={list} className={cn(tileGrid, row && oneRow)}>
      {tiles.map((tile, index) => {
        const from = browseFrom(tile.filter);
        return (
          <Tile
            key={tile.key}
            index={index}
            href={albumsHref(tile.filter)}
            cover={tile.cover}
            name={tile.name}
            band={count(tile.albumCount, "album")}
            code={tileCode(letter, index)}
            lit={sounding === from}
            overlay={<TilePlayKey from={from} name={tile.name} onPlay={() => void play(tile)} />}
          />
        );
      })}
    </ul>
  );
}

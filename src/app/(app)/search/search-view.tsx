"use client";

import Link from "next/link";
import { Search, SearchX } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { AlbumGrid } from "~/components/library/album-grid";
import { Cover } from "~/components/library/cover";
import { TrackTable, TrackTableSkeleton } from "~/components/library/track-table";
import { Page } from "~/components/shell/page";
import { Empty, LoadError, SectionHeading } from "~/components/shell/states";
import { finder } from "~/lib/find";
import { parseSearchKind, searchAllCap, searchHref, type SearchKind } from "~/lib/search";
import { cn } from "~/lib/utils";
import { useTRPC, type RouterOutputs } from "~/trpc/react";

type Found = RouterOutputs["library"]["search"];

/**
 * Results for the rail's search box: artists, albums, playlists and tracks
 * matching ?q=, each with how many there are in all and, when there are more
 * than shown, a way to all of them (?all=tracks). Playlists are few and
 * already listed for the menus, so they are matched here by name, every word
 * having to appear, and all of them show.
 */
export function SearchView() {
  const trpc = useTRPC();
  const params = useSearchParams();
  const query = params.get("q")?.trim() ?? "";
  const all = parseSearchKind(params.get("all"));
  const allPlaylists = useQuery(trpc.playlists.list.queryOptions(undefined, { enabled: query.length > 0 && !all }));
  const matches = finder(query);
  const playlists = all ? [] : (allPlaylists.data ?? []).filter((playlist) => matches(playlist.name));
  const results = useQuery(
    // The last results stay up while the next letter's are fetched.
    trpc.library.search.queryOptions({ query, all }, { enabled: query.length > 0, placeholderData: keepPreviousData }),
  );

  if (!query) {
    return (
      <Page>
        <Empty icon={Search}>Search for an artist, album, playlist or track.</Empty>
      </Page>
    );
  }
  if (results.isError) {
    return (
      <Page>
        <LoadError error={results.error} />
      </Page>
    );
  }
  const found = results.data;
  const nothing = found ? !found.artists.length && !found.albums.length && !found.tracks.length && !playlists.length : false;
  // The last search's results stay up while the next loads, unless there were none: "nothing for daft" would be said before anyone had looked. Playlists are looked through too.
  if (!found || (nothing && (results.isPlaceholderData || allPlaylists.isLoading))) {
    return (
      <Page>
        <TrackTableSkeleton covers />
      </Page>
    );
  }
  if (nothing) {
    return (
      <Page>
        <Empty icon={SearchX}>Nothing in the crate for “{query}”. Try fewer words.</Empty>
      </Page>
    );
  }

  const stale = results.isPlaceholderData && "opacity-60";
  if (all) {
    return (
      <Page className={cn("transition-opacity", stale)}>
        <AllOfKind kind={all} query={query} found={found} />
      </Page>
    );
  }

  const { artists, albums, tracks, totals } = found;
  /** A section's heading: its count, and the way to all of it when not all of it shows. */
  const heading = (title: string, shown: number, total: number, kind?: SearchKind) => (
    <SectionHeading title={title} detail={total.toLocaleString()}>
      {kind && total > shown ? <ShowAll href={searchHref(query, kind)} total={total} /> : null}
    </SectionHeading>
  );

  return (
    <Page className={cn("flex flex-col gap-8 transition-opacity", stale)}>
      {artists.length ? (
        <section>
          {heading("Artists", artists.length, totals.artists, "artists")}
          <ArtistList artists={artists} />
        </section>
      ) : null}
      {albums.length ? (
        <section>
          {heading("Albums", albums.length, totals.albums, "albums")}
          {/* The tracks below are the numbered list here, when there are any. */}
          <AlbumGrid albums={albums} numbered={!tracks.length} />
        </section>
      ) : null}
      {playlists.length ? (
        <section>
          {heading("Playlists", playlists.length, playlists.length)}
          <ul className="flex flex-wrap gap-x-6 gap-y-2">
            {playlists.map((playlist) => (
              <li key={playlist.id}>
                <Link href={`/playlists/${playlist.id}`} className="flex items-center gap-2 text-sm font-medium hover:underline">
                  <Cover type="playlist" id={playlist.id} version={playlist.coverKey} size={80} className="size-8" />
                  {playlist.name}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {tracks.length ? (
        <section>
          {heading("Tracks", tracks.length, totals.tracks, "tracks")}
          <TrackTable tracks={tracks} showAlbum showCover findable={false} />
        </section>
      ) : null}
    </Page>
  );
}

const kindTitles: Record<SearchKind, string> = { artists: "Artists", albums: "Albums", tracks: "Tracks" };

/** Every artist, album or track a search found, up to `searchAllCap`, with the way back to all the results. */
function AllOfKind({ kind, query, found }: { kind: SearchKind; query: string; found: Found }) {
  const total = found.totals[kind];
  const shown = found[kind].length;
  return (
    <section>
      <SectionHeading title={kindTitles[kind]} detail={shown < total ? `First ${shown.toLocaleString()} of ${total.toLocaleString()}` : total.toLocaleString()}>
        <Link href={searchHref(query)} className="t-label text-muted-foreground hover:text-foreground text-[11.5px] hover:underline">
          All results
        </Link>
      </SectionHeading>
      {kind === "artists" ? (
        <ArtistList artists={found.artists} />
      ) : kind === "albums" ? (
        <AlbumGrid albums={found.albums} />
      ) : (
        <TrackTable tracks={found.tracks} showAlbum showCover findable={total <= searchAllCap} />
      )}
    </section>
  );
}

function ShowAll({ href, total }: { href: string; total: number }) {
  return (
    <Link href={href} className="t-label text-muted-foreground hover:text-foreground text-[11.5px] hover:underline">
      Show all {total.toLocaleString()}
    </Link>
  );
}

function ArtistList({ artists }: { artists: Found["artists"] }) {
  return (
    <ul className="flex flex-wrap gap-x-6 gap-y-2">
      {artists.map((artist) => (
        <li key={artist.id}>
          <Link href={`/artists/${artist.id}`} className="flex items-center gap-2 text-sm font-medium hover:underline">
            <Cover type="artist" id={artist.id} size={80} className="size-8" />
            {artist.name}
          </Link>
        </li>
      ))}
    </ul>
  );
}

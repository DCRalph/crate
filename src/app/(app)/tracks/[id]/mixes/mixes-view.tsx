"use client";

import { useQuery } from "@tanstack/react-query";
import { Blend } from "lucide-react";

import { PlayKey } from "~/components/library/play-key";
import { TrackTable, TrackTableSkeleton } from "~/components/library/track-table";
import { PageCrumb } from "~/components/shell/crumb";
import { Page } from "~/components/shell/page";
import { Empty, LoadError } from "~/components/shell/states";
import { count } from "~/lib/format";
import { formatBpm, keyName } from "~/lib/musical-key";
import { useTRPC } from "~/trpc/react";

/**
 * The tracks that mix with one: a key beside its key on the Camelot wheel and
 * a tempo within 6% of its tempo, half and double time included, those that
 * swing alike first. The track itself heads the list, so the list plays from
 * it into what mixes with it.
 */
export function MixesView({ id }: { id: number }) {
  const trpc = useTRPC();
  const mixes = useQuery(trpc.library.mixes.queryOptions({ id }));
  const seed = mixes.data?.track;
  const tracks = mixes.data ? [mixes.data.track, ...mixes.data.tracks] : [];
  const from = `mixes:${id}`;

  return (
    <Page
      detail={seed ? [seed.bpm ? `${formatBpm(seed.bpm)} BPM` : null, seed.key ? `${seed.key} ${keyName(seed.key)}` : null].filter(Boolean).join(", ") : null}
      actions={tracks.length > 1 ? <PlayKey from={from} tracks={tracks} start={0} size="sm" /> : null}
    >
      {seed ? <PageCrumb label={`Mixes with ${seed.title}`} /> : null}
      {mixes.isPending ? (
        <TrackTableSkeleton covers />
      ) : mixes.isError ? (
        <LoadError error={mixes.error} />
      ) : (
        <>
          <TrackTable tracks={tracks} showAlbum showCover showTempo from={from} />
          {tracks.length === 1 ? (
            <Empty icon={Blend}>Nothing else in the library mixes with this yet.</Empty>
          ) : (
            <p className="text-muted-foreground mt-3 text-sm">{count(tracks.length - 1, "track")} that mix. Those that swing alike first, then the closest tempo.</p>
          )}
        </>
      )}
    </Page>
  );
}

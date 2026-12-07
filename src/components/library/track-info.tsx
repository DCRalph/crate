"use client";

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { LoadError } from "~/components/shell/states";
import { count, formatDate, formatDuration, timeAgo } from "~/lib/format";
import { formatBpm, keyName } from "~/lib/musical-key";
import { useTRPC } from "~/trpc/react";
import { Fact, Facts, FactsSkeleton, formatSize, InfoDialog } from "./info-dialog";
import { VersionRows, versionsWord } from "./versions";

const number = new Intl.NumberFormat("en");

/** Where a track was found online, as the service names itself. */
const sourceNames = { apple: "Apple Music", deezer: "Deezer" } as const;

/** A release date as a catalogue gives it: "2023-06-09" as a date, a bare year as it is. */
const released = (date: string) => (/^\d{4}-\d{2}-\d{2}$/.test(date) ? formatDate(new Date(`${date}T00:00:00`)) : date);

/** ReplayGain as tagged: "-6.20 dB, peak 0.988". */
const gain = (db: number | null, peak: number | null) =>
  db === null ? null : `${db > 0 ? "+" : ""}${db.toFixed(2)} dB${peak === null ? "" : `, peak ${peak.toFixed(3)}`}`;

/**
 * Get info for a track: everything the library knows about it, and this
 * person's own plays and like, and the other versions of its song with the
 * folders they sit in. The title and artist come from the row that opened
 * it, so they are there at once; the rest is fetched when it opens.
 */
export function TrackInfoDialog({
  track,
  open,
  onOpenChange,
}: {
  track: { id: number; title: string; artistName: string };
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <InfoDialog open={open} onOpenChange={onOpenChange} title={track.title} description={track.artistName}>
      <TrackFacts id={track.id} onLeave={() => onOpenChange(false)} />
    </InfoDialog>
  );
}

function TrackFacts({ id, onLeave }: { id: number; onLeave: () => void }) {
  const trpc = useTRPC();
  // Plays and likes change while the page is open, so each opening asks again.
  const info = useQuery(trpc.info.track.queryOptions({ id }, { staleTime: 0 }));
  const queryClient = useQueryClient();
  const reject = useMutation(
    trpc.info.rejectMatch.mutationOptions({ onSuccess: () => queryClient.invalidateQueries(trpc.info.track.queryFilter({ id })) }),
  );
  const versions = useQuery(trpc.versions.ofTrack.queryOptions({ trackId: id })).data ?? [];
  // Each folder once, in the order the versions came: whose folders hold this song.
  const folders = [...new Set(versions.map((version) => version.folder || "Top folder"))];

  if (info.isError) return <LoadError error={info.error} />;
  const data = info.data;
  if (!data) return <FactsSkeleton rows={12} />;
  const online = data.online;

  return (
    <>
      <Facts>
        <Fact label="Album">
          {/* Closed on the way out, for when the album is the page already open. */}
          <Link href={`/albums/${data.albumId}`} onClick={onLeave} className="underline underline-offset-2 hover:no-underline">
            {data.albumName}
          </Link>
        </Fact>
        <Fact label="Track">{data.trackNumber}</Fact>
        <Fact label="Disc">{data.discNumber}</Fact>
        <Fact label="Year">{data.year}</Fact>
        <Fact label="Genre">{data.genre ?? online?.genre}</Fact>
        <Fact label="Length">{formatDuration(data.duration)}</Fact>
        <Fact label="BPM">{data.bpm ? formatBpm(data.bpm) : null}</Fact>
        <Fact label="Key">{data.key ? `${data.key}, ${keyName(data.key)}` : null}</Fact>
        {online ? (
          <>
            <Fact label="Release">{online.release}</Fact>
            <Fact label="Label">{online.label}</Fact>
            <Fact label="Released">{online.releaseDate ? released(online.releaseDate) : null}</Fact>
            <Fact label="Found on">
              {online.url ? (
                <a href={online.url} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:no-underline">
                  {sourceNames[online.source]}
                </a>
              ) : (
                sourceNames[online.source]
              )}
              {data.canReject ? (
                <button
                  type="button"
                  disabled={reject.isPending}
                  onClick={() => reject.mutate({ id })}
                  className="text-muted-foreground hover:text-foreground ml-3 underline underline-offset-2 disabled:opacity-50"
                >
                  Not this track
                </button>
              ) : null}
            </Fact>
          </>
        ) : null}
        <Fact label="Format">
          <span className="uppercase">{data.suffix}</span>
        </Fact>
        <Fact label="Bit rate">{data.bitRate ? `${number.format(data.bitRate)} kbps` : null}</Fact>
        {/* What the audio really holds, once analysis has heard it. Amber when it is less than the file makes out. */}
        <Fact label="Quality">
          {data.quality ? (
            <>
              <span className={data.quality.suspect ? "text-brand" : undefined}>
                {data.quality.suspect ? "Not as it says: " : null}
                {data.quality.real}
              </span>
              <span className="text-muted-foreground block text-xs">{data.quality.why}</span>
            </>
          ) : null}
        </Fact>
        <Fact label="Size">{formatSize(data.size)}</Fact>
        <Fact label="Library">{data.libraryName}</Fact>
        <Fact label="Path">
          <span className="break-all">{data.relPath}</span>
        </Fact>
        {data.path ? (
          <Fact label="On server">
            <span className="break-all">{data.path}</span>
          </Fact>
        ) : null}
        <Fact label="Added">{formatDate(data.addedAt)}</Fact>
        <Fact label="Track gain">{gain(data.trackGain, data.trackPeak)}</Fact>
        <Fact label="Album gain">{gain(data.albumGain, data.albumPeak)}</Fact>
        <Fact label="Played">{data.playCount ? `${count(data.playCount, "play")}, last ${timeAgo(data.lastPlayedAt)}` : "Never"}</Fact>
        <Fact label="Liked">{data.likedAt ? `Yes, since ${formatDate(data.likedAt)}` : "No"}</Fact>
        {folders.length > 1 ? <Fact label="In folders">{folders.join(", ")}</Fact> : null}
      </Facts>
      {versions.length ? (
        <section aria-label="Versions">
          <h3 className="t-label text-muted-foreground mb-1 text-[11px]">{versionsWord(versions.length, false)}</h3>
          <VersionRows tracks={versions} current={id} from={`versions:${id}`} />
        </section>
      ) : null}
    </>
  );
}

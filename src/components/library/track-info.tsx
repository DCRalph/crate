"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { LoadError } from "~/components/shell/states";
import { Button } from "~/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { count, formatDate, formatDuration, timeAgo } from "~/lib/format";
import { formatBpm, keyName } from "~/lib/musical-key";
import { swingPercent, type Swing } from "~/lib/swing";
import { cn } from "~/lib/utils";
import { useTRPC, type RouterOutputs } from "~/trpc/react";
import { Cover } from "./cover";
import { FactsSkeleton, formatSize, InfoDialog } from "./info-dialog";
import { VersionRows, versionsWord } from "./versions";

type TrackInfo = RouterOutputs["info"]["track"];
type Quality = NonNullable<TrackInfo["quality"]>;

const number = new Intl.NumberFormat("en");

/** Where a track was found online, as the service names itself. */
const sourceNames = { apple: "Apple Music", deezer: "Deezer" } as const;

/** A release date as a catalogue gives it: "2023-06-09" as a date, a bare year as it is. */
const released = (date: string) => (/^\d{4}-\d{2}-\d{2}$/.test(date) ? formatDate(new Date(`${date}T00:00:00`)) : date);

/** "Straight", or how far it swings as a drum machine says it: "62%". Null when it plays nothing between its half beats. */
function swingLabel(swing: Swing) {
  const percent = swingPercent(swing);
  return percent && (percent < 53 ? "Straight" : `${Math.round(percent)}%`);
}

/** ReplayGain: "-6.20 dB, peak 0.988". */
const gain = (db: number | null, peak: number | null) =>
  db === null ? null : `${db > 0 ? "+" : ""}${db.toFixed(2)} dB${peak === null ? "" : `, peak ${peak.toFixed(3)}`}`;

const khz = (hz: number) => `${Number((hz / 1000).toFixed(1))} kHz`;

/**
 * Get info for a track, as a spec sheet: its cover and name on a coral strip
 * with its key on a plate, then keys for Sound (what the audio really holds,
 * against what the file says), Release, File and Listening (this person's
 * plays and like, and the other versions of its song). The title and artist
 * come from the row that opened it, so they are there at once; the rest is
 * fetched each time it opens.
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
  const trpc = useTRPC();
  // Plays and likes change while the page is open, so each opening asks again.
  const info = useQuery({ ...trpc.info.track.queryOptions({ id: track.id }, { staleTime: 0 }), enabled: open });
  const data = info.data;
  return (
    <InfoDialog
      open={open}
      onOpenChange={onOpenChange}
      title={track.title}
      description={data ? `${track.artistName} · ${data.albumName}` : track.artistName}
      art={<Cover type="track" id={track.id} size={128} className="size-16 shadow-[0_2px_6px_rgb(0_0_0/0.3)]" />}
      plate={
        data?.key ? (
          <span title={`Key ${data.key}, ${keyName(data.key)}`} className="t-num bg-glass text-glass-ink rounded-[4px] px-2.5 pt-1 pb-1.5 text-[34px] font-extrabold">
            {data.key}
          </span>
        ) : null
      }
    >
      {info.isError ? <LoadError error={info.error} /> : data ? <Sheet data={data} onLeave={() => onOpenChange(false)} /> : <FactsSkeleton rows={8} />}
    </InfoDialog>
  );
}

const pages = ["sound", "release", "file", "listening"] as const;
type Page = (typeof pages)[number];

/** The keys and what each opens. Sound is first, and carries a coral mark when the audio isn't what the file says. */
function Sheet({ data, onLeave }: { data: TrackInfo; onLeave: () => void }) {
  const [page, setPage] = useState<Page>("sound");
  const warn = data.quality?.suspect ?? false;
  return (
    <Tabs value={page} onValueChange={(value) => setPage(pages.find((known) => known === value) ?? "sound")} className="gap-3">
      <TabsList className="items-center gap-1.5 border-b-0">
        {pages.map((key) => (
          <TabsTrigger
            key={key}
            value={key}
            className="key text-ink data-[state=active]:bg-glass data-[state=active]:text-glass-ink flex-none rounded-[4px] px-3 pt-2 pb-[9px] text-[11px] data-[state=active]:pb-[9px]"
          >
            {key}
            {key === "sound" && warn ? <span aria-label="Not as it says" className="bg-brand size-2 rounded-full" /> : null}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value="sound">
        <SoundPage data={data} />
      </TabsContent>
      <TabsContent value="release">
        <ReleasePage data={data} onLeave={onLeave} />
      </TabsContent>
      <TabsContent value="file">
        <Cells>
          <Cell label="Format">
            <span className="uppercase">{data.suffix}</span>
          </Cell>
          <Cell label="Bit rate">{data.bitRate ? `${number.format(data.bitRate)} kbps` : null}</Cell>
          <Cell label="Size">{formatSize(data.size)}</Cell>
          <Cell label="Library">{data.libraryName}</Cell>
          <Cell label="Added">{formatDate(data.addedAt)}</Cell>
          <Cell label="Length">{formatDuration(data.duration)}</Cell>
          <Cell label="Track gain" wide>
            {gain(data.trackGain, data.trackPeak)}
          </Cell>
          <Cell label="Album gain" wide>
            {gain(data.albumGain, data.albumPeak)}
          </Cell>
          <Cell label="Path" wide>
            <span className="break-all">{data.relPath}</span>
          </Cell>
          <Cell label="On server" wide>
            {data.path ? <span className="break-all">{data.path}</span> : null}
          </Cell>
        </Cells>
      </TabsContent>
      <TabsContent value="listening">
        <ListeningPage data={data} />
      </TabsContent>
    </Tabs>
  );
}

/**
 * How high the sound reaches and how many bits carry it, the verdict on both,
 * and the numbers a DJ reads first. An admin can have it analysed (again) here.
 */
function SoundPage({ data }: { data: TrackInfo }) {
  const quality = data.quality;
  return (
    <>
      {quality ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <ReachMeter quality={quality} />
            <DepthMeter quality={quality} bitRate={data.bitRate} />
          </div>
          <Verdict quality={quality} />
        </>
      ) : (
        <div className="flex items-center gap-3 rounded-[5px] border px-3.5 py-3">
          <p className="text-muted-foreground flex-1 text-[13.5px]">
            {data.isAdmin ? "Not analysed yet." : "Not analysed yet. The next scan, or Analyse tracks, listens to what it really holds."}
          </p>
          {data.isAdmin ? <AnalyseButton id={data.id} label="Analyse" /> : null}
        </div>
      )}
      <Cells className="mt-3.5">
        <Cell label="BPM">{data.bpm ? formatBpm(data.bpm) : null}</Cell>
        <Cell label="Key">{data.key ? `${data.key}, ${keyName(data.key)}` : null}</Cell>
        <Cell label="Swing">{data.swing ? swingLabel(data.swing) : null}</Cell>
        <Cell label="Length">{formatDuration(data.duration)}</Cell>
        <Cell label="Format">
          <span className="uppercase">{data.suffix}</span>
        </Cell>
        <Cell label="Bit rate">{data.bitRate ? `${number.format(data.bitRate)} kbps` : null}</Cell>
        <Cell label="Gain">{data.trackGain === null ? null : `${data.trackGain > 0 ? "+" : ""}${data.trackGain.toFixed(2)} dB`}</Cell>
      </Cells>
      {quality && data.isAdmin ? (
        <div className="mt-3 flex justify-end">
          <AnalyseButton id={data.id} label="Analyse again" />
        </div>
      ) : null}
    </>
  );
}

/**
 * Reads the track's file again now for its waveform, real quality and tempo
 * (`info.analyse`, admins only), then refreshes what shows them. Says what
 * stopped it beside the key.
 */
function AnalyseButton({ id, label }: { id: number; label: string }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const analyse = useMutation(
    trpc.info.analyse.mutationOptions({
      // The sheet, and the lists and waveforms that show the tempo it measured.
      onSuccess: () => Promise.all([queryClient.invalidateQueries(trpc.info.track.queryFilter({ id })), queryClient.invalidateQueries(trpc.library.pathFilter())]),
    }),
  );
  return (
    <span className="flex items-center gap-3">
      {analyse.isError ? <span className="text-destructive text-[12.5px]">{analyse.error.message}</span> : null}
      <Button variant="secondary" size="sm" pending={analyse.isPending} onClick={() => analyse.mutate({ id })}>
        {analyse.isPending ? "Analysing" : label}
      </Button>
    </span>
  );
}

/** How far up the sound goes, of what the file's rate can hold. Coral when it was cut short. */
function ReachMeter({ quality }: { quality: Quality }) {
  const top = quality.sampleRate / 2;
  const reach = quality.cutoff ?? top;
  return (
    <Meter
      label="Reaches"
      value={khz(reach)}
      note={quality.cutoff === null ? `the top of a ${khz(quality.sampleRate)} file` : `of ${khz(top)} a ${khz(quality.sampleRate)} file can hold`}
      share={reach / top}
      cut={quality.suspect && quality.cutoff !== null}
    />
  );
}

/** For a lossless file, the bits that carry sound; for a lossy one, its bitrate against what it sounds like. */
function DepthMeter({ quality, bitRate }: { quality: Quality; bitRate: number | null }) {
  if (quality.bits !== null) {
    const of = quality.fileBits ?? 24;
    return (
      <Meter
        label="Bits used"
        value={String(quality.bits)}
        note={quality.fileBits ? `of ${quality.fileBits} in the file` : "in each sample"}
        share={quality.bits / of}
        cut={quality.stamp === "Upscaled" && quality.bits < of}
      />
    );
  }
  return (
    <Meter
      label="Bit rate"
      value={bitRate ? `${bitRate} kbps` : "Unknown"}
      note={quality.suspect ? quality.real : "and sounds it"}
      share={Math.min(bitRate ?? 0, 320) / 320}
      cut={quality.suspect}
    />
  );
}

function Meter({ label, value, note, share, cut }: { label: string; value: string; note: string; share: number; cut: boolean }) {
  return (
    <div className="bg-field rounded-[5px] border px-3 py-2.5">
      <span className="t-label text-muted-foreground block text-[10px]">{label}</span>
      <span className="t-num mt-1.5 mb-0.5 block text-[30px]">{value}</span>
      <span className="text-muted-foreground block text-xs">{note}</span>
      <div className="bg-secondary mt-2 h-2 overflow-hidden rounded-full shadow-[inset_0_0_0_1px_var(--border)]">
        <div className={cn("h-full rounded-full", cut ? "bg-brand" : "bg-ink")} style={{ width: `${Math.min(1, share) * 100}%` }} />
      </div>
    </div>
  );
}

/** The verdict, stamped: on glass when the file isn't what it says, on the page when it is. */
function Verdict({ quality }: { quality: Quality }) {
  return (
    <div className={cn("mt-3 grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 rounded-[5px] px-3.5 py-3", quality.suspect ? "bg-glass text-glass-ink" : "border")}>
      <span
        className={cn(
          "t-num mt-0.5 -rotate-3 rounded-[3px] border-2 px-2 py-1 text-[13px] font-extrabold tracking-[0.08em] uppercase",
          quality.suspect ? "text-brand" : quality.stamp === "Genuine" ? "text-ok" : "text-muted-foreground",
        )}
      >
        {quality.stamp}
      </span>
      <p className="text-[13.5px] leading-snug">
        <span className="font-title mb-0.5 block text-lg">{quality.real}</span>
        {quality.why}
      </p>
    </div>
  );
}

/** Where it comes from: its album as tagged, and what an online catalogue says of it. */
function ReleasePage({ data, onLeave }: { data: TrackInfo; onLeave: () => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const reject = useMutation(
    trpc.info.rejectMatch.mutationOptions({ onSuccess: () => queryClient.invalidateQueries(trpc.info.track.queryFilter({ id: data.id })) }),
  );
  const online = data.online;
  return (
    <Cells>
      <Cell label="Album" wide>
        {/* Closed on the way out, for when the album is the page already open. */}
        <Link href={`/albums/${data.albumId}`} onClick={onLeave} className="underline underline-offset-2 hover:no-underline">
          {data.albumName}
        </Link>
      </Cell>
      <Cell label="Track">{data.trackNumber}</Cell>
      <Cell label="Disc">{data.discNumber}</Cell>
      <Cell label="Year">{data.year}</Cell>
      <Cell label="Genre">{data.genre ?? online?.genre}</Cell>
      {online ? (
        <>
          <Cell label="Release" wide>
            {online.release}
          </Cell>
          <Cell label="Label">{online.label}</Cell>
          <Cell label="Released">{online.releaseDate ? released(online.releaseDate) : null}</Cell>
          <Cell label="Found on" wide>
            {online.url ? (
              <a href={online.url} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:no-underline">
                {sourceNames[online.source]}
              </a>
            ) : (
              sourceNames[online.source]
            )}
            {data.isAdmin ? (
              <button
                type="button"
                disabled={reject.isPending}
                onClick={() => reject.mutate({ id: data.id })}
                className="text-muted-foreground hover:text-foreground ml-3 underline underline-offset-2 disabled:opacity-50"
              >
                Not this track
              </button>
            ) : null}
          </Cell>
        </>
      ) : (
        <Cell label="Online" wide>
          <span className="text-muted-foreground">Not found online</span>
        </Cell>
      )}
    </Cells>
  );
}

/** This person's plays and like, and the other versions of its song with the folders they sit in. */
function ListeningPage({ data }: { data: TrackInfo }) {
  const trpc = useTRPC();
  const versions = useQuery(trpc.versions.ofTrack.queryOptions({ trackId: data.id })).data ?? [];
  // Each folder once, in the order the versions came: whose folders hold this song.
  const folders = [...new Set(versions.map((version) => version.folder || "Top folder"))];
  return (
    <>
      <Cells>
        <Cell label="Played" wide>
          {data.playCount ? `${count(data.playCount, "play")}, last ${timeAgo(data.lastPlayedAt)}` : "Never"}
        </Cell>
        <Cell label="Liked">{data.likedAt ? `Since ${formatDate(data.likedAt)}` : "No"}</Cell>
        {folders.length > 1 ? (
          <Cell label="In folders" wide>
            {folders.join(", ")}
          </Cell>
        ) : null}
      </Cells>
      {versions.length ? (
        <section aria-label="Versions" className="mt-3.5">
          <h3 className="t-label text-muted-foreground mb-1 text-[11px]">{versionsWord(versions.length, false)}</h3>
          <VersionRows tracks={versions} current={data.id} from={`versions:${data.id}`} />
        </section>
      ) : null}
    </>
  );
}

/** Facts three to a row, ruled, each a name over its value. */
function Cells({ className, children }: { className?: string; children: ReactNode }) {
  return <dl className={cn("grid grid-cols-2 border-t sm:grid-cols-3", className)}>{children}</dl>;
}

/** One fact. `wide` takes the whole row, for paths and names. Draws nothing when there is no value. */
function Cell({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  if (children === null || children === undefined || children === "") return null;
  return (
    <div className={cn("min-w-0 border-b py-2 pr-3", wide && "col-span-full")}>
      <dt className="t-label text-muted-foreground text-[10px]">{label}</dt>
      <dd className="mt-1 text-[13.5px] break-words tabular-nums">{children}</dd>
    </div>
  );
}

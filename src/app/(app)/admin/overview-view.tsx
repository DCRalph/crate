"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";

import { analysisNote, ffmpegMissing, lastScanStatus, runningLabel, ScanBar, useScanAnnouncements, useScanControls, type RunningScan } from "~/components/admin/scan";
import { LocalTime } from "~/components/local-time";
import { Page } from "~/components/shell/page";
import { CardSkeleton } from "~/components/shell/skeletons";
import { LoadError } from "~/components/shell/states";
import { StatusDot, type Tone } from "~/components/shell/status";
import { Button } from "~/components/ui/button";
import { activityActions } from "~/lib/activity-actions";
import { useTRPC, type RouterOutputs } from "~/trpc/react";

type Listing = RouterOutputs["admin"]["libraries"]["list"];
type Library = Listing["libraries"][number];
type Now = RouterOutputs["admin"]["overview"]["now"];

const number = new Intl.NumberFormat("en");
const sheet = "print rounded-lg px-4 pb-2 shadow-[0_1px_2px_rgb(0_0_0/0.14)]";

/** How an action reads. One the app no longer knows is shown under its own name. */
const knownActions: Record<string, { label: string }> = activityActions;

/**
 * Admin's front page: is the server well, is anything running, does
 * anything need doing. On the left a status sheet, a lamp and a word per
 * row with the key that fixes it beside it; on the right, today.
 */
export function OverviewView() {
  const trpc = useTRPC();
  // The viewer's midnight, so "today" is their day and not the server's.
  const [dayStart] = useState(() => new Date(new Date().setHours(0, 0, 0, 0)));
  const libraries = useQuery(
    trpc.admin.libraries.list.queryOptions(undefined, {
      // While a scan runs, its row is the progress display.
      refetchInterval: (query) => (query.state.data?.scan ? 1000 : false),
    }),
  );
  const now = useQuery(trpc.admin.overview.now.queryOptions({ dayStart }, { refetchInterval: 30_000 }));
  const { analyse, stop } = useScanControls();
  useScanAnnouncements(libraries.data?.libraries);

  const error = libraries.error ?? now.error;
  return (
    <Page>
      {error ? (
        <LoadError error={error} />
      ) : (
        <div className="grid items-start gap-3.5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          {libraries.data ? (
            <section className={sheet} aria-label="Server">
              <SheetHead>Server</SheetHead>
              <ul>
                {libraries.data.scan ? <RunningRow running={libraries.data.scan} stopping={stop.isPending} onStop={() => stop.mutate()} /> : null}
                <FfmpegRow ffmpeg={libraries.data.ffmpeg} />
                {libraries.data.libraries.map((library) => (
                  <LibraryRow
                    key={library.id}
                    library={library}
                    canAnalyse={!libraries.data.scan && !!libraries.data.ffmpeg && !analyse.isPending}
                    onAnalyse={() => analyse.mutate({ id: library.id })}
                  />
                ))}
              </ul>
              {libraries.data.libraries.length ? null : (
                <p className="text-muted-foreground py-3 text-sm">
                  No libraries yet.{" "}
                  <Link href="/admin/libraries/new" className="text-foreground underline-offset-4 hover:underline">
                    Add one
                  </Link>
                </p>
              )}
            </section>
          ) : (
            <CardSkeleton lines={4} />
          )}
          {now.data ? <Today now={now.data} /> : <CardSkeleton lines={5} />}
        </div>
      )}
    </Page>
  );
}

function SheetHead({ children }: { children: ReactNode }) {
  return <h2 className="t-label text-muted-foreground flex items-center pt-3 pb-1.5 text-[11px]">{children}</h2>;
}

/** One status row: its lamp, a word for how it stands, what it is with the detail under it, and the key that acts on it. */
function Row({ lamp, word, title, detail, children }: { lamp: ReactNode; word: string; title: ReactNode; detail?: ReactNode; children?: ReactNode }) {
  return (
    <li className="flex min-h-[50px] items-center gap-3 border-b py-2 last:border-b-0">
      {lamp}
      <span className="t-label text-muted-foreground w-16 shrink-0 text-[11px]">{word}</span>
      {/* On a phone the key goes under the detail, so the detail keeps its width. */}
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2 sm:flex-row sm:items-center sm:gap-3">
        <div className="w-full min-w-0 flex-1 leading-tight">
          <p className="truncate text-[13px] font-semibold">{title}</p>
          {detail ? <div className="text-muted-foreground mt-0.5 text-xs">{detail}</div> : null}
        </div>
        {children}
      </div>
    </li>
  );
}

/** The scan or analysis under way: live, so its lamp is lit. */
function RunningRow({ running, stopping, onStop }: { running: RunningScan; stopping: boolean; onStop: () => void }) {
  return (
    <Row
      lamp={<StatusDot tone="ok" />}
      word={running.stopping ? "Stopping" : "Running"}
      title={running.libraryName || "Scan"}
      detail={
        <div className="max-w-72">
          <span className="tabular-nums">{`${runningLabel(running)}, ${number.format(running.done)} of ${number.format(running.total)}`}</span>
          <ScanBar running={running} />
        </div>
      }
    >
      <Button variant="outline" size="sm" disabled={running.stopping || stopping} onClick={onStop}>
        Stop
      </Button>
    </Row>
  );
}

function FfmpegRow({ ffmpeg }: { ffmpeg: Listing["ffmpeg"] }) {
  if (!ffmpeg) return <Row lamp={<StatusDot tone="bad" />} word="Missing" title="ffmpeg" detail={ffmpegMissing} />;
  // "ffmpeg version 7.1 Copyright ..." reads as "ffmpeg 7.1".
  const version = /^ffmpeg version (\S+)/.exec(ffmpeg.version)?.[1];
  return <Row lamp={<StatusDot tone="ok" />} word="Ready" title={version ? `ffmpeg ${version}` : ffmpeg.version} detail={<span className="font-mono">{ffmpeg.command}</span>} />;
}

/** A library's last scan, how its analysis went, and what is still to analyse, with the key that does it. */
function LibraryRow({ library, canAnalyse, onAnalyse }: { library: Library; canAnalyse: boolean; onAnalyse: () => void }) {
  const last = lastScanStatus(library);
  const note = analysisNote(library.lastScan?.analysis);
  const behind = library.unanalysedCount;
  const failed = last.tone === "bad" || note?.tone === "bad";
  const tone: Tone = failed ? "bad" : behind ? "warn" : last.tone;
  const word = failed ? "Failed" : behind ? "Behind" : !library.lastScanAt ? "New" : library.lastScan?.stopped ? "Stopped" : last.tone === "warn" ? "Unread" : "Fine";
  return (
    <Row
      lamp={<StatusDot tone={tone} />}
      word={word}
      title={
        <Link href={`/admin/libraries/${library.id}`} className="outline-none hover:underline focus-visible:underline">
          {library.name}
        </Link>
      }
      detail={
        <>
          <p>
            {last.label}
            {last.reason ? <> · {last.reason}</> : null}
          </p>
          {note ? <p>{`${note.label} · ${note.reason}`}</p> : null}
          {behind ? <p className="tabular-nums">{`${number.format(behind)} ${behind === 1 ? "track" : "tracks"} not analysed yet`}</p> : null}
        </>
      }
    >
      {behind ? (
        <Button variant="outline" size="sm" disabled={!canAnalyse} onClick={onAnalyse}>
          Analyse
        </Button>
      ) : null}
    </Row>
  );
}

/** Today in numbers, who is listening now, and the last few changes, which open Activity. */
function Today({ now }: { now: Now }) {
  return (
    <section className={sheet} aria-label="Today">
      <SheetHead>Today</SheetHead>
      <Stat value={now.plays} label={now.plays === 1 ? "play" : "plays"} />
      <Stat value={now.listeners} label={now.listeners === 1 ? "person listened" : "people listened"} />
      <Stat value={now.listening.length} label="listening now" lit={now.listening.length > 0} />
      {now.listening.length ? (
        <ul className="mb-1">
          {now.listening.map((stream) => (
            <li key={stream.username} className="flex gap-1.5 border-b py-1.5 text-[12.5px] last:border-b-0">
              <b className="shrink-0 font-semibold">{stream.username}</b>
              <span className="min-w-0 flex-1 truncate">{`${stream.title}, ${stream.artist}`}</span>
              {stream.client ? <span className="text-muted-foreground shrink-0">{stream.client}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      <SheetHead>
        Recent
        <Link href="/admin/activity" className="hover:text-foreground ml-auto outline-none focus-visible:underline">
          Activity
        </Link>
      </SheetHead>
      {now.changes.length ? (
        <ul>
          {now.changes.map((change) => (
            <li key={change.id} className="flex gap-1.5 border-b py-1.5 text-[12.5px] last:border-b-0">
              <span className="min-w-0 flex-1 truncate">
                <b className="font-semibold">{change.actorName ?? "Someone"}</b> {(knownActions[change.action]?.label ?? change.action).toLowerCase()}
                {change.target ? `, ${change.target}` : null}
              </span>
              <LocalTime date={change.at} format="relative" className="text-muted-foreground shrink-0" />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground py-1.5 text-[12.5px]">Nothing changed yet.</p>
      )}
    </section>
  );
}

function Stat({ value, label, lit }: { value: number; label: string; lit?: boolean }) {
  return (
    <div className="flex items-baseline gap-2.5 py-1">
      <span className="t-num min-w-11 text-[26px]">{number.format(value)}</span>
      <span className="text-muted-foreground flex-1 text-[12.5px]">{label}</span>
      {lit ? <StatusDot tone="ok" className="self-center" /> : null}
    </div>
  );
}

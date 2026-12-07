"use client";

import { useEffect, useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { LocalTime } from "~/components/local-time";
import { Status, type Tone } from "~/components/shell/status";
import { scanSummary } from "~/lib/format";
import { useTRPC, type RouterOutputs } from "~/trpc/react";

type Library = RouterOutputs["admin"]["libraries"]["list"]["libraries"][number];
type Scan = RouterOutputs["admin"]["libraries"]["list"]["scan"];
export type RunningScan = NonNullable<Scan>;
type Analysis = NonNullable<NonNullable<Library["lastScan"]>["analysis"]>;

const number = new Intl.NumberFormat("en");

const phaseLabels = { listing: "Finding files", reading: "Scanning", cleaning: "Tidying up", waveforms: "Analysing tracks", lookup: "Looking up tracks" } as const;

/** What a running scan is doing, in a word or two: "Scanning", "Analysing tracks", "Stopping". */
export const runningLabel = (running: RunningScan) => (running.stopping ? "Stopping" : phaseLabels[running.phase]);

/** How far a running scan is, for real: files read over files found. */
export function ScanBar({ running }: { running: RunningScan }) {
  return (
    <div className="bg-secondary mt-1.5 h-0.5 overflow-hidden rounded-full">
      <div
        className="bg-brand h-full origin-left transition-transform duration-700 ease-out"
        style={{ transform: `scaleX(${running.total ? running.done / running.total : 0})` }}
      />
    </div>
  );
}

/** Where a library's last scan left it, as a mark, a word and the reason: failed, stopped, done with what it did, or never run. */
export function lastScanStatus(library: Pick<Library, "lastScan" | "lastScanAt">): { tone: Tone; label: React.ReactNode; reason?: React.ReactNode } {
  const scan = library.lastScan;
  if (!scan || !library.lastScanAt) return { tone: "neutral", label: "Not scanned" };
  if (scan.error) return { tone: "bad", label: "Failed", reason: scan.error };
  return {
    tone: scan.stopped ? "neutral" : scan.failed ? "warn" : "ok",
    label: scan.stopped ? "Stopped" : <LocalTime date={library.lastScanAt} format="relative" />,
    reason: <span className="tabular-nums">{scanSummary(scan)}</span>,
  };
}

/** How the analysis after a scan went, when there is something to say: it couldn't run, it stopped, or some tracks failed. */
export function analysisNote(analysis: Analysis | undefined) {
  if (!analysis) return null;
  if (analysis.error) return { tone: "bad", label: "Analysis failed", reason: analysis.error } as const;
  if (analysis.stopped) return { tone: "neutral", label: "Analysis stopped", reason: `${number.format(analysis.done)} of ${number.format(analysis.total)} done` } as const;
  if (analysis.failed) return { tone: "warn", label: "Analysed", reason: `${number.format(analysis.failed)} of ${number.format(analysis.total)} couldn't be read` } as const;
  return null;
}

/**
 * Where a library's scanning stands: running with real progress, failed,
 * stopped, done with what it did, or never run. Under it, the analysis that
 * followed, when it didn't go cleanly.
 */
export function ScanStatus({ library, running }: { library: Pick<Library, "id" | "lastScan" | "lastScanAt">; running: Scan }) {
  if (running?.libraryId === library.id) {
    return (
      <div className="w-56 max-w-full">
        <Status
          tone="warn"
          label={runningLabel(running)}
          reason={<span className="tabular-nums">{`${number.format(running.done)} of ${number.format(running.total)}`}</span>}
        />
        <ScanBar running={running} />
      </div>
    );
  }
  const last = lastScanStatus(library);
  const note = analysisNote(library.lastScan?.analysis);
  return (
    <div className="flex flex-col gap-1">
      <Status {...last} className={last.tone === "bad" ? "whitespace-normal" : undefined} />
      {note ? <Status {...note} className="whitespace-normal" /> : null}
    </div>
  );
}

/** What having no ffmpeg turns off, and the fix. */
export const ffmpegMissing =
  "Tracks can't be analysed or converted, so AIFF won't play in Chrome and the iOS app can't download conversions. Install ffmpeg on the server, or set FFMPEG_PATH.";

/** Says, where scans are started, that the server has no ffmpeg, and what that turns off. Nothing when it has one. */
export function FfmpegNotice({ ffmpeg }: { ffmpeg: { version: string } | null | undefined }) {
  if (ffmpeg !== null) return null;
  return <Status tone="bad" label="No ffmpeg" reason={ffmpegMissing} className="whitespace-normal" />;
}

/**
 * The scan, analyse and stop keys' mutations, for every page that has them.
 * Each looks at the libraries again afterwards, and again shortly, since a
 * quick one can finish before the page ever sees it running.
 */
export function useScanControls() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries(trpc.admin.libraries.pathFilter());
  const onError = (error: { message: string }) => toast.error(error.message);
  const scan = useMutation(
    trpc.admin.libraries.scan.mutationOptions({
      onSuccess: () => {
        void refresh();
        setTimeout(refresh, 1500);
        setTimeout(refresh, 4000);
      },
      onError,
    }),
  );
  const analyse = useMutation(
    trpc.admin.libraries.analyse.mutationOptions({
      onSuccess: () => {
        void refresh();
        setTimeout(refresh, 1500);
      },
      onError,
    }),
  );
  const stop = useMutation(trpc.admin.libraries.stop.mutationOptions({ onSuccess: () => void refresh(), onError }));
  return { scan, analyse, stop };
}

/**
 * Says so when a scan or an analysis finishes, with what it did. Noticed by
 * `lastScanAt` moving, and by the analysis kept with it changing, since a
 * quick one can start and finish between two looks at the server.
 */
export function useScanAnnouncements(libraries: Pick<Library, "id" | "name" | "lastScan" | "lastScanAt">[] | undefined) {
  const lastSeen = useRef<Map<number, { scannedAt: number; analysis: string }> | null>(null);
  useEffect(() => {
    if (!libraries) return;
    const before = lastSeen.current;
    const seen = (library: (typeof libraries)[number]) => ({
      scannedAt: library.lastScanAt?.getTime() ?? 0,
      analysis: JSON.stringify(library.lastScan?.analysis ?? null),
    });
    lastSeen.current = new Map(libraries.map((library) => [library.id, seen(library)]));
    // The first load only records where things stand.
    if (!before) return;
    for (const library of libraries) {
      const scan = library.lastScan;
      if (!scan) continue;
      // A library added since the last look counts as never scanned, so its first scan is announced too.
      const previous = before.get(library.id) ?? { scannedAt: 0, analysis: "null" };
      const now = seen(library);
      if (previous.scannedAt !== now.scannedAt) {
        if (scan.error) toast.error(`${library.name}: ${scan.error}`);
        else toast(`${library.name} ${scan.stopped ? "stopped" : "scanned"}. ${scanSummary(scan)}.`);
      } else if (previous.analysis !== now.analysis && scan.analysis) {
        const note = analysisNote(scan.analysis);
        if (note?.tone === "bad") toast.error(`${library.name}: ${note.reason}`);
        else toast(`${library.name}: ${note ? `${note.label.toLowerCase()}, ${note.reason}` : `${number.format(scan.analysis.done)} tracks analysed`}.`);
      }
    }
  }, [libraries]);
}

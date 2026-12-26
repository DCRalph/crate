"use client";

import Link from "next/link";
import { memo, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Maximize2, Minimize2, X } from "lucide-react";
import { create } from "zustand";

import { Cover } from "~/components/library/cover";
import { LitCover } from "~/components/library/light";
import { LikeButton } from "~/components/library/like-button";
import { markScrolled, ScrollEdge } from "~/components/shell/scroll-edge";
import { formatDuration } from "~/lib/format";
import { cuesOf } from "~/lib/automix/cues";
import { comingUp, type MoveAhead } from "~/lib/automix/moment";
import { director, hearing, loadCover, noStructure, perform, settings, timeline, visualisers, withMix } from "~/lib/visualisers";
import type { Scene } from "~/lib/visualisers/engine";
import { cn } from "~/lib/utils";
import type { WebTrack } from "~/server/api/routers/library";
import { useTRPC } from "~/trpc/react";
import { useDesk } from "./mix-desk";
import { MixView } from "./mix-view";
import { canMix } from "./mixer";
import { MovesAhead } from "./moves-ahead";
import { nowPlayingLayer } from "./now-playing-layer";
import { sentLabel, usePlayback } from "./playback";
import { PlayerScrubber } from "./scrubber";
import { usePlayer } from "./store";
import { Transport } from "./transport";

const modes = ["detailed", "minimal", "visual", "mix"] as const;
type Mode = (typeof modes)[number];
const modeKey = "crate-now-playing";
const visualiserKey = "crate-visualiser";

/**
 * Whether Now playing is open, which way it is shown and, in Visual, which
 * visualiser. The way and the visualiser are kept in the browser, so it opens as it was left.
 */
export const useNowPlayingView = create<{
  open: boolean;
  mode: Mode;
  visualiser: string;
  toggle: () => void;
  close: () => void;
  setMode: (mode: Mode) => void;
  setVisualiser: (id: string) => void;
}>()((set, get) => ({
  open: false,
  mode: "detailed",
  visualiser: visualisers[0]!.id,
  toggle: () => set({ open: !get().open, mode: modes.find((mode) => mode === read(modeKey)) ?? "detailed", visualiser: read(visualiserKey) ?? get().visualiser }),
  close: () => set({ open: false }),
  setMode: (mode) => {
    keep(modeKey, mode);
    set({ mode });
  },
  setVisualiser: (visualiser) => {
    keep(visualiserKey, visualiser);
    set({ visualiser });
  },
}));

function read(key: string) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function keep(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private windows can refuse storage; it then opens as it first did next time.
  }
}

const subscribeNothing = () => () => {};

/**
 * What the queue was played from, in words: "Low Tide Radio", "Late", "Most
 * played". Worked out from the source's own id, so tracks added to the queue
 * from elsewhere don't change it.
 */
export function useFromLabel(from: string | null) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const queue = usePlayer((state) => state.queue);
  const [kind, id] = from?.split(":") ?? [];
  // A track carries its full credit ("A, B feat. C"), so the artist's own name is asked for by id: usually already
  // in hand from the page that played it, and fetched once after a reload.
  const artist = useQuery(trpc.library.artist.queryOptions({ id: Number(id) }, { enabled: kind === "artist" && Number(id) > 0, staleTime: Infinity }));
  if (!from) return "The queue";
  if (kind === "album") return queue.find((item) => String(item.albumId) === id)?.albumName ?? "An album";
  if (kind === "artist") return artist.data?.name ?? "An artist";
  if (kind === "most-played") return "Most played";
  if (kind === "liked") return "Liked";
  if (kind === "playlist") return queryClient.getQueryData(trpc.playlists.tree.queryKey())?.playlists.find((row) => String(row.id) === id)?.name ?? "A playlist";
  return "The queue";
}

/** The ways that fill the screen on F. The others need the console beside them. */
const fillsScreen = (mode: Mode) => mode === "minimal" || mode === "visual";

/**
 * Now playing, over the glass: the track that is playing, large. Four ways to
 * see it, switched at the top and remembered:
 *  - Detailed: the cover lit amber in its own column; the name lettered big,
 *    the waveform in a tall window of glass to seek on, the keys, and
 *    everything known about the file and your plays; up next down the right.
 *  - Minimal: the art, blurred and dimmed, is the whole ground. The cover,
 *    the name, a thin waveform and three keys, which fade after a few still
 *    seconds and come back with the pointer.
 *  - Visual: a visualiser (src/lib/visualisers) fills it, drawn from the
 *    track's structure and the sound itself, with the name and keys along
 *    the bottom that step back as Minimal's do.
 *  - Mix: both decks beat by beat and the mixer between them, as Automix
 *    works it (`mix-view.tsx`). Only where there is a mixer: not on an iPhone
 *    or iPad, nor while the music plays on another device.
 * F or the key by Close takes Minimal and Visual to full screen: the browser's
 * own, or where it has none to give (an iPhone's) over the whole of the page.
 * Escape, V or the close key put it away. Rendered by the console, which has
 * the clock and the seek, into the layer the shell sets out over the glass.
 */
export function NowPlayingView({
  track,
  time,
  duration,
  playing,
  onSeek,
  onPrevious,
  position,
  listen,
}: {
  track: WebTrack | undefined;
  time: number;
  duration: number;
  playing: boolean;
  onSeek: (seconds: number) => void;
  onPrevious: () => void;
} & Hearing) {
  const open = useNowPlayingView((state) => state.open);
  const chosen = useNowPlayingView((state) => state.mode);
  const linked = usePlayer((state) => state.link !== null);
  const { close, setMode } = useNowPlayingView.getState();
  const panel = useRef<HTMLDivElement>(null);
  // The layer only exists in the browser.
  const layer = useSyncExternalStore(
    subscribeNothing,
    () => document.getElementById(nowPlayingLayer),
    () => null,
  );

  const [isFull, setFull] = useState(false);
  const awake = useAwake(open && fillsScreen(chosen), isFull, chosen === "visual" ? track?.id : undefined);
  useAwakeScreen(isFull && playing);

  // Nothing left to show: it puts itself away.
  useEffect(() => {
    if (open && !track) close();
  }, [open, track, close]);

  // While open it has the keyboard: the page under it can't be reached, and the focus goes back where it came from.
  useEffect(() => {
    if (!open || !layer) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const page = layer.parentElement?.querySelector("[data-glass-page]");
    page?.setAttribute("inert", "");
    panel.current?.focus({ preventScroll: true });
    return () => {
      page?.removeAttribute("inert");
      const back = opener?.isConnected && !page?.contains(opener) ? opener : document.querySelector<HTMLElement>("#player-bar [aria-keyshortcuts='V']");
      back?.focus({ preventScroll: true });
    };
  }, [open, layer]);

  /** Into full screen, or out of it. Covering the page is a popover, which goes over everything where it stands: a scene moved elsewhere would start again. */
  const fillScreen = (fill: boolean) => {
    const box = panel.current;
    if (!box) return;
    const cover = () => {
      box.popover = "manual";
      box.showPopover();
      setFull(true);
    };
    if (fill) {
      if (document.fullscreenEnabled) box.requestFullscreen().catch(cover);
      else cover();
      return;
    }
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    box.popover = null;
    setFull(false);
  };
  // The browser has its own ways out of full screen, and closing Now playing is one.
  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement !== null);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  if (!open && isFull) setFull(false);

  const choose = (next: Mode) => {
    // Full screen belongs to Minimal and Visual; the others have no way out of it.
    if (!fillsScreen(next) && isFull) fillScreen(false);
    setMode(next);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      // Its own keys work anywhere in it; a field, a menu or another dialog keeps them.
      // Already taken by something on top (the queue sheet closing on Escape), or by a field, a menu or another dialog.
      if (event.defaultPrevented) return;
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select, [contenteditable], [role=menu], [role=listbox], [role=dialog]:not([data-queue])")) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "Escape") {
        if (isFull) fillScreen(false);
        else close();
      }
      // Held down, F would go in and straight back out.
      if ((event.key === "f" || event.key === "F") && !event.repeat && fillsScreen(useNowPlayingView.getState().mode)) {
        event.preventDefault();
        fillScreen(!isFull);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!open || !track || !layer) return null;
  const mixes = !linked && canMix();
  const mode = chosen === "mix" && !mixes ? "detailed" : chosen;
  const bar = (
    <div className="flex flex-wrap items-center gap-1.5 px-4 pt-3 sm:gap-3 sm:px-6 lg:px-8">
      <h2 className={cn("t-label text-[12px] max-sm:sr-only", fillsScreen(mode) && "sr-only")}>Now playing</h2>
      <div role="group" aria-label="Show" className="glass-inset flex rounded-md p-0.5">
        {modes.filter((option) => option !== "mix" || mixes).map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={mode === option}
            onClick={() => choose(option)}
            className={cn(
              "t-label focus-visible:ring-ring/60 rounded-[4px] px-2 py-1.5 text-[11px] sm:px-2.5 outline-none transition-colors focus-visible:ring-[3px]",
              mode === option ? "print" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {option}
          </button>
        ))}
      </div>
      {mode === "visual" ? <VisualiserPicker /> : null}
      <span className="flex-1" />
      {fillsScreen(mode) ? (
        <button
          type="button"
          aria-label={isFull ? "Leave full screen" : "Full screen"}
          aria-keyshortcuts="F"
          onClick={() => fillScreen(!isFull)}
          className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/60 grid size-8 place-items-center rounded-md outline-none focus-visible:ring-[3px]"
        >
          {isFull ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
        </button>
      ) : null}
      <button
        type="button"
        aria-label="Close Now playing"
        aria-keyshortcuts="Escape V"
        onClick={close}
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/60 grid size-8 place-items-center rounded-md outline-none focus-visible:ring-[3px]"
      >
        <X className="size-4" />
      </button>
    </div>
  );

  /** On what steps back while it is left alone. What has stepped back can't be pressed by mistake: the first touch or click only brings it back. */
  const controls = cn("transition-opacity duration-500", awake ? "opacity-100" : "pointer-events-none opacity-0 has-focus-visible:pointer-events-auto has-focus-visible:opacity-100");

  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-modal="false"
      tabIndex={-1}
      aria-label={`Now playing: ${track.title}, ${track.artistName}`}
      // Marks the one dialog the deck's keys still work in, as the queue is.
      data-queue
      className={cn(
        "glass animate-arrive absolute inset-0 z-10 flex flex-col overflow-hidden bg-(--glass) outline-none",
        // Undoes what a browser gives a popover.
        "open:fixed open:m-0 open:size-full open:border-0 open:p-0",
        !awake && "cursor-none",
      )}
    >
      {mode === "detailed" ? (
        <Detailed track={track} time={time} duration={duration} playing={playing} onSeek={onSeek} onPrevious={onPrevious} bar={bar} />
      ) : mode === "minimal" ? (
        <Minimal track={track} time={time} duration={duration} playing={playing} onSeek={onSeek} onPrevious={onPrevious} bar={bar} controls={controls} />
      ) : mode === "mix" ? (
        <MixView track={track} time={time} playing={playing} bar={bar} />
      ) : (
        <Visual track={track} time={time} duration={duration} playing={playing} onSeek={onSeek} onPrevious={onPrevious} bar={bar} controls={controls} isFull={isFull} position={position} listen={listen} />
      )}
    </div>,
    layer,
  );
}

/** From the player engine: exactly where the track is, and an analyser on its sound (null where it can't be heard). */
type Hearing = { position: () => number; listen: () => Promise<AnalyserNode | null> };

type ViewProps = {
  track: WebTrack;
  time: number;
  duration: number;
  playing: boolean;
  onSeek: (seconds: number) => void;
  onPrevious: () => void;
  bar: React.ReactNode;
};

/** What steps back, in Minimal and Visual, takes these classes. */
type StepsBack = { controls: string };

/** Following a link out of Now playing puts it away, so the page it leads to isn't left behind it. */
const leave = (event: React.MouseEvent) => {
  if (!event.metaKey && !event.ctrlKey && !event.shiftKey && event.button === 0) useNowPlayingView.getState().close();
};

/**
 * What a way of showing it has under the bar, in one scroller with the bar
 * stuck to its top, so the cover's light reaches up behind it. Clipped, so
 * the light doesn't make it any longer.
 */
function UnderBar({ bar, children }: { bar: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="group/page flex min-h-0 flex-1">
      <div className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto" onScroll={markScrolled}>
        <div className="flex min-h-full flex-col overflow-clip">
          <div className="sticky top-0 z-10">
            <ScrollEdge />
            <div className="relative">{bar}</div>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

function Detailed({ track, time, duration, playing, onSeek, onPrevious, bar }: ViewProps) {
  const trpc = useTRPC();
  const from = usePlayer((state) => state.from);
  const fromLabel = useFromLabel(from);
  const { sent } = usePlayback();
  const extras = useQuery(trpc.library.trackRows.queryOptions({ trackIds: [track.id] }, { staleTime: 60_000 }));
  const plays = extras.data?.[track.id]?.plays ?? 0;
  const facts: [string, React.ReactNode][] = [
    ["Album", <Link key="album" href={`/albums/${track.albumId}`} onClick={leave} className="hover:underline">{track.albumName}</Link>],
    ["Artist", <Link key="artist" href={`/artists/${track.artistId}`} onClick={leave} className="hover:underline">{track.artistName}</Link>],
    ...(track.trackNumber ? [["Track", `${track.discNumber && track.discNumber > 1 ? `Disc ${track.discNumber}, ` : ""}${track.trackNumber}`] as [string, React.ReactNode]] : []),
    ["File", `${track.suffix.toUpperCase()}${track.bitRate ? ` · ${track.bitRate} kbps` : ""}`],
    ...(sent ? [["Sent as", sentLabel(track, sent)] as [string, React.ReactNode]] : []),
    // A queue saved before ReplayGain was kept can lack it altogether.
    ...(typeof track.trackGain === "number" ? [["ReplayGain", `${track.trackGain > 0 ? "+" : ""}${track.trackGain.toFixed(1)} dB`] as [string, React.ReactNode]] : []),
    ["Your plays", plays ? String(plays) : "None yet"],
    ["Playing from", fromLabel],
  ];

  return (
    <UnderBar bar={bar}>
      {/* Below a wide screen the columns stack, except where the screen has little height: there the cover stands beside the rest. */}
      <div className="grid gap-x-8 gap-y-5 px-4 pt-4 pb-6 sm:px-6 max-lg:short:grid-cols-[9rem_minmax(0,1fr)] max-lg:short:gap-x-6 lg:grid-cols-[minmax(14rem,20rem)_minmax(0,1fr)] lg:px-8 xl:grid-cols-[minmax(14rem,20rem)_minmax(0,1fr)_minmax(16rem,20rem)]">
        <div className="min-w-0 self-start max-lg:max-w-72">
          <LitCover key={track.id} at="player" lit={playing} type="track" id={track.id} size={800} />
        </div>
        <div className="min-w-0">
          <p className="t-label text-muted-foreground text-[11px] tracking-[0.12em]">
            {track.trackNumber ? `Track ${track.trackNumber} · ` : ""}
            {track.albumName}
          </p>
          <h1 key={track.id} className="font-title animate-arrive mt-1.5 text-[40px] leading-[0.92] text-balance break-words short:text-[32px] lg:text-[56px]">
            {track.title}
          </h1>
          <div className="mt-2 flex items-center gap-2">
            <Link href={`/artists/${track.artistId}`} onClick={leave} className="text-muted-foreground hover:text-foreground min-w-0 truncate text-[17px] hover:underline">
              {track.artistName}
            </Link>
            <LikeButton key={track.id} track={track} />
          </div>
          <div className="glass-inset mt-5 rounded-lg px-3 py-3">
            <PlayerScrubber trackId={track.id} time={time} duration={duration} onSeek={onSeek} tone="lamp" size="lg" />
          </div>
          <Transport playing={playing} disabled={false} large onPrevious={onPrevious} className="mt-5 justify-start" />
          <dl className="mt-6 grid grid-cols-[7rem_minmax(0,1fr)] text-[13.5px]">
            {facts.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="t-label text-muted-foreground border-t py-2.5 text-[10.5px] leading-[1.3]">{label}</dt>
                <dd className="min-w-0 border-t py-2 break-words">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
        <UpNext className="max-lg:short:col-span-2 lg:col-span-2 xl:col-span-1" />
      </div>
    </UnderBar>
  );
}

/**
 * What comes after the track that is playing, on print. A row plays when it
 * is chosen. On its own and memoised, so the clock ticking doesn't draw it again.
 */
const UpNext = memo(function UpNext({ className }: { className?: string }) {
  const queue = usePlayer((state) => state.queue);
  const index = usePlayer((state) => state.index);
  const { jump } = usePlayer.getState();
  const next = queue.slice(index + 1, index + 9);
  const rest = queue.length - index - 1;
  const length = queue.slice(index + 1).reduce((sum, item) => sum + item.duration, 0);
  return (
    <section className={cn("print min-w-0 self-start rounded-lg px-4 pb-2", className)}>
      <h2 className="flex items-baseline gap-3 border-b-2 border-(--ink) pt-3 pb-2">
        <span className="t-label text-[12px]">Up next</span>
        {rest ? <span className="text-muted-foreground ml-auto text-xs tabular-nums">{rest} · {formatDuration(length)}</span> : null}
      </h2>
      {next.length ? (
        <ol>
          {next.map((item, i) => (
            <li key={`${item.id}-${index + 1 + i}`} className="border-b last:border-b-0">
              <button
                type="button"
                onClick={() => jump(index + 1 + i)}
                className="hover:bg-accent focus-visible:bg-accent grid w-full grid-cols-[1.25rem_2.25rem_minmax(0,1fr)_auto] items-center gap-2.5 py-1.5 text-left outline-none"
              >
                <span className="t-num text-muted-foreground text-[14px]">{i + 1}</span>
                <Cover type="track" id={item.id} size={72} className="size-9" />
                <span className="min-w-0">
                  <span className="block truncate text-[13.5px] font-medium">{item.title}</span>
                  <span className="text-muted-foreground block truncate text-xs">{item.artistName}</span>
                </span>
                <span className="text-muted-foreground text-xs tabular-nums">{formatDuration(item.duration)}</span>
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-muted-foreground py-3 text-sm">Nothing after this one.</p>
      )}
    </section>
  );
});

/** How long it has to be left alone before the keys step back. */
const idleMs = 3000;

/**
 * Whether Minimal's and Visual's keys are showing. With a mouse they show
 * while it moves or the keyboard is used, and step back once it is still. A
 * touch screen has no pointer to move, so there they always show, but for in
 * full screen, where a touch brings them back. A new `key` (the track) does too.
 */
function useAwake(isOn: boolean, isFull: boolean, key?: number) {
  const [awake, setAwake] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (!isOn || (!isFull && !window.matchMedia("(hover: hover) and (pointer: fine)").matches)) return;
    const wake = () => {
      setAwake(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setAwake(false), idleMs);
    };
    wake();
    window.addEventListener("pointermove", wake);
    window.addEventListener("pointerdown", wake);
    window.addEventListener("keydown", wake);
    return () => {
      setAwake(true);
      clearTimeout(timer.current);
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("pointerdown", wake);
      window.removeEventListener("keydown", wake);
    };
  }, [isOn, isFull, key]);
  return awake;
}

/** Keeps the screen from going to sleep. The browser lets go of it while the page is out of sight, so it is asked again on the way back. */
function useAwakeScreen(isOn: boolean) {
  useEffect(() => {
    if (!isOn || !("wakeLock" in navigator)) return;
    let held: Promise<WakeLockSentinel | null> | undefined;
    const hold = () => {
      // Refused when the battery is low: the screen then sleeps as it always does.
      if (document.visibilityState === "visible") held = navigator.wakeLock.request("screen").catch(() => null);
    };
    hold();
    document.addEventListener("visibilitychange", hold);
    return () => {
      document.removeEventListener("visibilitychange", hold);
      void held?.then((lock) => lock?.release());
    };
  }, [isOn]);
}

function Minimal({ track, time, duration, playing, onSeek, onPrevious, bar, controls }: ViewProps & StepsBack) {
  return (
    <>
      {/* The art itself, blurred and dimmed, is the ground. Drawn once per track; nothing on it moves. */}
      <div aria-hidden className="absolute inset-0 -z-10 overflow-hidden">
        <Cover key={track.id} type="track" id={track.id} size={400} className="absolute -inset-[15%] size-[130%] scale-110 rounded-none opacity-55 blur-[60px]" />
        <div className="absolute inset-0 bg-[radial-gradient(70%_70%_at_50%_45%,transparent,rgb(7_26_29/0.85))]" />
        <div className="absolute inset-0 [background-image:var(--grain)] [background-size:160px] opacity-30 mix-blend-soft-light" />
      </div>
      <UnderBar bar={<div className={controls}>{bar}</div>}>
        {/* Stacked, or side by side where the screen has little height (a phone on its side). */}
        {/* Centred while it fits, and never pushed up over the bar when it doesn't: it scrolls instead. */}
        <div className="flex flex-1 flex-col items-center justify-center gap-1 px-6 pt-2 pb-8 short:flex-row short:gap-8 short:pb-5">
          <LitCover
            key={`cover-${track.id}`}
            at="player"
            lit={playing}
            type="track"
            id={track.id}
            size={800}
            // As big as the height leaves room for, once the name, the waveform and the keys are under it.
            className="w-[min(22rem,calc(100dvh-32rem),80%)] min-w-40 shrink-0 short:w-[min(14rem,calc(100dvh-13rem))]"
          />
          <div className="flex w-full min-w-0 flex-col items-center short:w-[min(24rem,55%)] short:items-start">
            <h1 key={`title-${track.id}`} className="font-title animate-arrive mt-6 max-w-[40rem] text-center text-[34px] leading-none text-balance short:mt-0 short:text-left short:text-[30px] lg:text-[44px]">
              {track.title}
            </h1>
            <p className="text-muted-foreground mt-1.5 text-[16px]">{track.artistName}</p>
            <div className="mt-5 w-[min(28rem,90%)] short:mt-3 short:w-full">
              <PlayerScrubber trackId={track.id} time={time} duration={duration} onSeek={onSeek} tone="lamp" />
            </div>
            <div className={cn("mt-3 short:mt-1", controls)}>
              <Transport playing={playing} disabled={false} large onPrevious={onPrevious} className="[&>[data-wide][aria-pressed]]:hidden" />
            </div>
          </div>
        </div>
      </UnderBar>
    </>
  );
}

/** Visual's choice of visualiser, stepped through one way or the other. Not a menu: a menu would open outside full screen. */
function VisualiserPicker() {
  const chosen = useNowPlayingView((state) => state.visualiser);
  const at = Math.max(0, visualisers.findIndex((v) => v.id === chosen));
  const current = visualisers[at]!;
  const step = (by: number) => useNowPlayingView.getState().setVisualiser(visualisers[(at + by + visualisers.length) % visualisers.length]!.id);
  const key = "text-muted-foreground hover:text-foreground focus-visible:ring-ring/60 grid size-7 place-items-center rounded-[4px] outline-none focus-visible:ring-[3px]";
  return (
    <div role="group" aria-label="Visualiser" className="glass-inset flex items-center rounded-md p-0.5">
      <button type="button" aria-label="Previous visualiser" onClick={() => step(-1)} className={key}>
        <ChevronLeft className="size-4" />
      </button>
      <span title={current.about} aria-live="polite" className="t-label w-28 truncate text-center text-[11px]">
        {current.name}
      </span>
      <button type="button" aria-label="Next visualiser" onClick={() => step(1)} className={key}>
        <ChevronRight className="size-4" />
      </button>
    </div>
  );
}

/**
 * A visualiser over the whole of Now playing, following the track's structure
 * (once the music model has listened to it; before that, the sound alone) and
 * what the engine's analyser hears. It draws each frame only while the track
 * plays; paused, it shows where it is with one frame, and nothing loops. As a
 * mix nears, it turns to the next track with it, over what the mix does next.
 */
function Visual({ track, time, playing, onSeek, onPrevious, bar, controls, isFull, position, listen }: ViewProps & StepsBack & Hearing & { isFull: boolean }) {
  const trpc = useTRPC();
  const chosen = useNowPlayingView((state) => state.visualiser);
  const visualiser = visualisers.find((v) => v.id === chosen) ?? visualisers[0]!;
  const values = useMemo(() => settings(visualiser), [visualiser]);
  const structure = useQuery(trpc.library.structure.queryOptions({ trackId: track.id }, { staleTime: Infinity }));
  // One a track, made again once its structure arrives. What is heard runs on from one to the next.
  const [ear] = useState(hearing);
  const lab = useMemo(() => director(structure.data ?? noStructure, track.duration, ear), [structure.data, track.duration, ear]);
  const mix = useDesk((state) => state.mix);
  const partner = mix && (mix.swapped ? mix.from : mix.to);
  const partnerStructure = useQuery(trpc.library.structure.queryOptions({ trackId: partner?.id ?? 0 }, { enabled: partner !== null, staleTime: Infinity })).data;
  const mixing = useMemo(
    () => (mix && partner && partnerStructure ? { ...mix, cues: cuesOf(mix.plan), other: timeline(partnerStructure, partner.duration) } : null),
    [mix, partner, partnerStructure],
  );
  const [cover, setCover] = useState<HTMLImageElement | null>(null);
  useEffect(() => loadCover(`/api/cover/track/${track.id}?size=160`, setCover), [track.id]);
  const [moves, setMoves] = useState<MoveAhead[]>([]);
  const stage = useRef<HTMLDivElement>(null);
  const analyser = useRef<AnalyserNode | null>(null);
  /** Draws again from now: set by the scene, for a change of track, a seek or a press of play. */
  const redraw = useRef(() => {});

  // Heard from the first time Visual opens. A browser that wouldn't start audio yet is asked again at the next play.
  const onListen = useEffectEvent(() => {
    if (!analyser.current) void listen().then((node) => (analyser.current = node));
  });
  useEffect(() => onListen(), [playing]);

  /** One frame of the scene. False once there is nothing more to draw: paused. */
  const paint = useEffectEvent((scene: Scene<Record<string, number>>, dt: number) => {
    const now = position();
    const frame = lab.frame(now, playing ? dt : 0, usePlayer.getState().link ? null : analyser.current, cover);
    // The desk can be a moment behind the track that is playing.
    const isMixing = mixing !== null && (mixing.swapped ? mixing.to : mixing.from).id === track.id;
    scene.draw(isMixing ? withMix(frame, mixing, mixing.other) : frame, values);
    const next = isMixing ? comingUp(mixing, mixing.cues, now) : [];
    if (next.length !== moves.length || next.some((move, i) => move.key !== moves[i]!.key || move.when !== moves[i]!.when)) setMoves(next);
    return playing;
  });

  // The scene: made again when the visualiser changes.
  useEffect(() => {
    if (!stage.current) return;
    const show = perform(stage.current, visualiser, (scene, dt) => paint(scene, dt));
    redraw.current = show.redraw;
    return () => {
      redraw.current = () => {};
      show.close();
    };
  }, [visualiser]);
  // While playing the loop keeps itself going; paused, a seek moves the one frame.
  const pausedAt = playing ? null : time;
  useEffect(() => redraw.current(), [playing, lab, pausedAt, cover]);

  return (
    <>
      <div ref={stage} aria-hidden className="absolute inset-0 -z-10 bg-black" />
      {/* On a shade, as the foot is, so they read over anything drawn. */}
      <div className={cn("bg-linear-to-b from-black/70 to-transparent pb-10", controls)}>{bar}</div>
      <span className="flex-1" />
      {/* Stays when the keys step back: it is part of what is being watched. */}
      {mix && moves.length ? (
        <div className="@container mx-4 sm:mx-6 lg:mx-8">
          <MovesAhead moves={moves} titles={{ out: mix.from.title, into: mix.to.title }} className="rounded-md bg-black/80 px-4 py-3" />
        </div>
      ) : null}
      {/* The track along the bottom. A small screen has the keys on the console under it, until full screen covers that. */}
      <div className={cn("flex items-end gap-4 max-sm:flex-wrap bg-linear-to-t from-black/70 to-transparent px-4 pt-16 pb-5 sm:px-6 lg:px-8", controls)}>
        <Cover key={track.id} type="track" id={track.id} size={160} glow={playing ? "lit" : true} className="size-16 shrink-0 max-sm:hidden" />
        <div className="min-w-0 flex-1">
          <h1 key={track.id} className="font-title animate-arrive truncate text-[28px] leading-none lg:text-[34px]">
            {track.title}
          </h1>
          <p className="text-muted-foreground mt-1 truncate text-[15px]">{track.artistName}</p>
          <div className="mt-3 max-w-xl">
            <PlayerScrubber trackId={track.id} time={time} duration={track.duration} onSeek={onSeek} tone="lamp" />
          </div>
        </div>
        <Transport playing={playing} disabled={false} large onPrevious={onPrevious} className={cn("max-sm:w-full max-sm:justify-center [&>[data-wide][aria-pressed]]:hidden", !isFull && "max-md:hidden")} />
      </div>
    </>
  );
}

/** The key on the console that opens and closes Now playing. */
export function NowPlayingKey({ disabled, className }: { disabled: boolean; className?: string }) {
  const open = useNowPlayingView((state) => state.open);
  return (
    <button
      type="button"
      aria-label={open ? "Close Now playing" : "Now playing"}
      aria-keyshortcuts="V"
      aria-pressed={open}
      disabled={disabled}
      onClick={() => useNowPlayingView.getState().toggle()}
      className={cn(
        "focus-visible:ring-ring/60 grid size-7 place-items-center rounded-md outline-none transition-colors focus-visible:ring-[3px] disabled:opacity-50",
        open ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
        className,
      )}
    >
      {open ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
    </button>
  );
}

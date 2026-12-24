"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { ListMusic } from "lucide-react";

import { Cover } from "~/components/library/cover";
import { LikeButton } from "~/components/library/like-button";
import { Button } from "~/components/ui/button";
import { LoadLine } from "~/components/ui/load-line";
import { cn } from "~/lib/utils";
import { usePlayerEngine } from "./engine";
import { useDeckLink } from "./decks";
import { DecksKey, DecksSheet } from "./decks-dock";
import { useDeckKeys } from "./keys";
import { unlink } from "./link";
import { usePlayerLoading } from "./loading";
import { NowPlaying } from "./now-playing";
import { NowPlayingKey, NowPlayingView, useNowPlayingView } from "./now-playing-view";
import { usePlayhead } from "./playhead";
import { toggleDock, useDock, useWide } from "./queue-dock";
import { PlayerScrubber } from "./scrubber";
import { useSelection } from "./selection";
import { usePlayer } from "./store";
import { ShortcutsDialog } from "./shortcuts";
import { StreamControl } from "./stream-control";
import { Transport } from "./transport";
import { Volume } from "./volume";

/**
 * The console across the bottom of the cabinet: what is playing, the transport's chrome keys, the track as a waveform lit in its
 * own window of glass to seek on, and the way into the queue (docked beside
 * the page on a wide screen, a sheet otherwise), the rack of the person's
 * other devices (in the same place) and the
 * playback settings. The sound itself is `usePlayerEngine`, whose two audio
 * elements are rendered here; the keys are `useDeckKeys`.
 *
 * Phones get a slimmer bar (title, play, next); tapping it opens the Now
 * playing sheet, which has the scrubber, the full transport and the queue.
 *
 * Linked to another device the console is a line taller, which says where
 * the music plays.
 */
export function PlayerBar() {
  const { deck, track, playing, time, duration, loading, seek, seekBy, back, position, listen } = usePlayerEngine();
  const [sheetOpen, setSheetOpen] = useState(false);
  const queueButton = useRef<HTMLButtonElement>(null);
  const [decksSheetOpen, setDecksSheetOpen] = useState(false);
  const link = usePlayer((state) => state.link);
  const docked = useDock((state) => state.side);
  const wide = useWide();
  /** Wide screens dock the queue beside the page; narrower ones open it in the sheet. */
  const queueOpen = wide ? docked === "queue" : sheetOpen;
  const decksOpen = wide ? docked === "decks" : decksSheetOpen;
  // One of the two at a time, in the sheets as in the dock.
  const flipQueue = () =>
    toggleDock("queue", () => {
      setDecksSheetOpen(false);
      setSheetOpen((open) => !open);
    });
  const flipDecks = () =>
    toggleDock("decks", () => {
      setSheetOpen(false);
      setDecksSheetOpen((open) => !open);
    });
  useDeckLink();
  useDeckKeys({ seekBy, back, toggleQueue: flipQueue, toggleDecks: flipDecks });
  const transport = { playing, disabled: !track, onPrevious: back };

  return (
    // Always the night cabinet, so the lamps read the same at any hour.
    <footer
      id="player-bar"
      data-linked={link ? "" : undefined}
      className="night console relative z-50 flex h-(--player-height) shrink-0 items-center gap-2.5 px-3 data-linked:pt-(--link-height) sm:gap-3.5 md:col-span-2"
    >
      {link ? <LinkedLine name={link.name} playing={playing} className="bg-glass absolute inset-x-0 top-0 h-(--link-height) px-3" /> : null}
      <audio {...deck(0)} />
      <audio {...deck(1)} />

      {/* Phones: a hairline of progress along the top instead of the scrubber. */}
      <PhoneProgress time={time} duration={duration} />

      <TypedSelection />

      <div className="flex min-w-0 flex-1 items-center gap-3 md:w-52 md:flex-none lg:w-68 xl:w-80">
        {track ? (
          // Keyed by track, so each new one rises into place. It sits back a little until the sound starts.
          <div key={track.id} aria-busy={loading} className={cn("animate-rise flex min-w-0 flex-1 items-center gap-2.5 transition-opacity", loading && "opacity-55")}>
            {/* The cover opens Now playing. */}
            <button
              type="button"
              aria-label={`Now playing: ${track.title}`}
              aria-keyshortcuts="V"
              onClick={() => useNowPlayingView.getState().toggle()}
              className="focus-visible:ring-ring/60 shrink-0 rounded-[3px] outline-none focus-visible:ring-[3px] max-sm:hidden"
            >
              <Cover type="track" id={track.id} size={112} glow className="size-12" />
            </button>
            {/* The track as a title strip: name on ivory, artist on the band. */}
            <div className="print min-w-0 flex-1 overflow-hidden rounded-[3px] max-md:hidden">
              <Link href={`/albums/${track.albumId}`} className="t-label block truncate px-2 text-[12.5px] leading-[26px] hover:underline">
                {track.title}
              </Link>
              <Link href={`/artists/${track.artistId}`} className="bg-brand block truncate px-2 text-xs leading-[22px] font-medium hover:underline">
                {track.artistName}
              </Link>
            </div>
            {/* Phones: the whole strip opens Now playing. */}
            <button
              type="button"
              aria-label={`Now playing: ${track.title}, ${track.artistName}`}
              className="print focus-visible:ring-ring/60 min-w-0 flex-1 overflow-hidden rounded-[3px] text-left outline-none focus-visible:ring-[3px] md:hidden"
              onClick={() => setSheetOpen(true)}
            >
              <span className="t-label block truncate px-2 text-[12.5px] leading-6">{track.title}</span>
              <span className="bg-brand block truncate px-2 text-xs leading-5 font-medium">{track.artistName}</span>
            </button>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">Nothing on the deck</p>
        )}
        {/* Keyed by track, so a like still in flight stays with the track it was made on. */}
        {track ? <LikeButton key={`like-${track.id}`} track={track} className="max-md:hidden" /> : null}
      </div>

      <Transport {...transport} className="max-md:[&>[data-wide]]:hidden" />
      {/* The waveform, lit amber in a window of glass set into the console. */}
      <div className="glass-inset flex h-12 min-w-0 flex-1 items-center rounded-md px-2.5 max-md:hidden">
        <PlayerScrubber trackId={track?.id} time={time} duration={duration} onSeek={seek} tone="lamp" />
      </div>

      <div className="flex items-center justify-end gap-1">
        <StreamControl indicator className="max-md:hidden" />
        <DecksKey open={decksOpen} onClick={flipDecks} />
        <Button
          ref={queueButton}
          variant="ghost"
          size="icon-sm"
          aria-label="Queue"
          aria-keyshortcuts="Q"
          aria-expanded={queueOpen}
          className={cn("text-muted-foreground", queueOpen && "bg-accent text-foreground")}
          onClick={flipQueue}
        >
          <ListMusic />
        </Button>
        {/* On a phone too: the title strip opens the queue sheet, and this opens Now playing over the glass. */}
        <NowPlayingKey disabled={!track} />
        {/* Narrower screens find the volume in the playback settings. */}
        <Volume className="max-lg:hidden" />
      </div>

      {/* What a screen reader hears when the track changes. */}
      <p className="sr-only" aria-live="polite">
        {track ? `${track.title}, ${track.artistName}` : ""}
      </p>

      <NowPlaying
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        track={track}
        returnFocusTo={queueButton}
        controls={
          <>
            {link ? <LinkedLine name={link.name} playing={playing} /> : null}
            <PlayerScrubber trackId={track?.id} time={time} duration={duration} onSeek={seek} />
            <Transport {...transport} large />
          </>
        }
        // The settings page would open behind the sheet, so following the link to it closes the sheet.
        settings={<StreamControl onNavigate={() => setSheetOpen(false)} />}
      />
      <DecksSheet open={decksSheetOpen} onOpenChange={setDecksSheetOpen} />
      <ShortcutsDialog />
      <NowPlayingView track={track} time={time} duration={duration} playing={playing} onSeek={seek} onPrevious={back} position={position} listen={listen} />
    </footer>
  );
}

/** While this browser is linked to another device: which one, its lamp lit while it plays, and the way out. Across the top of the console, and in a phone's Now playing sheet, which covers that. */
function LinkedLine({ name, playing, className }: { name: string; playing: boolean; className?: string }) {
  return (
    <div role="status" className={cn("flex items-center gap-2", className)}>
      <span className="lamp" data-lit={playing} aria-hidden />
      <span className="t-label min-w-0 truncate text-[10.5px]">Playing on {name}</span>
      <button
        type="button"
        aria-label={`Unlink from ${name}`}
        onClick={unlink}
        className="text-muted-foreground hover:text-foreground focus-visible:text-foreground ml-auto text-xs underline underline-offset-3 outline-none"
      >
        Unlink
      </button>
    </div>
  );
}

/** The hairline on a phone: played in amber over what has been fetched, and a line filling while a track loads. */
function PhoneProgress({ time, duration }: { time: number; duration: number }) {
  const fetched = usePlayhead((state) => state.fetched);
  const loading = usePlayerLoading();
  const upTo = (seconds: number) => ({ transform: `scaleX(${duration ? Math.min(seconds / duration, 1) : 0})` });
  return (
    <div className="absolute inset-x-0 top-0 h-0.5 md:hidden">
      <div className="bg-foreground/25 absolute inset-0 origin-left" style={upTo(fetched)} />
      <div className="bg-lamp absolute inset-0 origin-left" style={upTo(time)} />
      <LoadLine stage={loading} className="inset-0" />
    </div>
  );
}

/**
 * What is being typed to pick a row or a tile ("B 3"), in amber on dark glass
 * just above the console, rolling once for each key. It is only there while
 * something is being typed.
 */
function TypedSelection() {
  const typed = useSelection((state) => state.typed);
  if (!typed) return null;
  return (
    <div role="status" className="bg-glass animate-rise absolute bottom-full left-3 mb-2 rounded-[5px] px-2.5 pt-1 pb-0.5 text-center shadow-[inset_0_0_0_1px_var(--cab-line)]">
      <span className="t-label text-muted-foreground block text-[9.5px] tracking-[0.1em]">Select</span>
      <span key={typed} className="t-num animate-roll text-lamp block text-[26px] tracking-[0.06em] [text-shadow:0_0_10px_rgb(255_196_77/0.55)]">
        {/* A long run of digits shows its end, which is what was typed last. */}
        {typed.length > 6 ? `…${typed.slice(-5)}` : typed.replace(/^([A-Z])/, "$1 ")}
      </span>
    </div>
  );
}

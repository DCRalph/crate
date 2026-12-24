"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { AudioLines, Laptop, MonitorSpeaker, Pause, Play, SkipBack, SkipForward, Smartphone, X } from "lucide-react";
import { toast } from "sonner";

import { Cover } from "~/components/library/cover";
import { Button } from "~/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "~/components/ui/sheet";
import { Slider } from "~/components/ui/slider";
import type { RackDeck } from "~/lib/deck-link";
import { cn } from "~/lib/utils";
import { useTRPC } from "~/trpc/react";
import { useRack } from "./decks";
import { linkTo, unlink } from "./link";
import { startTrackAt, usePlayhead } from "./playhead";
import { useDock, useWide } from "./queue-dock";
import { Scrubber } from "./scrubber";
import { useCurrentTrack, usePlayer } from "./store";

/** The most often a fader being dragged tells the other device, in milliseconds. */
const faderEvery = 150;

/** The rack of decks down the right of the glass, in the queue's place. Only on a wide screen, and only while docked. */
export function DecksDock() {
  const open = useDock((state) => state.side === "decks");
  const wide = useWide();
  if (!open || !wide) return null;
  return (
    <aside aria-label="Decks" className="night enamel animate-arrive flex w-79 shrink-0 flex-col border-l border-l-black">
      <Rack />
    </aside>
  );
}

/** The rack on a screen too narrow to dock it: a sheet over the page, the console still in reach. */
export function DecksSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const wide = useWide();
  return (
    <Sheet open={open && !wide} onOpenChange={onOpenChange} modal={false}>
      <SheetContent
        showCloseButton={false}
        className="w-full gap-0 border-l-black outline-none sm:max-w-84 md:bottom-(--player-height)! md:h-auto!"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
        }}
        onInteractOutside={(event) => {
          if ((event.target as HTMLElement).closest("#player-bar")) event.preventDefault();
        }}
      >
        <SheetTitle className="sr-only">Decks</SheetTitle>
        <SheetDescription className="sr-only">What is playing on your other devices.</SheetDescription>
        <div className="night enamel flex min-h-0 flex-1 flex-col">
          <Rack onClose={() => onOpenChange(false)} />
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** The key on the console that opens the rack. Its lamp is lit while another device is playing. */
export function DecksKey({ open, onClick, ref }: { open: boolean; onClick: () => void; ref?: React.Ref<HTMLButtonElement> }) {
  const live = useRack((state) => state.decks?.some((deck) => deck.playing) ?? false);
  return (
    <Button
      ref={ref}
      variant="ghost"
      size="icon-sm"
      aria-label={live ? "Decks, another device is playing" : "Decks"}
      aria-keyshortcuts="O"
      aria-expanded={open}
      className={cn("text-muted-foreground relative", open && "bg-accent text-foreground")}
      onClick={onClick}
    >
      <MonitorSpeaker />
      {live ? <span className="lamp animate-pop absolute top-0.5 right-0.5 size-1.5" data-lit /> : null}
    </Button>
  );
}

/** Every deck but this one. `onClose` is for where it covers the page and needs a way out. */
function Rack({ onClose }: { onClose?: () => void }) {
  const decks = useRack((state) => state.decks);
  const at = useRack((state) => state.at);
  const playing = decks?.filter((deck) => deck.playing).length ?? 0;
  return (
    <>
      <div className="flex h-11 shrink-0 items-center gap-2 px-3.5">
        <h2 className="t-label flex-1 text-[11px]">Decks</h2>
        {playing ? <span className="text-muted-foreground text-xs">{playing} playing</span> : null}
        {onClose ? (
          <Button variant="ghost" size="icon-sm" aria-label="Close" className="-mr-1.5" onClick={onClose}>
            <X />
          </Button>
        ) : null}
      </div>
      <div className="no-scrollbar flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-3 pb-3">
        {decks?.map((deck) => <Deck key={deck.id} deck={deck} at={at} />)}
        {decks?.length === 0 ? (
          <p className="text-muted-foreground px-0.5 text-sm">Nothing else is on. Open Crate in another browser, the iOS app or a music app, and its deck shows up here.</p>
        ) : null}
        {decks === null && at ? <p className="text-muted-foreground px-0.5 text-sm">Can&apos;t reach the server. Trying again.</p> : null}
      </div>
    </>
  );
}

/** How far into its track a deck is now, in seconds: where it was at `at`, moved on while it plays. */
function useDeckTime({ positionMs, durationMs, playing, controls }: RackDeck, at: number) {
  const [now, setNow] = useState(at);
  const moves = playing && positionMs !== null && !controls?.loading;
  useEffect(() => {
    if (!moves) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [moves, at]);
  if (positionMs === null) return 0;
  return Math.min(positionMs + (moves ? Math.max(now - at, 0) : 0), durationMs) / 1000;
}

const icons = { browser: Laptop, phone: Smartphone, app: AudioLines };

/**
 * One device's deck, a small console of its own: what it has on, its
 * waveform to seek on, its keys and its volume, all acting on that device.
 * Play here moves its music to this browser at the same second and stops it
 * there; Play there does the reverse. Link leaves the music there and makes
 * everything done in this browser happen on that device (`link.ts`). A Subsonic app can't be told anything,
 * so its deck only shows where it is and can be picked up from, as can a
 * phone whose app has gone to sleep.
 */
function Deck({ deck, at }: { deck: RackDeck; at: number }) {
  const trpc = useTRPC();
  const { controls, track, playing, name, linkedTo } = deck;
  const linked = usePlayer((state) => state.link?.id === deck.id);
  const time = useDeckTime(deck, at);
  const here = useCurrentTrack();
  const failed = (error: { message: string }) => toast.error(error.message);
  const send = useMutation(trpc.decks.send.mutationOptions({ onError: failed }));
  const pickUp = useMutation(
    trpc.decks.pickUp.mutationOptions({
      onError: failed,
      onSuccess: ({ tracks, index, positionMs }) => {
        const first = tracks[index];
        // Its music comes here, so this browser stops being its remote.
        if (linked) unlink();
        if (first) startTrackAt(first.id, positionMs / 1000);
        usePlayer.getState().carryOn(tracks, index);
        if (deck.kind === "app" && playing) toast(`${name} plays on until you stop it there.`);
      },
    }),
  );
  const tell = (command: Parameters<typeof send.mutate>[0]["command"]) => send.mutate({ id: deck.id, command });
  const playThere = () => {
    const { queue, index } = usePlayer.getState();
    const positionMs = Math.round(usePlayhead.getState().position() * 1000);
    // As much of a very long queue as the server takes, from a little before this track.
    const from = Math.max(0, Math.min(index - 500, queue.length - 10_000));
    const trackIds = queue.slice(from, from + 10_000).map((item) => item.id);
    send.mutate({ id: deck.id, command: { type: "load", trackIds, index: index - from, positionMs, playing: true } }, { onSuccess: () => usePlayer.getState().setPlaying(false) });
  };
  // What plays there is left alone. With nothing playing there, what is on here goes along.
  const link = () => linkTo(deck, !!here && !playing && (usePlayer.getState().playing || !track));
  const Icon = /iPhone|iPad|Android/.test(name) ? Smartphone : icons[deck.kind];

  return (
    <section aria-label={name} className="console rounded-[7px] px-2.5 pt-2 pb-2.5">
      <div className="mb-2 flex h-4 items-center gap-1.5">
        <Icon aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
        <h3 className="t-label min-w-0 flex-1 truncate text-[10.5px] leading-4">{name}</h3>
        <span className="lamp" data-lit={playing} />
      </div>

      {track ? (
        <>
          <div className="flex items-center gap-2">
            <Cover type="track" id={track.id} size={96} className="size-[42px] rounded-[3px]" />
            <div className="print min-w-0 flex-1 overflow-hidden rounded-[3px]">
              <Link href={`/albums/${track.albumId}`} className="t-label block truncate px-2 text-[11.5px] leading-[22px] hover:underline">
                {track.title}
              </Link>
              <Link href={`/artists/${track.artistId}`} className="bg-brand block truncate px-2 text-xs leading-5 font-medium hover:underline">
                {track.artistName}
              </Link>
            </div>
          </div>
          <div className="glass-inset my-2 rounded-[5px] px-2 py-0.5">
            <Scrubber
              trackId={track.id}
              time={time}
              duration={deck.durationMs / 1000}
              onSeek={(seconds) => tell({ type: "seek", positionMs: Math.round(seconds * 1000) })}
              canSeek={controls !== null}
              tone={playing ? "lamp" : undefined}
              size="sm"
            />
          </div>
        </>
      ) : null}

      {controls && track ? (
        <div className="mb-2 flex items-center gap-1">
          <Button size="icon-sm" aria-label={`Previous on ${name}`} onClick={() => tell({ type: "previous" })}>
            <SkipBack className="size-3.5 fill-current" />
          </Button>
          <Button variant="brand" size="icon-sm" className="w-9" aria-label={`${playing ? "Pause" : "Play"} ${name}`} onClick={() => tell({ type: playing ? "pause" : "play" })}>
            {playing ? <Pause className="size-3.5 fill-current" /> : <Play className="size-3.5 fill-current" />}
          </Button>
          <Button size="icon-sm" aria-label={`Next on ${name}`} disabled={!controls.canSkip} onClick={() => tell({ type: "next" })}>
            <SkipForward className="size-3.5 fill-current" />
          </Button>
          <Fader name={name} volume={controls.volume} onChange={(volume) => tell({ type: "volume", volume })} />
        </div>
      ) : (
        <p className="text-muted-foreground mb-2 text-xs last:mb-0">
          {linkedTo ? `Linked to ${linkedTo.name ?? "this browser"}` : track ? (deck.kind === "phone" ? "Asleep" : deck.positionMs === null ? "Track only" : "Position only") : "Nothing on the deck"}
        </p>
      )}
      {controls || track ? (
        <div className="flex gap-1.5 [&>button]:flex-1">
          {controls ? (
            <Button size="sm" aria-pressed={linked} aria-label={linked ? `Unlink from ${name}` : `Link to ${name}`} title={linked ? undefined : `Play everything on ${name} from here`} onClick={linked ? unlink : link}>
              {linked ? "Unlink" : "Link"}
            </Button>
          ) : null}
          {controls && here && !linked ? (
            <Button size="sm" pending={send.isPending} aria-label={`Play ${here.title} on ${name}`} onClick={playThere}>
              Play there
            </Button>
          ) : null}
          {track ? (
            <Button size="sm" pending={pickUp.isPending} aria-label={`${deck.kind === "app" ? "Pick up" : "Play here"}: ${track.title} from ${name}`} onClick={() => pickUp.mutate({ id: deck.id })}>
              {deck.kind === "app" ? "Pick up" : "Play here"}
            </Button>
          ) : null}
        </div>
      ) : null}
      {controls?.blocked ? <p className="text-muted-foreground mt-2 text-xs">That browser wants a click on its own page before it will play.</p> : null}
    </section>
  );
}

/** A deck's volume. While it is moved it shows where it has been put, and tells the device a few times a second. */
function Fader({ name, volume, onChange }: { name: string; volume: number; onChange: (volume: number) => void }) {
  const [held, setHeld] = useState<number | null>(null);
  const waiting = useRef<ReturnType<typeof setTimeout>>(undefined);
  const release = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef(volume);
  useEffect(
    () => () => {
      clearTimeout(waiting.current);
      clearTimeout(release.current);
    },
    [],
  );
  const shown = held ?? volume;
  return (
    <Slider
      aria-label={`Volume on ${name}`}
      aria-valuetext={`${Math.round(shown * 100)}%`}
      className="min-w-0 flex-1"
      min={0}
      max={1}
      step={0.02}
      value={[shown]}
      onValueChange={([value = 0]) => {
        latest.current = value;
        setHeld(value);
        waiting.current ??= setTimeout(() => {
          waiting.current = undefined;
          onChange(latest.current);
        }, faderEvery);
        // The device's own word for it is shown again once it has had time to give it.
        clearTimeout(release.current);
        release.current = setTimeout(() => setHeld(null), 1000);
      }}
    />
  );
}

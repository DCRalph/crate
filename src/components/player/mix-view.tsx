"use client";

import { memo, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { Cover } from "~/components/library/cover";
import { Button } from "~/components/ui/button";
import { countdown, phraseLights } from "~/lib/automix/countdown";
import { flat, kill, movesAt, type Channel } from "~/lib/automix/moves";
import { phraseStarts } from "~/lib/automix/plan";
import { formatDuration } from "~/lib/format";
import type { WebTrack } from "~/server/api/routers/library";
import { cn } from "~/lib/utils";
import { useTRPC } from "~/trpc/react";
import { useDesk, type NoMix, type Slot } from "./mix-desk";
import { drawLanes, type Lane, type LaneColours, type LaneTrack } from "./mix-lanes";
import { upcomingTrack, usePlayer } from "./store";

/** The least time between two drawings, in milliseconds. A fast display has no need of more. */
const frameMs = 12;
/** How long a knob stays lit after it last moved, at most, in milliseconds. */
const litMs = 400;
/** A deck with nothing to be heard on it. */
const silent: Channel = { ...flat, fader: 0 };
const knobs = ["high", "mid", "low", "filter", "fader"] as const satisfies (keyof Channel)[];

const noMix: Record<NoMix, string> = {
  album: "Next on the same album, so it plays straight on.",
  loading: "Working out the mix.",
  unheard: "Not both analysed yet, so they can't be mixed.",
  room: "No place left to mix from here.",
};

/** What a deck's lane is drawn from: its beats and sections, and its waveform, coarse until the fine one has been decoded. */
function useLane(track: WebTrack | undefined) {
  const trpc = useTRPC();
  const input = { trackId: track?.id ?? 0 };
  const options = { enabled: track !== undefined, staleTime: Infinity };
  const structure = useQuery(trpc.library.structure.queryOptions(input, options)).data;
  const coarse = useQuery(trpc.library.waveform.queryOptions(input, options)).data;
  const fine = useQuery(trpc.library.waveformDetail.queryOptions(input, { ...options, retry: false })).data;
  const duration = track?.duration;
  return useMemo(() => {
    if (duration === undefined) return null;
    const lane: LaneTrack = {
      peaks: fine ? Uint8Array.from(atob(fine), (char) => char.charCodeAt(0)) : (coarse ?? null),
      duration,
      beats: structure?.beats ?? [],
      bars: new Set(structure?.bars),
      phrases: new Set(structure ? phraseStarts(structure) : []),
      sections: structure?.sections ?? [],
    };
    return { lane, bpm: structure?.bpm ?? null };
  }, [structure, coarse, fine, duration]);
}

type Strip = Record<(typeof knobs)[number], { value: number; lit: boolean }>;
/** What of the desk is drawn by React: only what has changed enough to see. */
type Shown = { strips: [Strip, Strip]; count: ReturnType<typeof countdown> | null };

const round = (value: number, step: number) => Math.round(value / step) * step;
const stripOf = (channel: Channel, before: Channel | undefined) =>
  Object.fromEntries(
    knobs.map((knob) => [knob, { value: round(channel[knob], knob === "filter" || knob === "fader" ? 0.01 : 0.25), lit: !!before && Math.abs(channel[knob] - before[knob]) > 1e-4 }]),
  ) as Strip;

/**
 * Now playing's Mix: the two decks one over the other on their beats, and the
 * mixer under them, moving as Automix works it. The knobs are there to watch.
 * A track stays on its deck: once it has taken over, the next one is put on
 * the other. It draws each frame only while the music plays; paused, it shows
 * where everything is with one frame.
 */
export function MixView({ track, time, playing, bar }: { track: WebTrack; time: number; playing: boolean; bar: React.ReactNode }) {
  const { live, mix, without, dropped, callOff } = useDesk();
  const automix = usePlayer((state) => state.automix);
  const turn = usePlayer((state) => state.turn);
  const repeatsOne = usePlayer((state) => state.repeat === "one");
  const stopsAfter = usePlayer((state) => state.sleep?.choice === "track");
  const upcoming = usePlayer((state) => (state.repeat === "one" || state.sleep?.choice === "track" ? undefined : upcomingTrack(state)));

  const out = mix?.out ?? live;
  const [from, to] = mix ? [mix.from, mix.to] : [track, upcoming];
  const first = out === 0 ? from : to;
  const second = out === 0 ? to : from;
  const firstLane = useLane(first);
  const secondLane = useLane(second);
  const calledOff = !mix && dropped !== null && dropped.turn === turn && dropped.trackId === upcoming?.id;

  const canvas = useRef<HTMLCanvasElement>(null);
  const colours = useRef<LaneColours | null>(null);
  /** Where the knobs were a moment ago, and a moment before that, to light the ones that are moving. */
  const before = useRef<{ at: number; channels: [Channel, Channel] }[]>([]);
  const [shown, setShown] = useState<Shown>(() => ({ strips: [stripOf(silent, undefined), stripOf(silent, undefined)], count: null }));
  const redraw = useRef(() => {});

  /** Draws both decks as they are this moment. False once there is nothing more to draw: paused. */
  const paint = useEffectEvent((element: HTMLCanvasElement) => {
    const g = element.getContext("2d");
    const look = useDesk.getState().look?.();
    if (!g || !look) return playing;
    const { plan, swapped } = mix ?? {};

    // Where each deck is, by the current track's own clock. After the swap that is the incoming one's.
    const outAt = plan && swapped ? plan.swap + (look.now - plan.cue) / plan.rate : look.now;
    const intoAt = plan ? (swapped ? look.now : (look.next ?? plan.cue + (look.now - plan.swap) * plan.rate)) : 0;
    const planned = plan ? movesAt(plan, outAt) : { out: flat, into: silent };
    const channels: [Channel, Channel] = out === 0 ? [planned.out, planned.into] : [planned.into, planned.out];
    // The mixer's own word for it once a mix is running: one cut short by hand doesn't go by the plan.
    if (look.channels && plan && (swapped || look.next !== null)) [channels[0], channels[1]] = look.channels;

    const laneOf = (slot: Slot): Lane | null => {
      const lane = (slot === 0 ? firstLane : secondLane)?.lane;
      if (!lane) return null;
      const isOut = slot === out;
      const waiting = !isOut && plan ? `Comes in at ${formatDuration(plan.start)}` : null;
      return { track: lane, at: isOut ? outAt : intoAt, speed: isOut ? (swapped ? 1 : look.speed) : (plan?.rate ?? 1), level: channels[slot].fader, waiting };
    };
    colours.current ??= coloursOf(element);
    const ratio = element.width / Math.max(1, element.clientWidth);
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    drawLanes(g, {
      width: element.clientWidth,
      height: element.clientHeight,
      lanes: [laneOf(0), laneOf(1)],
      swap: plan ? { in: (plan.swap - outAt) / (swapped ? 1 : look.speed), label: plan.kind === "cut" ? "CUT" : "BASS SWAP" } : null,
      colours: colours.current,
    });

    const now = performance.now();
    const [then, sooner] = before.current;
    if (!sooner || now - sooner.at > litMs / 2) before.current = [sooner ?? { at: now, channels }, { at: now, channels }];
    const next: Shown = {
      strips: [stripOf(channels[0], playing ? then?.channels[0] : undefined), stripOf(channels[1], playing ? then?.channels[1] : undefined)],
      // Taken over before its time: the last track is all but gone.
      count: plan ? countdown(plan, swapped && outAt < plan.swap - plan.beat ? Infinity : outAt) : null,
    };
    setShown((last) => (JSON.stringify(last) === JSON.stringify(next) ? last : next));
    return playing;
  });

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let frame = 0;
    let last = 0;
    const draw = (now: number) => {
      if (now - last < frameMs) return void (frame = requestAnimationFrame(draw));
      last = now;
      if (paint(element)) frame = requestAnimationFrame(draw);
    };
    const start = () => {
      cancelAnimationFrame(frame);
      last = 0;
      frame = requestAnimationFrame(draw);
    };
    const observer = new ResizeObserver(() => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      element.width = Math.round(element.clientWidth * ratio);
      element.height = Math.round(element.clientHeight * ratio);
      start();
    });
    observer.observe(element);
    redraw.current = start;
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      redraw.current = () => {};
    };
  }, []);
  // While playing the loop keeps itself going; paused, a seek or something arriving draws the one frame.
  const pausedAt = playing ? null : time;
  useEffect(() => redraw.current(), [playing, pausedAt, mix, live, firstLane, secondLane]);

  const { count } = shown;
  const underWay = !!mix && !!count && (count.until !== "start" || mix.swapped);
  const message = !automix
    ? "Automix is off."
    : repeatsOne
      ? "This track repeats, so there is nothing to mix into."
      : stopsAfter
        ? "Stops at the end of this track."
        : !upcoming
          ? "Nothing after this one."
          : calledOff
            ? "Called off. This one plays to its end."
            : without && noMix[without];

  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      {bar}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="grid min-h-[22rem] flex-1 gap-x-4 gap-y-3 px-4 pt-4 pb-5 sm:px-6 @3xl:grid-cols-[13rem_minmax(0,1fr)] @3xl:grid-rows-2 @max-3xl:grid-rows-[auto_minmax(0,1fr)_auto] lg:px-8">
          <DeckName track={first} bpm={firstLane?.bpm ?? null} rate={out === 1 ? mix?.plan.rate : undefined} lit={playing && live === 0} />
          <canvas ref={canvas} aria-hidden className="size-full min-h-0 min-w-0 @3xl:col-start-2 @3xl:row-span-2 @3xl:row-start-1" />
          <DeckName track={second} bpm={secondLane?.bpm ?? null} rate={out === 0 ? mix?.plan.rate : undefined} lit={playing && live === 1} />
        </div>
        <div className="night console grid shrink-0 items-center gap-x-5 gap-y-4 px-4 py-4 sm:px-6 @2xl:grid-cols-2 @4xl:grid-cols-[minmax(0,1fr)_15rem_minmax(0,1fr)] lg:px-8">
          <ChannelStrip title={first?.title} strip={shown.strips[0]} />
          <div className="grid min-h-32 content-center justify-items-center gap-2 text-center @max-4xl:order-first @max-4xl:min-h-0 @2xl:@max-4xl:col-span-2">
            {mix && count ? (
              <>
                <span className={cn("t-num text-[52px]", underWay ? "text-lamp" : "text-foreground")}>
                  {count.until === "start" ? formatDuration(count.beats * mix.plan.beat) : count.beats}
                </span>
                <span className="t-label text-[11px]">
                  {count.until === "start" ? "to the mix" : `${count.beats === 1 ? "beat" : "beats"} to the ${count.until === "end" ? "end" : mix.plan.kind === "cut" ? "cut" : "swap"}`}
                </span>
                <PhraseLights at={underWay ? count.light : null} />
              </>
            ) : (
              <p className="text-muted-foreground max-w-60 text-sm">{message}</p>
            )}
            <div className="mt-1 flex gap-1.5">
              {!automix ? (
                <Button size="sm" onClick={() => usePlayer.getState().setAutomix(true)}>
                  Turn it on
                </Button>
              ) : calledOff ? (
                <Button size="sm" onClick={() => useDesk.setState({ dropped: null })}>
                  Mix it after all
                </Button>
              ) : mix ? (
                <>
                  <Button size="sm" disabled={!underWay || mix.swapped} onClick={() => usePlayer.getState().next()}>
                    Swap now
                  </Button>
                  <Button size="sm" disabled={mix.swapped} onClick={() => callOff?.()}>
                    Call it off
                  </Button>
                </>
              ) : null}
            </div>
          </div>
          <ChannelStrip title={second?.title} strip={shown.strips[1]} />
        </div>
      </div>
    </div>
  );
}

/** The canvas's colours, read from the page's own. */
function coloursOf(element: HTMLElement): LaneColours {
  const style = getComputedStyle(element);
  const read = (name: string) => style.getPropertyValue(name).trim();
  return {
    text: read("--chrome"),
    muted: read("--chrome-2"),
    box: read("--field"),
    strip: read("--cab-3"),
    swap: read("--band"),
    ink: read("--ink"),
    now: read("--lamp"),
    // Chrome, and the day cabinet's seafoam, to tell the decks apart.
    waves: [read("--chrome"), "#7fb8b0"],
    font: style.fontFamily,
  };
}

/** What is on a deck: its cover, lit on the one that is the current track, its name, tempo (and what it is played at to match) and key. */
function DeckName({ track, bpm, rate, lit }: { track: WebTrack | undefined; bpm: number | null; rate: number | undefined; lit: boolean }) {
  if (!track) return <div className="self-center max-sm:hidden" />;
  const own = bpm ?? track.bpm;
  const [is, played] = [own && Math.round(own), own && rate && Math.round(own * rate)];
  return (
    <div className="flex min-w-0 items-center gap-3 self-center">
      <Cover key={track.id} type="track" id={track.id} size={112} glow={lit ? "lit" : true} className="size-14 shrink-0" />
      <div className="min-w-0">
        <p className="t-label line-clamp-2 text-[13px] leading-[1.3] break-words">{track.title}</p>
        <p className="text-muted-foreground truncate text-[13px]">{track.artistName}</p>
        <p className="mt-1 flex gap-1.5">
          {is ? <span className="plate shadow-[inset_0_0_0_1px_var(--cab-line)]" aria-label={`${is} BPM${played && played !== is ? `, played at ${played}` : ""}`}>{played && played !== is ? `${is} → ${played}` : is}</span> : null}
          {track.key ? <span className="plate shadow-[inset_0_0_0_1px_var(--cab-line)]" aria-label={`Key ${track.key}`}>{track.key}</span> : null}
        </p>
      </div>
    </div>
  );
}

/** The sixteen beats of the phrase that leads up to a change, the one being played lit. None while no mix is under way. */
function PhraseLights({ at }: { at: number | null }) {
  return (
    <span aria-hidden className="flex gap-[3px]">
      {Array.from({ length: phraseLights }, (_, i) => (
        <i key={i} className={cn("size-[9px] rounded-[2px]", i % 4 === 0 && i > 0 && "ml-[5px]", at === null || i > at ? "bg-field" : i === at ? "bg-lamp" : "bg-muted-foreground")} />
      ))}
    </span>
  );
}

const decibels = (value: number) => (value <= kill + 0.5 ? "Off" : Math.abs(value) < 0.5 ? "0" : value.toFixed(0).replace("-", "−"));

/** One channel of the mixer. Its track is named over it where the decks aren't side by side with it. */
function ChannelStrip({ title, strip }: { title: string | undefined; strip: Strip }) {
  const { high, mid, low, filter, fader } = strip;
  return (
    <div role="group" aria-label={title ? `Channel of ${title}` : "Empty channel"} className="min-w-0">
      <p aria-hidden className="t-label text-muted-foreground mb-2 truncate text-[11px] leading-[1.3] @4xl:hidden">
        {title}
      </p>
      <div className="flex items-end justify-between gap-1">
        <Knob label="High" turn={high.value / -kill} reads={decibels(high.value)} lit={high.lit} />
        <Knob label="Mid" turn={mid.value / -kill} reads={decibels(mid.value)} lit={mid.lit} />
        <Knob label="Low" turn={low.value / -kill} reads={decibels(low.value)} lit={low.lit} />
        <Knob label="Filter" turn={filter.value} reads={Math.abs(filter.value) < 0.02 ? "0" : filter.value > 0 ? "HP" : "LP"} lit={filter.lit} />
        <Fader value={fader.value} />
      </div>
    </div>
  );
}

const point = (degrees: number) => `${(32 + 25 * Math.sin((degrees * Math.PI) / 180)).toFixed(1)} ${(32 - 25 * Math.cos((degrees * Math.PI) / 180)).toFixed(1)}`;
const arc = (from: number, to: number) => `M${point(from)}A25 25 0 ${Math.abs(to - from) > 180 ? 1 : 0} ${to > from ? 1 : 0} ${point(to)}`;
const wholeArc = arc(-135, 135);

/** A knob to read, not to turn: `turn` is -1 to 1 from its middle, and the ring shows how far. Lit while it is moving. */
const Knob = memo(function Knob({ label, turn, reads, lit }: { label: string; turn: number; reads: string; lit: boolean }) {
  const degrees = turn * 135;
  return (
    <div className="w-[62px] text-center">
      <svg viewBox="0 0 64 64" aria-hidden className="block size-[62px]" fill="none" strokeWidth={4} strokeLinecap="round">
        <path d={wholeArc} className="stroke-field" />
        {Math.abs(degrees) > 2 ? <path d={arc(0, degrees)} className={lit ? "stroke-lamp" : "stroke-muted-foreground"} /> : null}
        <circle cx={32} cy={32} r={17.5} className="fill-accent stroke-foreground/20" strokeWidth={1} />
        <path d="M32 16v8" transform={`rotate(${degrees.toFixed(1)} 32 32)`} className="stroke-strip" strokeWidth={3} />
      </svg>
      <span className="t-label block text-[11px]">{label}</span>
      <span className="t-num mt-1 block text-[15px]">{reads}</span>
    </div>
  );
});

const Fader = memo(function Fader({ value }: { value: number }) {
  return (
    <div className="w-11 text-center">
      <div aria-hidden className="bg-glass relative mx-auto mb-2 h-[84px] w-1.5 rounded-full">
        <span
          className="bg-strip absolute -left-3 h-[18px] w-[30px] rounded-[3px] bg-[linear-gradient(var(--ink),var(--ink))] bg-[length:100%_2px] bg-center bg-no-repeat shadow-[0_2px_3px_rgb(0_0_0/0.4)]"
          style={{ bottom: value * 66 }}
        />
      </div>
      <span className="t-label block text-[11px]">Level</span>
      <span className="t-num mt-1 block text-[15px]">{Math.round(value * 100)}</span>
    </div>
  );
});

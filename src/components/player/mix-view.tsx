"use client";

import { memo, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { Cover } from "~/components/library/cover";
import { Button } from "~/components/ui/button";
import { phraseLights } from "~/lib/automix/countdown";
import { cuesOf } from "~/lib/automix/cues";
import { deskReader, laneTrack, noMix, nothingShown, ruledBy, type Slot, type Strip } from "~/lib/automix/desk";
import { heardAlong } from "~/lib/automix/heard";
import { deckColours, drawLanes, ghostColour, type Lane, type LaneColours } from "~/lib/automix/lanes";
import { momentOf } from "~/lib/automix/moment";
import { kill } from "~/lib/automix/moves";
import { formatDuration } from "~/lib/format";
import type { WebTrack } from "~/server/api/routers/library";
import { cn } from "~/lib/utils";
import { useTRPC } from "~/trpc/react";
import { useDesk } from "./mix-desk";
import { MixOverview } from "./mix-overview";
import { MovesAhead } from "./moves-ahead";
import { upcomingTrack, usePlayer } from "./store";

/** The least time between two drawings, in milliseconds. A fast display has no need of more. */
const frameMs = 12;

/** What a deck's lane is drawn from: its beats and sections, and its waveform, coarse until its bands have been decoded. */
function useLane(track: WebTrack | undefined) {
  const trpc = useTRPC();
  const input = { trackId: track?.id ?? 0 };
  const options = { enabled: track !== undefined, staleTime: Infinity };
  const structure = useQuery(trpc.library.structure.queryOptions(input, options)).data;
  const coarse = useQuery(trpc.library.waveform.queryOptions(input, options)).data;
  const bands = useQuery(trpc.library.waveformBands.queryOptions(input, { ...options, retry: false })).data;
  const duration = track?.duration;
  return useMemo(() => {
    if (duration === undefined) return null;
    return { lane: laneTrack(duration, structure, coarse, bands), whole: { peaks: coarse ?? null, duration }, bpm: structure?.bpm ?? null };
  }, [structure, coarse, bands, duration]);
}

/**
 * Now playing's Mix: the two decks either side of one ruler of beats, both
 * tracks whole in a strip under them, and the mixer, moving as Automix works
 * it. The knobs are there to watch.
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
  const [read] = useState(deskReader);
  const [shown, setShown] = useState(nothingShown);
  const plan = mix?.plan;
  const cues = useMemo(() => (plan ? cuesOf(plan) : []), [plan]);
  const ruled = useMemo(() => ruledBy(plan, out), [plan, out]);
  const heard = useMemo(() => ({ out: heardAlong(plan, "out"), into: heardAlong(plan, "into") }), [plan]);
  const titles = mix && { out: mix.from.title, into: mix.to.title };
  const redraw = useRef(() => {});

  /** Draws both decks as they are this moment. False once there is nothing more to draw: paused. */
  const paint = useEffectEvent((element: HTMLCanvasElement) => {
    const g = element.getContext("2d");
    const look = useDesk.getState().look?.();
    if (!g || !look) return playing;
    const desk = read({ mix, cues, out, heard: { ...look, duration: track.duration, playing }, time: performance.now() });
    const laneOf = (slot: Slot): Lane | null => {
      const lane = (slot === 0 ? firstLane : secondLane)?.lane;
      if (!lane) return null;
      const deck = slot === out ? "out" : "into";
      return { track: lane, ...desk[deck], heard: heard[deck], waiting: deck === "into" ? desk.waiting : null };
    };
    colours.current ??= coloursOf(element);
    const ratio = element.width / Math.max(1, element.clientWidth);
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    drawLanes(g, {
      width: element.clientWidth,
      height: element.clientHeight,
      lanes: [laneOf(0), laneOf(1)],
      ruled,
      colours: colours.current,
    });
    setShown(desk.shown);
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
        <div className="flex min-h-[27rem] flex-1 flex-col gap-2.5 px-4 pt-3 pb-4 sm:px-6 lg:px-8">
          <DeckName track={first} bpm={firstLane?.bpm ?? null} rate={mix ? (out === 0 ? mix.plan.speed : mix.plan.rate * mix.plan.speed) : undefined} lit={playing && live === 0} />
          {/* Out of the flow, so that the height it was last drawn at doesn't hold the page open. */}
          <div className="relative min-h-0 flex-1">
            <canvas ref={canvas} aria-hidden className="absolute inset-0 size-full" />
          </div>
          <DeckName track={second} bpm={secondLane?.bpm ?? null} rate={mix ? (out === 1 ? mix.plan.speed : mix.plan.rate * mix.plan.speed) : undefined} lit={playing && live === 1} />
          <MixOverview plan={plan} out={out} first={firstLane?.whole ?? null} second={secondLane?.whole ?? null} at={mix ? momentOf(mix, time).outAt : time} className="h-9 shrink-0" />
        </div>
        {titles && shown.moves.length ? <MovesAhead moves={shown.moves} titles={titles} className="border-t px-4 py-2.5 sm:px-6 lg:px-8" /> : null}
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

/** The canvas's colours, read from the page's own where it has them. */
function coloursOf(element: HTMLElement): LaneColours {
  const style = getComputedStyle(element);
  const read = (name: string) => style.getPropertyValue(name).trim();
  return {
    text: read("--chrome"),
    muted: read("--chrome-2"),
    box: read("--field"),
    veil: read("--glass"),
    strip: read("--cab-2"),
    stripOn: read("--cab-3"),
    swap: read("--strip"),
    ink: read("--ink"),
    now: read("--lamp"),
    bass: read("--band"),
    ghost: ghostColour,
    decks: deckColours,
    font: style.fontFamily,
    numbers: read("--font-display"),
  };
}

/** What is on a deck: its cover, lit on the one that is the current track, its name, tempo (and what it is played at to match) and key. */
function DeckName({ track, bpm, rate, lit }: { track: WebTrack | undefined; bpm: number | null; rate: number | undefined; lit: boolean }) {
  if (!track) return <div className="h-11 shrink-0" />;
  const own = bpm ?? track.bpm;
  const [is, played] = [own && Math.round(own), own && rate && Math.round(own * rate)];
  return (
    <div className="flex h-11 min-w-0 shrink-0 items-center gap-3">
      <Cover key={track.id} type="track" id={track.id} size={112} glow={lit ? "lit" : true} className="size-11 shrink-0" />
      <div className="min-w-0 @max-3xl:flex-1">
        <p className="t-label truncate text-[13px] leading-[1.3]">{track.title}</p>
        <p className="text-muted-foreground truncate text-[13px]">{track.artistName}</p>
      </div>
      <p className="flex shrink-0 gap-1.5 @3xl:ml-2">
        {is ? <span className="plate shadow-[inset_0_0_0_1px_var(--cab-line)]" aria-label={`${is} BPM${played && played !== is ? `, played at ${played}` : ""}`}>{played && played !== is ? `${is} → ${played}` : is}</span> : null}
        {track.key ? <span className="plate shadow-[inset_0_0_0_1px_var(--cab-line)]" aria-label={`Key ${track.key}`}>{track.key}</span> : null}
      </p>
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
        <Knob label="High" turn={high.value / -kill} reads={decibels(high.value)} lit={high.lit} to={high.next && high.next.value / -kill} beats={high.next?.beats} />
        <Knob label="Mid" turn={mid.value / -kill} reads={decibels(mid.value)} lit={mid.lit} to={mid.next && mid.next.value / -kill} beats={mid.next?.beats} />
        <Knob label="Low" turn={low.value / -kill} reads={decibels(low.value)} lit={low.lit} to={low.next && low.next.value / -kill} beats={low.next?.beats} />
        <Knob label="Filter" turn={filter.value} reads={Math.abs(filter.value) < 0.02 ? "0" : filter.value > 0 ? "HP" : "LP"} lit={filter.lit} to={filter.next?.value ?? null} beats={filter.next?.beats} />
        <Fader value={fader.value} lit={fader.lit} beats={fader.next?.beats} />
      </div>
    </div>
  );
}

const point = (degrees: number) => `${(32 + 25 * Math.sin((degrees * Math.PI) / 180)).toFixed(1)} ${(32 - 25 * Math.cos((degrees * Math.PI) / 180)).toFixed(1)}`;
const arc = (from: number, to: number) => `M${point(from)}A25 25 0 ${Math.abs(to - from) > 180 ? 1 : 0} ${to > from ? 1 : 0} ${point(to)}`;
const wholeArc = arc(-135, 135);

/** In how many beats a knob or fader is turned, or that it is being turned now. Always there, so nothing moves as it comes and goes. */
const Turning = ({ beats, lit }: { beats: number | undefined; lit: boolean }) => (
  <span className={cn("block h-4 text-[11px] leading-4 whitespace-nowrap tabular-nums", lit ? "text-lamp" : "text-muted-foreground")}>{lit ? "Now" : beats ? `in ${beats}` : null}</span>
);

/** A knob to read, not to turn: `turn` is -1 to 1 from its middle, and the ring shows how far. Lit while it is moving. A mark on the ring is where it goes next (`to`), in `beats`. */
const Knob = memo(function Knob({ label, turn, reads, lit, to, beats }: { label: string; turn: number; reads: string; lit: boolean; to: number | null; beats: number | undefined }) {
  const degrees = turn * 135;
  return (
    <div className="w-[62px] text-center">
      <svg viewBox="0 0 64 64" aria-hidden className="block size-[62px]" fill="none" strokeWidth={4} strokeLinecap="round">
        <path d={wholeArc} className="stroke-field" />
        {Math.abs(degrees) > 2 ? <path d={arc(0, degrees)} className={lit ? "stroke-lamp" : "stroke-muted-foreground"} /> : null}
        {to === null ? null : <path d="M32 3v8" transform={`rotate(${(to * 135).toFixed(1)} 32 32)`} className="stroke-foreground" strokeWidth={2.5} />}
        <circle cx={32} cy={32} r={17.5} className="fill-accent stroke-foreground/20" strokeWidth={1} />
        <path d="M32 16v8" transform={`rotate(${degrees.toFixed(1)} 32 32)`} className="stroke-strip" strokeWidth={3} />
      </svg>
      <span className="t-label block text-[11px]">{label}</span>
      <span className="t-num mt-1 block text-[15px]">{reads}</span>
      <Turning beats={beats} lit={lit} />
    </div>
  );
});

const Fader = memo(function Fader({ value, lit, beats }: { value: number; lit: boolean; beats: number | undefined }) {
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
      <Turning beats={beats} lit={lit} />
    </div>
  );
});

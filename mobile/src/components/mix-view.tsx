import { memo, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { PanResponder, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { phraseLights } from "~/lib/automix/countdown";
import { cuesOf } from "~/lib/automix/cues";
import { deskReader, laneCues, noMix, nothingShown, type Slot, type Strip } from "~/lib/automix/desk";
import { scale, type LaneColours } from "~/lib/automix/lanes";
import { kill } from "~/lib/automix/moves";
import LanesStage, { type LanesFeed, type StageLane } from "@/components/lanes-stage.dom";
import { MovesAhead } from "@/components/moves-ahead";
import { Seek, Transport } from "@/components/transport";
import { Cover, Key, Plate } from "@/components/ui";
import { useWhileOpen } from "@/components/use-while-open";
import { useTRPC, type Track } from "@/lib/api";
import { formatDuration } from "@/lib/format";
import { canMix, look, useMix } from "@/lib/mixer";
import { positionNow, usePlayer } from "@/lib/player";
import { useSettings } from "@/lib/settings";
import { deck, font, glass, glassLine, ink, label, lamp, usePalette } from "@/lib/theme";

/** What a deck's lane is drawn from. The fine waveform takes the server a second or two, and the coarse one stands in until then. */
function useLane(track: Track | undefined) {
  const trpc = useTRPC();
  const input = { trackId: track?.id ?? 0 };
  const options = { enabled: track !== undefined, staleTime: Infinity };
  const structure = useQuery(trpc.library.structure.queryOptions(input, options)).data ?? null;
  const coarse = useQuery(trpc.library.waveform.queryOptions(input, options)).data ?? null;
  const fine = useQuery(trpc.library.waveformDetail.queryOptions(input, { ...options, retry: false })).data ?? null;
  const duration = track?.duration;
  return useMemo(() => (duration === undefined ? null : { duration, structure, coarse, fine }), [duration, structure, coarse, fine]);
}

/** The track after the current one, as the queue has it. */
const useUpcoming = () => usePlayer(({ queue, index, repeat }) => (repeat === "one" ? undefined : (queue[index + 1] ?? (repeat === "all" && queue.length > 1 ? queue[0] : undefined))));

/**
 * A finger dragged sideways over the lanes moves the current track by what it
 * passes, and the next one with it, as they are on one line of time. The music
 * goes there when the finger lifts. `scrubbed` is where that is, in seconds,
 * while it is down. Pulled up or down, the sheet has it.
 */
function useScrub(duration: number) {
  const [scrubbed, setScrubbed] = useState<number | null>(null);
  const handlers = useMemo(() => {
    // Null again when another track has come on under the finger, which is then let go of.
    let from: { at: number; speed: number } | null = null;
    const place = (dx: number) => from && Math.min(duration, Math.max(0, from.at - (dx / scale) * from.speed));
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_, { dx, dy }) => Math.abs(dx) > 4 && Math.abs(dx) > Math.abs(dy),
      onPanResponderGrant: () => {
        from = { at: positionNow(), speed: look()?.[useMix.getState().live].speed ?? 1 };
        setScrubbed(from.at);
      },
      onPanResponderMove: (_, { dx }) => setScrubbed(place(dx)),
      onPanResponderRelease: (_, { dx }) => {
        const at = place(dx);
        if (at !== null) usePlayer.getState().seek(at);
        setScrubbed(null);
      },
      onPanResponderTerminate: () => setScrubbed(null),
    }).panHandlers;
  }, [duration]);
  return { scrubbed, handlers };
}

/**
 * Now playing's Mix, as on the website: the two decks one over the other on
 * their beats, what the mix does next and in how many beats, and the mixer
 * under them, moving as Automix works it. The knobs are there to watch, and
 * the decks can be dragged. A track stays on its deck: once it has taken over,
 * the next one is put on the other. The waveforms are drawn by a page of their
 * own (`lanes-stage.dom.tsx`).
 */
export function MixView({ track, bar }: { track: Track; bar: ReactNode }) {
  const insets = useSafeAreaInsets();
  const palette = usePalette();
  const { live, mix, without, dropped } = useMix();
  const automix = useSettings((state) => state.automix);
  const playing = usePlayer((state) => state.playing && !state.loading);
  const position = usePlayer((state) => state.position);
  const repeatsOne = usePlayer((state) => state.repeat === "one");
  const isLinked = usePlayer((state) => state.link !== null);
  const upcoming = useUpcoming();

  const out: Slot = mix?.out ?? live;
  const [from, to] = mix ? [mix.from, mix.to] : [track, upcoming];
  const first = out === 0 ? from : to;
  const second = out === 0 ? to : from;
  const firstLane = useLane(first);
  const secondLane = useLane(second);
  const plan = mix?.plan;
  const calledOff = !mix && dropped !== null && dropped.trackId === upcoming?.id;

  const [read] = useState(deskReader);
  const [shown, setShown] = useState(nothingShown);
  const cues = useMemo(() => (plan ? cuesOf(plan) : []), [plan]);
  const moves = useMemo(() => (plan ? laneCues(plan) : { out: [], into: [] }), [plan]);
  const stage = useRef<LanesFeed>(null);
  const lanes = useMemo((): [StageLane | null, StageLane | null] => {
    const laneOf = (slot: Slot, lane: typeof firstLane) => lane && { ...lane, cues: moves[slot === out ? "out" : "into"] };
    return [laneOf(0, firstLane), laneOf(1, secondLane)];
  }, [firstLane, secondLane, moves, out]);
  const colours = useMemo(
    (): LaneColours => ({ text: deck.chrome, muted: deck.chrome2, box: "#0a2226", strip: deck.cab3, swap: palette.band, ink, now: lamp, print: deck.strip, waves: [deck.chrome, "#7fb8b0"], font: "-apple-system, sans-serif" }),
    [palette.band],
  );

  const { scrubbed, handlers } = useScrub(track.duration);
  const runs = playing && scrubbed === null;
  useWhileOpen(
    () => {
      const both = automix && !isLinked ? look() : null;
      const isRunning = !!mix && (mix.started || mix.swapped);
      const next = isRunning && both && scrubbed === null ? both[live === 0 ? 1 : 0].at : null;
      const heard = { now: scrubbed ?? positionNow(), next, duration: track.duration, speed: both?.[live].speed ?? 1, channels: both && ([both[0].channel, both[1].channel] as const), playing: runs };
      const desk = read({ mix, cues, out, heard, time: performance.now() });
      const [a, b] = out === 0 ? [desk.out, desk.into] : [desk.into, desk.out];
      stage.current?.feed?.([a.at, b.at], [a.speed, b.speed], [desk.channels[0].fader, desk.channels[1].fader], desk.swapIn, out === 0 ? [null, desk.waiting] : [desk.waiting, null]);
      setShown(desk.shown);
    },
    50,
    runs,
    runs ? mix : `${scrubbed ?? position} ${firstLane?.fine?.length} ${secondLane?.fine?.length}`,
  );

  const { count } = shown;
  const underWay = !!mix && !!count && count.until !== "start";
  const message = !canMix
    ? "This build of the app has no mixer."
    : isLinked
      ? "The device you're linked to does its own mixing."
      : !automix
        ? "Automix is off."
        : repeatsOne
          ? "This track repeats, so nothing is mixed into it."
          : !upcoming
            ? "Nothing after this one."
            : calledOff
              ? "This mix is called off."
              : without
                ? noMix[without]
                : noMix.loading;

  return (
    <View style={{ flex: 1 }}>
      {bar}
      <DeckName track={first} bpm={firstLane?.structure?.bpm ?? null} rate={plan && (out === 0 ? plan.speed : plan.rate * plan.speed)} lit={playing && live === 0} />
      <View style={{ flex: 1, minHeight: 120, marginHorizontal: 16 }} {...handlers}>
        <LanesStage ref={stage} lanes={lanes} swapLabel={plan?.kind === "cut" ? "CUT" : "BASS SWAP"} colours={colours} playing={runs} dom={{ style: StyleSheet.absoluteFill, scrollEnabled: false, pointerEvents: "none" }} />
      </View>
      <DeckName track={second} bpm={secondLane?.structure?.bpm ?? null} rate={plan && (out === 1 ? plan.speed : plan.rate * plan.speed)} lit={playing && live === 1} />
      <View style={styles.moves}>{mix && shown.moves.length ? <MovesAhead moves={shown.moves} titles={{ out: mix.from.title, into: mix.to.title }} /> : null}</View>
      <View style={[styles.desk, { paddingBottom: insets.bottom + 12 }]}>
        <View style={styles.middle}>
          <View style={{ flex: 1, minWidth: 0 }}>
            {mix && count ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <Text style={[styles.count, underWay && { color: lamp }]}>{count.until === "start" ? formatDuration(count.beats * mix.plan.beat) : count.beats}</Text>
                <View style={{ gap: 5 }}>
                  <Text style={[label, { fontSize: 10.5, color: deck.chrome }]}>
                    {count.until === "start" ? "to the mix" : `${count.beats === 1 ? "beat" : "beats"} to the ${count.until === "end" ? "end" : mix.plan.kind === "cut" ? "cut" : "swap"}`}
                  </Text>
                  <PhraseLights at={underWay ? count.light : null} />
                </View>
              </View>
            ) : (
              <Text style={styles.message}>{message}</Text>
            )}
          </View>
          {!canMix || isLinked ? null : !automix ? (
            <Key small label="Turn it on" onPress={() => useSettings.getState().change({ automix: true })} />
          ) : calledOff ? (
            <Key small label="Mix it after all" onPress={() => usePlayer.getState().callOffMix(false)} />
          ) : mix && !mix.swapped ? (
            <Key small label={underWay ? "Swap now" : "Call it off"} onPress={() => (underWay ? usePlayer.getState().next() : usePlayer.getState().callOffMix(true))} />
          ) : null}
        </View>
        <View style={{ flexDirection: "row", gap: 14 }}>
          <Channel title={first?.title} strip={shown.strips[0]} />
          <View style={{ width: 1, backgroundColor: deck.line }} />
          <Channel title={second?.title} strip={shown.strips[1]} />
        </View>
        <View style={{ marginTop: 10, gap: 8 }}>
          <Seek track={track} bare at={scrubbed} />
          <Transport withModes={false} />
        </View>
      </View>
    </View>
  );
}

/** What is on a deck: its cover, its name, tempo (and what it is played at to match) and key. Lit on the one that is the current track. */
function DeckName({ track, bpm, rate, lit }: { track: Track | undefined; bpm: number | null; rate: number | undefined; lit: boolean }) {
  if (!track) return <View style={styles.name} />;
  const own = bpm ?? track.bpm;
  const [is, played] = [own && Math.round(own), own && rate && Math.round(own * rate)];
  return (
    <View style={styles.name}>
      <Cover type="album" id={track.albumId} size={112} style={[styles.cover, { borderColor: lit ? lamp : "transparent" }]} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={[label, { fontSize: 12, color: deck.chrome }]}>
          {track.title}
        </Text>
        <Text numberOfLines={1} style={{ fontFamily: font.body, fontSize: 12.5, color: deck.chrome2 }}>
          {track.artistName}
        </Text>
      </View>
      {is ? <Plate>{played && played !== is ? `${is} → ${played}` : is}</Plate> : null}
      {track.key ? <Plate>{track.key}</Plate> : null}
    </View>
  );
}

/** The sixteen beats of the phrase that leads up to a change, the one being played lit. None while no mix is under way. */
function PhraseLights({ at }: { at: number | null }) {
  return (
    <View style={{ flexDirection: "row", gap: 2 }}>
      {Array.from({ length: phraseLights }, (_, i) => (
        <View key={i} style={{ width: 6, height: 6, borderRadius: 1.5, marginLeft: i % 4 === 0 && i ? 3 : 0, backgroundColor: at === null || i > at ? glass : i === at ? lamp : deck.chrome2 }} />
      ))}
    </View>
  );
}

const decibels = (value: number) => (value <= kill + 0.5 ? "Off" : Math.abs(value) < 0.5 ? "0" : value.toFixed(0).replace("-", "−"));

/** One channel of the mixer, for the deck on its side: the left one is the deck on top. */
function Channel({ title, strip }: { title: string | undefined; strip: Strip }) {
  const { high, mid, low, filter, fader } = strip;
  return (
    <View accessibilityLabel={title ? `Channel of ${title}` : "Empty channel"} style={{ flex: 1, minWidth: 0 }}>
      <Text numberOfLines={1} style={[label, { fontSize: 9.5, color: deck.chrome2, marginBottom: 6 }]}>
        {title ?? " "}
      </Text>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Knob name="High" turn={high.value / -kill} reads={decibels(high.value)} lit={high.lit} to={high.next && high.next.value / -kill} beats={high.next?.beats} />
        <Knob name="Mid" turn={mid.value / -kill} reads={decibels(mid.value)} lit={mid.lit} to={mid.next && mid.next.value / -kill} beats={mid.next?.beats} />
        <Knob name="Low" turn={low.value / -kill} reads={decibels(low.value)} lit={low.lit} to={low.next && low.next.value / -kill} beats={low.next?.beats} />
        <Knob name="Filter" turn={filter.value} reads={Math.abs(filter.value) < 0.02 ? "0" : filter.value > 0 ? "HP" : "LP"} lit={filter.lit} to={filter.next?.value ?? null} beats={filter.next?.beats} />
        <Fader value={fader.value} lit={fader.lit} beats={fader.next?.beats} />
      </View>
    </View>
  );
}

const point = (degrees: number) => `${(20 + 16 * Math.sin((degrees * Math.PI) / 180)).toFixed(1)} ${(20 - 16 * Math.cos((degrees * Math.PI) / 180)).toFixed(1)}`;
const arc = (from: number, to: number) => `M${point(from)}A16 16 0 ${Math.abs(to - from) > 180 ? 1 : 0} ${to > from ? 1 : 0} ${point(to)}`;
const wholeArc = arc(-135, 135);

/** What a knob or fader is called, where it is, and in how many beats it is turned, or that it is being turned now. */
function Reading({ name, reads, lit, beats }: { name: string; reads: string; lit: boolean; beats: number | undefined }) {
  return (
    <>
      <Text style={[label, { fontSize: 8, color: deck.chrome2 }]}>{name}</Text>
      <Text style={styles.reads}>{reads}</Text>
      <Text style={[styles.beats, lit && { color: lamp }]}>{lit ? "Now" : beats ? `in ${beats}` : " "}</Text>
    </>
  );
}

type Dial = { lit: boolean; beats: number | undefined };
/** A knob to read, not to turn: `turn` is -1 to 1 from its middle, and the ring shows how far. Lit while it is moving. A mark on the ring is where it goes next (`to`), in `beats`. */
const Knob = memo(function Knob({ name, turn, reads, lit, to, beats }: Dial & { name: string; turn: number; reads: string; to: number | null }) {
  const degrees = turn * 135;
  return (
    <View style={styles.dial}>
      <Svg width={32} height={32} viewBox="0 0 40 40" fill="none" strokeLinecap="round">
        <Path d={wholeArc} stroke={glass} strokeWidth={3} />
        {Math.abs(degrees) > 2 ? <Path d={arc(0, degrees)} stroke={lit ? lamp : deck.chrome2} strokeWidth={3} /> : null}
        {to === null ? null : <Path d="M20 1v6" transform={`rotate(${(to * 135).toFixed(1)} 20 20)`} stroke={deck.chrome} strokeWidth={2} />}
        <Circle cx={20} cy={20} r={11} fill={deck.cab3} stroke={deck.line} strokeWidth={1} />
        <Path d="M20 10v5" transform={`rotate(${degrees.toFixed(1)} 20 20)`} stroke={deck.strip} strokeWidth={2.5} />
      </Svg>
      <Reading name={name} reads={reads} lit={lit} beats={beats} />
    </View>
  );
});

const Fader = memo(function Fader({ value, lit, beats }: Dial & { value: number }) {
  return (
    <View style={styles.dial}>
      <View style={{ width: 4, height: 32, borderRadius: 2, backgroundColor: glass }}>
        <View style={{ position: "absolute", left: -7, bottom: value * 23, width: 18, height: 9, borderRadius: 2, backgroundColor: deck.strip, justifyContent: "center" }}>
          <View style={{ height: 1.5, backgroundColor: ink }} />
        </View>
      </View>
      <Reading name="Level" reads={String(Math.round(value * 100))} lit={lit} beats={beats} />
    </View>
  );
});

const styles = StyleSheet.create({
  name: { flexDirection: "row", alignItems: "center", gap: 8, height: 52, paddingHorizontal: 16 },
  cover: { width: 38, height: 38, borderRadius: 3, borderWidth: 1.5 },
  // Always there, so that nothing moves as a mix comes and goes.
  moves: { minHeight: 74, paddingHorizontal: 12, paddingBottom: 8, justifyContent: "center" },
  desk: { backgroundColor: deck.cab, borderTopWidth: 1, borderTopColor: glassLine, paddingHorizontal: 16, paddingTop: 10 },
  middle: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44, marginBottom: 8 },
  count: { fontFamily: font.num, fontSize: 38, lineHeight: 42, color: deck.chrome },
  message: { fontFamily: font.body, fontSize: 14, color: deck.chrome2 },
  dial: { width: 33, alignItems: "center" },
  reads: { fontFamily: font.num, fontSize: 12.5, lineHeight: 15, color: deck.chrome },
  beats: { fontFamily: font.body, fontSize: 9.5, lineHeight: 12, color: deck.chrome2, fontVariant: ["tabular-nums"] },
});

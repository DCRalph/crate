import { memo, useMemo, useRef, useState } from "react";
import { PanResponder, Platform, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { phraseLights } from "~/lib/automix/countdown";
import { cuesOf } from "~/lib/automix/cues";
import { deskReader, noMix, nothingShown, type Slot } from "~/lib/automix/desk";
import { deckColours, ghostColour, viewOf, type LaneColours } from "~/lib/automix/lanes";
import { momentOf } from "~/lib/automix/moment";
import type { Channel } from "~/lib/automix/moves";
import LanesStage from "@/components/lanes-stage.dom";
import { MixOverview } from "@/components/mix-overview";
import { Cover, Plate } from "@/components/ui";
import { useBands, useStructure, useWaveform } from "@/components/use-analysis";
import type { LanesFeed, StageLane } from "@/components/use-lanes";
import { useWhileOpen } from "@/components/use-while-open";
import type { Track } from "@/lib/api";
import { formatDuration } from "@/lib/format";
import { canMix, handBack, holdKnob, look, useMix, type DeckLook } from "@/lib/mixer";
import { positionNow, usePlayer } from "@/lib/player";
import { accents, useSettings } from "@/lib/settings";
import { deck, font, glass, ink, label, lamp } from "@/lib/theme";

/** What a deck's lane is drawn from. A track that isn't downloaded has its bands from the server, in a second or two, and the coarse waveform stands in until then. */
function useLane(track: Track | undefined) {
  const structure = useStructure(track?.id);
  const coarse = useWaveform(track?.id);
  const bands = useBands(track?.id);
  const duration = track?.duration;
  return useMemo(() => (duration === undefined ? null : { duration, structure, coarse, bands }), [duration, structure, coarse, bands]);
}

const useWhole = (lane: ReturnType<typeof useLane>) => useMemo(() => lane && { peaks: lane.coarse, duration: lane.duration }, [lane]);

/** The website's colours for it. Its bass and its swap are the cabinet's own, whichever colour the bands are in Settings: that one could be a deck's. */
const colours: LaneColours = {
  text: deck.chrome,
  muted: deck.chrome2,
  box: "#0b2427",
  veil: glass,
  strip: deck.cab2,
  stripOn: deck.cab3,
  swap: deck.strip,
  ink,
  now: lamp,
  bass: accents.coral.band,
  ghost: ghostColour,
  decks: deckColours,
  font: "Jost, -apple-system, sans-serif",
  numbers: '"Big Shoulders Display", -apple-system, sans-serif',
};

/** The track after the current one, as the queue has it. */
const useUpcoming = () => usePlayer(({ queue, index, repeat }) => (repeat === "one" ? undefined : (queue[index + 1] ?? (repeat === "all" && queue.length > 1 ? queue[0] : undefined))));

/**
 * A finger dragged sideways over the lanes moves the current track by what it
 * passes, and the next one with it, as they are on one line of time. The music
 * goes there when the finger lifts. `scrubbed` is where that is, in seconds,
 * while it is down.
 */
function useScrub(duration: number) {
  const [scrubbed, setScrubbed] = useState<number | null>(null);
  const [width, setWidth] = useState(0);
  const handlers = useMemo(() => {
    const { scale } = viewOf(width);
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
  }, [duration, width]);
  return { scrubbed, handlers, measure: setWidth };
}

/** The knobs of a channel that a hand has, where it put them. */
const handOn = ({ held, channel }: DeckLook): Partial<Channel> => Object.fromEntries(held.map((knob) => [knob, channel[knob]]));

/**
 * Everything Mix shows, for each of the ways it is laid out: the whole of a
 * phone (`mix-view.tsx`), the whole of an iPad (`mix-table.tsx`) and the
 * column beside the page (`side.tsx`). A track stays on its deck: once it has
 * taken over, the next one is put on the other. `hands` is for the desk that
 * can be used and not only watched; it is null where Automix isn't running, and on a TV.
 */
export function useMixDesk(track: Track) {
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
  const stage = useRef<LanesFeed>(null);
  const lanes = useMemo((): [StageLane | null, StageLane | null] => [firstLane, secondLane], [firstLane, secondLane]);
  /** Counts turns of a knob, so that one is seen while the music is paused. */
  const [turned, setTurned] = useState(0);

  const { scrubbed, handlers, measure } = useScrub(track.duration);
  const runs = playing && scrubbed === null;
  useWhileOpen(
    () => {
      const both = automix && !isLinked ? look() : null;
      const isRunning = !!mix && (mix.started || mix.swapped);
      const heard = { now: scrubbed ?? positionNow(), isMixing: isRunning && scrubbed === null, duration: track.duration, speed: both?.[live].speed ?? 1, channels: both && ([both[0].channel, both[1].channel] as const), hands: both ? ([handOn(both[0]), handOn(both[1])] as const) : undefined, playing: runs };
      const desk = read({ mix, cues, out, heard, time: performance.now() });
      const [a, b] = out === 0 ? [desk.out, desk.into] : [desk.into, desk.out];
      stage.current?.feed?.([a.at, b.at], [a.speed, b.speed], out === 0 ? [null, desk.waiting] : [desk.waiting, null], [...desk.turned]);
      setShown(desk.shown);
    },
    50,
    runs,
    runs ? mix : `${scrubbed ?? position} ${firstLane?.bands?.length} ${secondLane?.bands?.length} ${turned}`,
  );

  const at = scrubbed ?? position;
  const outAt = mix ? momentOf(mix, at).outAt : at;
  const overview = { plan, out, first: useWhole(firstLane), second: useWhole(secondLane), at: outAt };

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

  const deckOf = (slot: Slot) => {
    const [on, lane] = slot === 0 ? [first, firstLane] : [second, secondLane];
    return { track: on, bpm: lane?.structure?.bpm ?? null, rate: plan && (out === slot ? plan.speed : plan.rate * plan.speed), lit: playing && live === slot };
  };
  const action = !canMix || isLinked ? null : !automix ? (
    { label: "Turn it on", run: () => useSettings.getState().change({ automix: true }) }
  ) : calledOff ? (
    { label: "Mix it after all", run: () => usePlayer.getState().callOffMix(false) }
  ) : mix && !mix.swapped ? (
    underWay ? { label: "Swap now", run: () => usePlayer.getState().next() } : { label: "Call it off", run: () => usePlayer.getState().callOffMix(true) }
  ) : null;

  return {
    decks: [deckOf(0), deckOf(1)] as const,
    lanes: { props: { ref: stage, lanes, plan, out, colours, playing: runs }, handlers, measure },
    /** Both tracks whole, for the strip under them. */
    overview,
    scrubbed,
    strips: shown.strips,
    moves: mix && shown.moves.length ? { list: shown.moves, titles: { out: mix.from.title, into: mix.to.title } } : null,
    /** What is counted down to, once there is a mix to come. Until it starts that is told by the clock. */
    count: mix && count ? { reads: count.until === "start" ? formatDuration(count.beats * mix.plan.beat) : String(count.beats), to: count.until === "start" ? "to the mix" : `${count.beats === 1 ? "beat" : "beats"} to the ${count.until === "end" ? "end" : mix.plan.kind === "cut" ? "cut" : "swap"}`, underWay, light: underWay ? count.light : null } : null,
    message,
    action,
    hands:
      canMix && automix && !isLinked && !Platform.isTV
        ? {
            hold: (slot: Slot, knob: keyof Channel, value: number) => {
              holdKnob(slot, knob, value);
              setTurned((turns) => turns + 1);
            },
            isOn: shown.strips.some((strip) => Object.values(strip).some((setting) => setting.held)),
            back: () => {
              handBack();
              // Paused, nothing else would show them back where they were.
              setTimeout(() => setTurned((turns) => turns + 1), 400);
            },
          }
        : null,
  };
}

/** The stage is sent everything it draws from again each time it renders, so it does only when some of that has changed. */
const Stage = memo(LanesStage);
const stageDom = { style: StyleSheet.absoluteFill, scrollEnabled: false, pointerEvents: "none" } as const;

/**
 * Both decks, for each of the layouts: the first one's name, the two
 * waveforms either side of their ruler, in a page of their own
 * (`lanes-stage.dom.tsx`) which a finger along them moves, the second one's
 * name, and the strip of both tracks whole. `side` is the room left either side.
 */
export function Decks({ decks, lanes: { props, handlers, measure }, overview, side, nameHeight, hasStrip = true }: Pick<ReturnType<typeof useMixDesk>, "decks" | "lanes" | "overview"> & { side: number; nameHeight?: number; hasStrip?: boolean }) {
  const name = [{ paddingHorizontal: side }, nameHeight ? { height: nameHeight } : null];
  return (
    <>
      <DeckName {...decks[0]} style={name} />
      <View style={{ flex: 1, minHeight: 120, marginHorizontal: side }} onLayout={({ nativeEvent }) => measure(nativeEvent.layout.width)} {...handlers}>
        <Stage {...props} dom={stageDom} />
      </View>
      <DeckName {...decks[1]} style={name} />
      {hasStrip ? <MixOverview {...overview} style={{ marginHorizontal: side, marginBottom: 10 }} /> : null}
    </>
  );
}

/** What is on a deck: its cover, its name, tempo (and what it is played at to match) and key. Lit on the one that is the current track. */
function DeckName({ track, bpm, rate, lit, style }: ReturnType<typeof useMixDesk>["decks"][number] & { style?: StyleProp<ViewStyle> }) {
  if (!track) return <View style={[styles.name, style]} />;
  const own = bpm ?? track.bpm;
  const [is, played] = [own && Math.round(own), own && rate && Math.round(own * rate)];
  return (
    <View style={[styles.name, style]}>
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
export function PhraseLights({ at, size = 6 }: { at: number | null; size?: number }) {
  return (
    <View style={{ flexDirection: "row", gap: 2 }}>
      {Array.from({ length: phraseLights }, (_, i) => (
        <View key={i} style={{ width: size, height: size, borderRadius: size / 4, marginLeft: i % 4 === 0 && i ? size / 2 : 0, backgroundColor: at === null || i > at ? glass : i === at ? lamp : deck.chrome2 }} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  name: { flexDirection: "row", alignItems: "center", gap: 8, height: 52, paddingHorizontal: 16 },
  cover: { width: 38, height: 38, borderRadius: 3, borderWidth: 1.5 },
});

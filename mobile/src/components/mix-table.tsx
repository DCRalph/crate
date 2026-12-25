import { memo, useRef, type ReactNode } from "react";
import { StyleSheet, Text, TVFocusGuideView, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Svg, { Circle, Path } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { Setting, Slot, Strip } from "~/lib/automix/desk";
import type { Channel } from "~/lib/automix/moves";
import { DeckName, Lanes, PhraseLights, useMixDesk } from "@/components/mix-desk";
import { arc, decibels, eqAt, eqTurn, filterReads, wholeArc } from "@/components/mix-view";
import { TransportLine } from "@/components/transport";
import { Key } from "@/components/ui";
import type { Track } from "@/lib/api";
import { useLayout } from "@/lib/layout";
import { deck, font, glass, glassLine, ink, label, lamp } from "@/lib/theme";

type Hold = NonNullable<ReturnType<typeof useMixDesk>["hands"]>["hold"];

/**
 * Now playing's Mix on an iPad: both decks across the whole of it, and a
 * mixer big enough to use. Automix works it until a knob or a fader is
 * touched, which is then the hand's, ringed in ivory, while Automix carries
 * on with the rest. Hand back gives them all back, and a deck's own go back
 * when its next track is put on. On a TV it is only watched. On its side the
 * two channels are either side of the count; upright they are under it.
 */
export function MixTable({ track, bar }: { track: Track; bar: ReactNode }) {
  const insets = useSafeAreaInsets();
  const { width, height } = useLayout();
  // Clear of a TV's edges, which has more of an inset than this.
  const side = Math.max(20, insets.left);
  const isAcross = width > height && width >= 960;
  const { decks, lanes, scrubbed, strips, count, message, action, hands } = useMixDesk(track);

  const middle = (
    <View style={[styles.middle, isAcross && { width: 248 }]}>
      {count ? (
        <>
          <Text style={[styles.count, count.underWay && { color: lamp }]}>{count.reads}</Text>
          <Text style={[label, { fontSize: 11.5, color: deck.chrome }]}>{count.to}</Text>
          <View style={{ marginTop: 7 }}>
            <PhraseLights at={count.light} size={9} />
          </View>
        </>
      ) : (
        <Text style={styles.message}>{message}</Text>
      )}
      <View style={styles.keys}>
        {action ? <Key tone={count?.underWay ? "brand" : "plain"} label={action.label} onPress={action.run} /> : null}
        {hands ? <Key label="Hand back" name="Hand the knobs back to Automix" disabled={!hands.isOn} onPress={hands.back} /> : null}
      </View>
    </View>
  );
  const channel = (slot: Slot) => <BigChannel slot={slot} title={decks[slot].track?.title} strip={strips[slot]} hold={hands?.hold} />;

  return (
    <View style={{ flex: 1 }}>
      {bar}
      <DeckName {...decks[0]} style={[styles.name, { paddingHorizontal: side }]} />
      <Lanes {...lanes} style={{ marginHorizontal: side }} />
      <DeckName {...decks[1]} style={[styles.name, { paddingHorizontal: side }]} />
      {/* A TV's remote finds the one key here from anywhere above or below it. */}
      <TVFocusGuideView autoFocus style={[styles.desk, { paddingHorizontal: side }]}>
        {isAcross ? null : middle}
        <View style={{ flexDirection: "row", gap: isAcross ? 8 : 20 }}>
          {channel(0)}
          {isAcross ? middle : null}
          {channel(1)}
        </View>
      </TVFocusGuideView>
      <TransportLine track={track} lit={lamp} at={scrubbed} style={[styles.foot, { paddingHorizontal: side, paddingBottom: 14 + insets.bottom / 2 }]} />
    </View>
  );
}

/** One channel, for a hand. The two are mirrored, so that both faders are by the middle. */
function BigChannel({ slot, title, strip, hold }: { slot: Slot; title: string | undefined; strip: Strip; hold: Hold | undefined }) {
  const eq = (knob: "high" | "mid" | "low", name: string) => <Knob key={knob} name={name} setting={strip[knob]} knob={knob} slot={slot} hold={hold} turnOf={eqTurn} valueAt={eqAt} reads={decibels} />;
  const controls = [
    eq("high", "High"),
    eq("mid", "Mid"),
    eq("low", "Low"),
    <Knob key="filter" name="Filter" setting={strip.filter} knob="filter" slot={slot} hold={hold} turnOf={same} valueAt={same} reads={filterReads} />,
    <Fader key="fader" setting={strip.fader} slot={slot} hold={hold} />,
  ];
  return (
    <View accessibilityLabel={title ? `Channel of ${title}` : "Empty channel"} style={{ flex: 1, minWidth: 0 }}>
      <Text numberOfLines={1} style={[label, { fontSize: 11, color: deck.chrome2, marginBottom: 12, textAlign: slot === 0 ? "left" : "right" }]}>
        {title ?? " "}
      </Text>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>{slot === 0 ? controls : controls.reverse()}</View>
    </View>
  );
}
const same = (value: number) => value;

/** How far a finger goes, in points, to turn a knob from its middle to its end. */
const reach = 110;
/** A knob this near its middle clicks into it. */
const notch = 0.045;
const faderHeight = 70;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Under a control: its name, where it is, and whose it is or when the mix next moves it. */
function Reading({ name, reads, setting }: { name: string; reads: string; setting: Setting }) {
  const { lit, held, next } = setting;
  return (
    <>
      <Text style={[label, { fontSize: 10.5, color: deck.chrome2 }]}>{name}</Text>
      <Text style={styles.reads}>{reads}</Text>
      <Text style={[styles.beats, lit && { color: lamp }, held && { color: deck.strip }]}>{held ? "Yours" : lit ? "Now" : next?.beats ? `in ${next.beats}` : " "}</Text>
    </>
  );
}

/**
 * Follows a finger from where a control was when it was touched. `moved` gets
 * how far it has gone, in points. Several at once each follow their own.
 */
function useTurn(value: number, enabled: boolean, moved: (from: number, dx: number, dy: number) => void) {
  const from = useRef(value);
  return Gesture.Pan()
    .runOnJS(true)
    .enabled(enabled)
    .minDistance(0)
    .shouldCancelWhenOutside(false)
    .onBegin(() => {
      from.current = value;
      moved(value, 0, 0);
    })
    .onUpdate(({ translationX, translationY }) => moved(from.current, translationX, translationY));
}

type ControlProps = { setting: Setting; slot: Slot; hold: Hold | undefined };

/** What a screen reader needs to work a control: where it is, and a step up or down. `at` is 0 to 1. */
const adjustable = (name: string, reads: string, at: number, isOn: boolean, step: (by: 1 | -1) => void) =>
  ({
    accessible: true,
    accessibilityRole: "adjustable",
    accessibilityLabel: name,
    accessibilityState: { disabled: !isOn },
    accessibilityValue: { min: 0, max: 100, now: Math.round(at * 100), text: reads },
    accessibilityActions: [{ name: "increment" }, { name: "decrement" }],
    onAccessibilityAction: ({ nativeEvent }: { nativeEvent: { actionName: string } }) => step(nativeEvent.actionName === "increment" ? 1 : -1),
  }) as const;

/** A knob: dragged up or to the right it turns up. `turnOf` and `valueAt` go between its value and its place, -1 to 1 from the middle. */
const Knob = memo(function Knob({ name, knob, setting, slot, hold, turnOf, valueAt, reads }: ControlProps & { name: string; knob: keyof Channel; turnOf: (value: number) => number; valueAt: (turn: number) => number; reads: (value: number) => string }) {
  const { value, lit, held, next } = setting;
  const turn = turnOf(value);
  const put = (to: number) => hold?.(slot, knob, valueAt(Math.abs(to) < notch ? 0 : clamp(to, -1, 1)));
  const pan = useTurn(turn, hold !== undefined, (from, dx, dy) => put(from + (dx - dy) / reach));
  const degrees = turn * 135;
  return (
    <GestureDetector gesture={pan}>
      <View {...adjustable(name, reads(value), (turn + 1) / 2, hold !== undefined, (by) => put(turn + by * 0.1))} style={styles.dial}>
        <Svg width={68} height={68} viewBox="0 0 40 40" fill="none" strokeLinecap="round">
          <Path d={wholeArc} stroke={glass} strokeWidth={3} />
          {Math.abs(degrees) > 2 ? <Path d={arc(0, degrees)} stroke={held ? deck.strip : lit ? lamp : deck.chrome2} strokeWidth={3} /> : null}
          {next ? <Path d="M20 1v6" transform={`rotate(${(turnOf(next.value) * 135).toFixed(1)} 20 20)`} stroke={deck.chrome} strokeWidth={1.6} /> : null}
          <Circle cx={20} cy={20} r={11.5} fill={deck.cab3} stroke={held ? deck.strip : deck.line} strokeWidth={held ? 1.4 : 0.7} />
          <Path d="M20 10.5v4.5" transform={`rotate(${degrees.toFixed(1)} 20 20)`} stroke={deck.strip} strokeWidth={2.2} />
        </Svg>
        <Reading name={name} reads={reads(value)} setting={setting} />
      </View>
    </GestureDetector>
  );
});

const Fader = memo(function Fader({ setting, slot, hold }: ControlProps) {
  const { value, held, next } = setting;
  const travel = faderHeight - 16;
  const put = (to: number) => hold?.(slot, "fader", clamp(to, 0, 1));
  const pan = useTurn(value, hold !== undefined, (from, _, dy) => put(from - dy / travel));
  const reads = String(Math.round(value * 100));
  return (
    <GestureDetector gesture={pan}>
      <View {...adjustable("Level", reads, value, hold !== undefined, (by) => put(value + by * 0.1))} style={styles.dial}>
        <View style={styles.groove}>
          {next ? <View style={[styles.goes, { bottom: 7 + next.value * travel }]} /> : null}
          <View style={[styles.cap, { bottom: value * travel }, held && styles.heldCap]}>
            <View style={{ height: 2, backgroundColor: ink }} />
          </View>
        </View>
        <Reading name="Level" reads={reads} setting={setting} />
      </View>
    </GestureDetector>
  );
});

const styles = StyleSheet.create({
  name: { height: 60 },
  desk: { backgroundColor: deck.cab2, experimental_backgroundImage: "linear-gradient(180deg, #22505a, #143a40)", borderTopWidth: 1, borderTopColor: glassLine, paddingTop: 16, paddingBottom: 12, gap: 14 },
  middle: { alignItems: "center", justifyContent: "center", minHeight: 158 },
  // Its own height, whatever is in it, so that nothing moves as a mix comes and goes.
  count: { fontFamily: font.num, fontSize: 66, lineHeight: 70, color: deck.chrome, fontVariant: ["tabular-nums"] },
  message: { fontFamily: font.body, fontSize: 15.5, lineHeight: 22, color: deck.chrome2, textAlign: "center" },
  keys: { flexDirection: "row", gap: 8, marginTop: 14, height: 40 },
  dial: { width: 68, alignItems: "center" },
  reads: { fontFamily: font.num, fontSize: 19, lineHeight: 23, color: deck.chrome },
  beats: { fontFamily: font.body, fontSize: 12.5, lineHeight: 16, color: deck.chrome2, fontVariant: ["tabular-nums"] },
  groove: { width: 5, height: faderHeight - 8, marginTop: 2, marginBottom: 4, borderRadius: 3, backgroundColor: glass },
  cap: { position: "absolute", left: -15, width: 35, height: 16, borderRadius: 3, backgroundColor: deck.strip, justifyContent: "center", shadowColor: "#000", shadowOpacity: 0.5, shadowRadius: 3, shadowOffset: { width: 0, height: 2 } },
  heldCap: { borderWidth: 2, borderColor: "#ffffff", height: 18 },
  goes: { position: "absolute", left: 9, width: 8, height: 2, borderRadius: 1, backgroundColor: deck.chrome },
  foot: { paddingTop: 14, backgroundColor: "#143a40", borderTopWidth: 1, borderTopColor: "rgba(0,0,0,0.25)" },
});

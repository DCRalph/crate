import { memo, type ReactNode } from "react";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { Strip } from "~/lib/automix/desk";
import { kill } from "~/lib/automix/moves";
import { Decks, PhraseLights, useMixDesk } from "@/components/mix-desk";
import { MovesAhead } from "@/components/moves-ahead";
import { Seek, Transport } from "@/components/transport";
import { Key } from "@/components/ui";
import type { Track } from "@/lib/api";
import { useLayout } from "@/lib/layout";
import { deck, font, glass, glassLine, ink, label, lamp } from "@/lib/theme";

/**
 * Now playing's Mix on a phone, as on the website: the two decks either side of
 * their ruler of beats, both tracks whole under them, what the mix does next and in how many beats, and the
 * mixer under them, moving as Automix works it. The knobs are there to watch,
 * and the decks can be dragged.
 */
export function MixView({ track, bar }: { track: Track; bar: ReactNode }) {
  const insets = useSafeAreaInsets();
  const { height } = useLayout();
  const { decks, lanes, overview, scrubbed, strips, moves, count, message, action } = useMixDesk(track);
  return (
    <View style={{ flex: 1 }}>
      {bar}
      {/* A small phone keeps the room for the waveforms. */}
      <Decks decks={decks} lanes={lanes} overview={overview} side={16} hasStrip={height >= 740} />
      <View style={styles.moves}>{moves ? <MovesAhead moves={moves.list} titles={moves.titles} /> : null}</View>
      <View style={[styles.desk, { paddingBottom: insets.bottom + 12 }]}>
        <MixCount count={count} message={message} action={action} style={{ marginBottom: 8 }} />
        <View style={{ flexDirection: "row", gap: 14 }}>
          <SmallChannel title={decks[0].track?.title} strip={strips[0]} />
          <View style={{ width: 1, backgroundColor: deck.line }} />
          <SmallChannel title={decks[1].track?.title} strip={strips[1]} />
        </View>
        <View style={{ marginTop: 10, gap: 8 }}>
          <Seek track={track} bare at={scrubbed} />
          <Transport />
        </View>
      </View>
    </View>
  );
}

/** How long until the mix, or its next change in beats, with the lights that count them and the key to change it. With no mix, why there isn't one. */
export function MixCount({ count, message, action, style }: Pick<ReturnType<typeof useMixDesk>, "count" | "message" | "action"> & { style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.middle, style]}>
      <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 0 }}>
        {count ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Text style={[styles.count, count.underWay && { color: lamp }]}>{count.reads}</Text>
            <View style={{ gap: 5 }}>
              <Text style={[label, { fontSize: 10.5, color: deck.chrome }]}>{count.to}</Text>
              <PhraseLights at={count.light} />
            </View>
          </View>
        ) : (
          <Text style={styles.message}>{message}</Text>
        )}
      </View>
      {action ? <Key small label={action.label} onPress={action.run} /> : null}
    </View>
  );
}

export const decibels = (value: number) => (value <= kill + 0.5 ? "Off" : Math.abs(value) < 0.5 ? "0" : `${value > 0 ? "+" : "−"}${Math.abs(value).toFixed(0)}`);
export const filterReads = (value: number) => (Math.abs(value) < 0.02 ? "0" : value > 0 ? "HP" : "LP");
/** The most an EQ knob adds, in dB, turned all the way up. Down, it goes to nothing (`kill`). */
const boost = 6;
/** An EQ knob's place, -1 to 1 from its middle, and the dB there. */
export const eqTurn = (value: number) => (value > 0 ? value / boost : value / -kill);
export const eqAt = (turn: number) => (turn > 0 ? turn * boost : turn * -kill);

/** One channel of the mixer, to watch. */
export function SmallChannel({ title, strip }: { title: string | undefined; strip: Strip }) {
  const { high, mid, low, filter, fader } = strip;
  return (
    <View accessibilityLabel={title ? `Channel of ${title}` : "Empty channel"} style={{ flex: 1, minWidth: 0 }}>
      <Text numberOfLines={1} style={[label, { fontSize: 9.5, color: deck.chrome2, marginBottom: 6 }]}>
        {title ?? " "}
      </Text>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Knob name="High" turn={eqTurn(high.value)} reads={decibels(high.value)} lit={high.lit} to={high.next && eqTurn(high.next.value)} beats={high.next?.beats} />
        <Knob name="Mid" turn={eqTurn(mid.value)} reads={decibels(mid.value)} lit={mid.lit} to={mid.next && eqTurn(mid.next.value)} beats={mid.next?.beats} />
        <Knob name="Low" turn={eqTurn(low.value)} reads={decibels(low.value)} lit={low.lit} to={low.next && eqTurn(low.next.value)} beats={low.next?.beats} />
        <Knob name="Filter" turn={filter.value} reads={filterReads(filter.value)} lit={filter.lit} to={filter.next?.value ?? null} beats={filter.next?.beats} />
        <Fader value={fader.value} lit={fader.lit} beats={fader.next?.beats} />
      </View>
    </View>
  );
}

const point = (degrees: number) => `${(20 + 16 * Math.sin((degrees * Math.PI) / 180)).toFixed(1)} ${(20 - 16 * Math.cos((degrees * Math.PI) / 180)).toFixed(1)}`;
export const arc = (from: number, to: number) => `M${point(from)}A16 16 0 ${Math.abs(to - from) > 180 ? 1 : 0} ${to > from ? 1 : 0} ${point(to)}`;
export const wholeArc = arc(-135, 135);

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
  // Always there, so that nothing moves as a mix comes and goes.
  moves: { minHeight: 74, paddingHorizontal: 12, paddingBottom: 8, justifyContent: "center" },
  desk: { backgroundColor: deck.cab, borderTopWidth: 1, borderTopColor: glassLine, paddingHorizontal: 16, paddingTop: 10 },
  middle: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44 },
  count: { fontFamily: font.num, fontSize: 38, lineHeight: 42, color: deck.chrome },
  message: { fontFamily: font.body, fontSize: 14, color: deck.chrome2 },
  dial: { width: 33, alignItems: "center" },
  reads: { fontFamily: font.num, fontSize: 12.5, lineHeight: 15, color: deck.chrome },
  beats: { fontFamily: font.body, fontSize: 9.5, lineHeight: 12, color: deck.chrome2, fontVariant: ["tabular-nums"] },
});

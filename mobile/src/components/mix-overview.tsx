import { memo, useMemo } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Path } from "react-native-svg";

import type { Slot } from "~/lib/automix/desk";
import { deckColours } from "~/lib/automix/lanes";
import { overviewBox, overviewOf } from "~/lib/automix/overview";
import type { MixPlan } from "~/lib/automix/plan";
import { deck, lamp } from "@/lib/theme";

type Whole = { peaks: readonly number[] | null; duration: number } | null;
type Overview = ReturnType<typeof overviewOf>;

/** Both decks' tracks from start to end, as on the website: what isn't played is dark, the mix is boxed and now is lit. `at` is seconds into the track of deck `out`. */
export function MixOverview({ plan, out, first, second, at, style }: { plan: MixPlan | undefined; out: Slot; first: Whole; second: Whole; at: number; style?: StyleProp<ViewStyle> }) {
  const overview = useMemo(() => overviewOf(plan, out, [first, second]), [plan, out, first, second]);
  const { mix } = overview;
  return (
    <View accessible={false} pointerEvents="none" style={[styles.strip, style]}>
      <Rows rows={overview.rows} />
      {mix ? <View style={[styles.mix, { left: `${mix.from * 100}%`, width: `${(mix.to - mix.from) * 100}%` }]} /> : null}
      <View style={[styles.now, { left: `${overview.at(at) * 100}%` }]} />
    </View>
  );
}

const Rows = memo(function Rows({ rows }: Pick<Overview, "rows">) {
  return (
    <Svg width="100%" height="100%" viewBox={`0 0 ${overviewBox.width} ${overviewBox.height}`} preserveAspectRatio="none">
      {rows.map((row, slot) => row?.map(({ path, isPlayed }, i) => <Path key={`${slot}-${i}`} d={path} fill={isPlayed ? deckColours[slot]!.mid : deck.cab3} />))}
    </Svg>
  );
});

const styles = StyleSheet.create({
  strip: { height: overviewBox.height, borderRadius: 4, overflow: "hidden", backgroundColor: "#0b2427" },
  mix: { position: "absolute", top: 1, bottom: 1, borderRadius: 3, borderWidth: 1.5, borderColor: deck.strip, backgroundColor: "rgba(243,234,212,0.12)" },
  now: { position: "absolute", top: 0, bottom: 0, marginLeft: -1, width: 2, backgroundColor: lamp, boxShadow: "0 0 0 3px rgba(255,196,77,0.18)" },
});

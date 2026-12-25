import { StyleSheet, Text, View } from "react-native";

import type { Track } from "@/lib/api";
import type { CoverOf } from "@/lib/halo";
import { deck, font, label, space } from "@/lib/theme";
import { PlayKeys, useIsOn } from "../hero";
import { CoverPool } from "../light";
import { LitCover } from "../lit-cover";
import { TrackTable } from "./track-table";

const side = 236;

/**
 * An album or a playlist on a TV: its cover, lit in its own colours, with its
 * name and the keys that play it, which stay put on the left while its tracks
 * scroll beside them.
 */
export function Record({ cover, kind, title, by, facts, from, tracks, showCover }: { cover: CoverOf; kind: string; title: string; by?: string; facts: string[]; from: string; tracks: Track[]; showCover?: boolean }) {
  const isOn = useIsOn(from);
  return (
    <View style={styles.page}>
      <CoverPool cover={cover} at="page" x={space.xl + side / 2} y={space.xl + side / 2} rx={side * 2} ry={side * 1.7} strength={0.42} />
      <View style={{ width: side }}>
        <LitCover cover={cover} lit={isOn} at="page" />
        <Text style={[label, styles.kind]}>{kind}</Text>
        <Text accessibilityRole="header" numberOfLines={3} adjustsFontSizeToFit minimumFontScale={0.6} style={styles.title}>
          {title}
        </Text>
        {by ? (
          <Text numberOfLines={1} style={styles.by}>
            {by}
          </Text>
        ) : null}
        <Text numberOfLines={1} style={styles.facts}>
          {facts.join(" · ")}
        </Text>
        <View style={styles.keys}>
          <PlayKeys from={from} tracks={tracks} />
        </View>
      </View>
      <View style={{ flex: 1 }}>
        <TrackTable tracks={tracks} from={from} showCover={showCover} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, flexDirection: "row", gap: 28, padding: space.xl },
  kind: { color: deck.chrome2, fontSize: 11, marginTop: 18 },
  title: { fontFamily: font.num, fontSize: 38, lineHeight: 38, color: deck.chrome, textTransform: "uppercase", marginTop: 4 },
  by: { fontFamily: font.medium, fontSize: 16, color: deck.chrome, marginTop: 4 },
  facts: { fontFamily: font.body, fontSize: 13.5, color: deck.chrome2, marginTop: 2 },
  keys: { flexDirection: "row", gap: 10, marginTop: 16 },
});

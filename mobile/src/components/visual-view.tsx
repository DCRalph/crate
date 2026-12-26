import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react-native";
import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Fades } from "@/components/fades";
import { MovesAhead } from "@/components/moves-ahead";
import { Press } from "@/components/press";
import { Seek, Transport, TransportLine } from "@/components/transport";
import { Inset } from "@/components/ui";
import { useVisual, useVisualiser } from "@/components/use-visual";
import VisualStage from "@/components/visual-stage.dom";
import type { Track } from "@/lib/api";
import { useLayout } from "@/lib/layout";
import { deck, font, label, radius } from "@/lib/theme";

/** The choice of visualiser, stepped through one way or the other. */
export function Picker() {
  const { name, step } = useVisualiser();
  return (
    <Inset style={styles.picker}>
      <Press inset accessibilityRole="button" accessibilityLabel="Previous visualiser" hitSlop={8} onPress={() => step(-1)} style={styles.step}>
        <ChevronLeft size={17} color={deck.chrome2} />
      </Press>
      <Text accessibilityLiveRegion="polite" numberOfLines={1} style={[label, styles.picked]}>
        {name}
      </Text>
      <Press inset accessibilityRole="button" accessibilityLabel="Next visualiser" hitSlop={8} onPress={() => step(1)} style={styles.step}>
        <ChevronRight size={17} color={deck.chrome2} />
      </Press>
    </Inset>
  );
}

/**
 * Now playing's Visual: a visualiser over the whole of it, following the
 * track's structure and its sound, with what the mix does next over it as one
 * nears. Drawn by a page of its own (`visual-stage.dom.tsx`), which is told
 * where the track is and given its sound while the app is in front. `isBare`
 * leaves nothing else over it but that (`full-screen.ts`). On an iPhone on its
 * side the name, the keys and the waveform are in one line.
 */
export function VisualView({ track, bar, isBare }: { track: Track; bar: ReactNode; isBare: boolean }) {
  const insets = useSafeAreaInsets();
  const { isShort } = useLayout();
  const { stage, moves } = useVisual(track);
  const name = (
    <>
      <Text numberOfLines={1} style={styles.title}>
        {track.title}
      </Text>
      <Text numberOfLines={1} style={styles.artist}>
        {track.artistName}
      </Text>
    </>
  );

  return (
    <View style={{ flex: 1, backgroundColor: "#000" }}>
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <VisualStage {...stage} dom={{ style: { flex: 1 }, scrollEnabled: false }} />
      </View>
      <Fades out={isBare} pointerEvents={isBare ? "none" : "box-none"}>
        {bar}
      </Fades>
      <View style={{ flex: 1 }} pointerEvents="none" />
      {moves ? (
        <View style={[styles.moves, isShort && { marginLeft: insets.left, width: 480 }]}>
          <MovesAhead {...moves} />
        </View>
      ) : null}
      <Fades out={isBare} pointerEvents={isBare ? "none" : "auto"} style={[styles.foot, { paddingBottom: insets.bottom + (isShort ? 6 : 14) }, isShort && { paddingLeft: insets.left, paddingRight: insets.right }]}>
        {isShort ? (
          <TransportLine track={track} bare>
            <View style={{ width: 200 }}>{name}</View>
          </TransportLine>
        ) : (
          <>
            {name}
            <View style={{ marginVertical: 10 }}>
              <Seek track={track} bare />
            </View>
            <Transport />
          </>
        )}
      </Fades>
    </View>
  );
}

const styles = StyleSheet.create({
  picker: { flexDirection: "row", alignItems: "center", padding: 3 },
  step: { borderRadius: radius.md, width: 30, height: 28, alignItems: "center", justifyContent: "center" },
  picked: { width: 108, textAlign: "center", fontSize: 11, color: deck.chrome },
  moves: { marginHorizontal: 12, marginBottom: 10, padding: 10, borderRadius: 6, backgroundColor: "rgba(0,0,0,0.8)" },
  foot: { paddingHorizontal: 20, paddingTop: 14, backgroundColor: "rgba(0,0,0,0.8)" },
  title: { fontFamily: font.num, fontSize: 28, lineHeight: 30, color: deck.chrome, textTransform: "uppercase" },
  artist: { fontFamily: font.body, fontSize: 15, color: deck.chrome2 },
});

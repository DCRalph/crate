import { useRouter } from "expo-router";
import { Blend } from "lucide-react-native";
import { StyleSheet, TVFocusGuideView, View } from "react-native";

import { foot, margin } from "@/lib/layout.tv";
import { canMix } from "@/lib/mixer";
import { useCurrentTrack, usePlayer } from "@/lib/player";
import { useSettings } from "@/lib/settings";
import { deck, glass, insetLine, lamp, radius } from "@/lib/theme";
import { Press } from "../press";
import { Mode, RepeatSign, Seek, ShuffleSign, Transport } from "../transport";
import { Cover, Strip } from "../ui";

/**
 * The deck on a TV: along the foot of the cabinet, as an iPad's console is.
 * The cover, in its amber ring while it plays, and the strip beside it open
 * Now playing. Then the keys, the whole track as its waveform, to be read
 * here and moved through there, and the signs. It is night at any hour.
 */
export function Console() {
  const router = useRouter();
  const track = useCurrentTrack();
  const playing = usePlayer((state) => state.playing);
  const loading = usePlayer((state) => state.loading);
  const automix = useSettings((state) => state.automix);
  return (
    <TVFocusGuideView autoFocus style={styles.console}>
      <Press accessibilityRole="button" accessibilityLabel={track ? `Now playing: ${track.title}, ${track.artistName}` : "Nothing on the deck"} disabled={!track} focusable={!!track} frame={deck.strip} onPress={() => router.push("/now-playing")} style={[styles.open, { opacity: loading ? 0.6 : 1 }]}>
        <View style={[styles.ring, playing && styles.lit]}>{track ? <Cover type="album" id={track.albumId} size={160} style={styles.cover} /> : null}</View>
        <Strip title={track?.title ?? "Nothing on the deck"} band={track?.artistName ?? ""} style={styles.strip} />
      </Press>
      {track ? (
        <>
          <Transport small />
          <Seek still track={track} lit={lamp} style={styles.window} />
          <View style={{ flexDirection: "row", gap: 6 }}>
            <ShuffleSign />
            <RepeatSign />
            {canMix ? <Mode icon={Blend} name="Automix" on={automix} onPress={() => useSettings.getState().change({ automix: !automix })} /> : null}
          </View>
        </>
      ) : (
        <View style={[styles.window, styles.dark]} />
      )}
    </TVFocusGuideView>
  );
}

const coverSize = 52;
const styles = StyleSheet.create({
  console: { flexDirection: "row", alignItems: "center", gap: 15, height: foot, paddingHorizontal: margin.x, paddingBottom: margin.y - 8, experimental_backgroundImage: "linear-gradient(180deg, #22505a, #12363b)", backgroundColor: deck.cab2, borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.16)" },
  open: { flexDirection: "row", alignItems: "center", gap: 12, width: 278, borderRadius: radius.md },
  ring: { width: coverSize + 4, height: coverSize + 4, borderRadius: radius.md, borderWidth: 2, borderColor: "rgba(227,235,232,0.18)", backgroundColor: glass },
  lit: { borderColor: lamp, shadowColor: lamp, shadowOpacity: 0.55, shadowRadius: 7, shadowOffset: { width: 0, height: 0 } },
  cover: { width: coverSize, borderRadius: 4 },
  strip: { flex: 1, minWidth: 0, borderRadius: 3, overflow: "hidden" },
  window: { flex: 1, height: 50, borderRadius: radius.md },
  dark: { backgroundColor: glass, borderWidth: 1, borderColor: insetLine },
});

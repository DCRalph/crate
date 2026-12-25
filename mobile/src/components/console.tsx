import { useRouter } from "expo-router";
import { Blend, MonitorSpeaker, PanelRightClose, PanelRightOpen } from "lucide-react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useElsewhere } from "@/lib/decks";
import { useLayout } from "@/lib/layout";
import { canMix } from "@/lib/mixer";
import { useNotice } from "@/lib/notice";
import { useCurrentTrack, usePlayer } from "@/lib/player";
import { useTyped } from "@/lib/selection";
import { useSettings } from "@/lib/settings";
import { deck, font, glass, insetLine, lamp, radius } from "@/lib/theme";
import { Mode, RepeatSign, Seek, ShuffleSign, Transport } from "./transport";
import { Cover, Strip } from "./ui";

/** The console without the room for the home indicator under it. */
const consoleHeight = 80;

/**
 * The deck on an iPad: along the foot of the window, under every page, where
 * a phone has its floating capsule. The cover, in its amber ring while it
 * plays, and the strip beside it open Now playing. Then the keys, the whole
 * track as its waveform, and the signs: shuffle and repeat where there is
 * room (the queue has them otherwise), Automix, the decks of the person's
 * other devices, and the queue. It is night at any hour. With nothing on, it
 * is about another device if one could be heard from.
 */
export function Console() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { isRoomy } = useLayout();
  const track = useCurrentTrack();
  const playing = usePlayer((state) => state.playing);
  const loading = usePlayer((state) => state.loading);
  const link = usePlayer((state) => state.link);
  const automix = useSettings((state) => state.automix);
  const side = useSettings((state) => state.side);
  const elsewhere = useElsewhere();
  const change = useSettings.getState().change;
  const playsElsewhere = elsewhere?.playing ?? false;

  const shown = track ?? elsewhere?.track;
  const isLit = track ? playing : playsElsewhere;
  const open = () => router.push(track ? "/now-playing" : "/decks");
  return (
    <View style={[styles.console, { height: consoleHeight + insets.bottom / 2, paddingBottom: insets.bottom / 2 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={track ? `Now playing: ${track.title}, ${track.artistName}` : elsewhere ? `Decks. ${elsewhere.name}` : "Nothing on the deck"}
        disabled={!track && !elsewhere}
        onPress={open}
        style={[styles.open, { width: isRoomy ? 278 : 222, opacity: loading ? 0.6 : 1 }]}
      >
        <View style={[styles.ring, isLit && styles.lit]}>{shown ? <Cover type="album" id={shown.albumId} size={160} style={styles.cover} /> : null}</View>
        <Strip title={shown?.title ?? "Nothing on the deck"} band={link ? `On ${link.name}` : track ? track.artistName : elsewhere ? `On ${elsewhere.name}` : ""} style={styles.strip} />
      </Pressable>
      <Transport small />
      {track ? <Seek track={track} lit={lamp} style={styles.window} /> : <View style={[styles.window, styles.dark]} />}
      <View style={{ flexDirection: "row", gap: isRoomy ? 6 : 0 }}>
        {isRoomy ? <ShuffleSign /> : null}
        {isRoomy ? <RepeatSign /> : null}
        {canMix ? <Mode icon={Blend} name="Automix" on={automix} onPress={() => change({ automix: !automix })} /> : null}
        <Mode icon={MonitorSpeaker} name={playsElsewhere ? "Decks, another device is playing" : "Decks"} on={playsElsewhere || link !== null} onPress={() => router.push("/decks")} />
        <Mode icon={side === "none" ? PanelRightOpen : PanelRightClose} name={side === "none" ? "Show the queue" : "Put the queue away"} on={false} onPress={() => change({ side: side === "none" ? "queue" : "none" })} />
      </View>
    </View>
  );
}

/** A card just above the console, for a moment: what is being typed on a keyboard and what Enter would play, or something that was just done. */
export function Caption() {
  const { typed, found } = useTyped();
  const notice = useNotice((state) => state.notice);
  const { rail } = useLayout();
  const insets = useSafeAreaInsets();
  if (!typed && !notice) return null;
  const words = typed ? (found ?? { title: "Selection", by: /\d/.test(typed) ? "Nothing there" : "Then its number, and Enter" }) : notice;
  return (
    <View pointerEvents="none" accessibilityLiveRegion="polite" style={[styles.caption, { left: rail + 18, bottom: consoleHeight + insets.bottom / 2 + 18 }]}>
      {typed ? <Text style={styles.typed}>{typed}</Text> : null}
      <View style={{ flexShrink: 1 }}>
        <Text numberOfLines={1} style={{ fontFamily: font.medium, fontSize: 15, color: deck.chrome }}>
          {words?.title}
        </Text>
        <Text numberOfLines={1} style={{ fontFamily: font.body, fontSize: 13, color: deck.chrome2 }}>
          {typed && found ? `${found.by} · Enter plays it` : words?.by}
        </Text>
      </View>
    </View>
  );
}

const coverSize = 52;
const styles = StyleSheet.create({
  console: { flexDirection: "row", alignItems: "center", gap: 13, paddingHorizontal: 16, experimental_backgroundImage: "linear-gradient(180deg, #22505a, #12363b)", backgroundColor: deck.cab2, borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.16)" },
  open: { flexDirection: "row", alignItems: "center", gap: 12 },
  ring: { width: coverSize + 4, height: coverSize + 4, borderRadius: radius.md, borderWidth: 2, borderColor: "rgba(227,235,232,0.18)", backgroundColor: glass, overflow: "visible" },
  lit: { borderColor: lamp, shadowColor: lamp, shadowOpacity: 0.55, shadowRadius: 7, shadowOffset: { width: 0, height: 0 } },
  cover: { width: coverSize, borderRadius: 4 },
  strip: { flex: 1, minWidth: 0, borderRadius: 3, overflow: "hidden" },
  window: { flex: 1, height: 50, borderRadius: radius.md },
  dark: { backgroundColor: glass, borderWidth: 1, borderColor: insetLine },
  caption: { position: "absolute", maxWidth: 420, flexDirection: "row", alignItems: "center", gap: 16, paddingHorizontal: 18, paddingVertical: 10, borderRadius: radius.lg, backgroundColor: "#0d2a2e", borderWidth: 1, borderColor: insetLine, shadowColor: "#000", shadowOpacity: 0.5, shadowRadius: 16, shadowOffset: { width: 0, height: 8 } },
  typed: { fontFamily: font.num, fontSize: 38, lineHeight: 42, color: lamp },
});

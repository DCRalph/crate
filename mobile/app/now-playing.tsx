import { useState, type ReactNode } from "react";
import { useRouter } from "expo-router";
import { X } from "lucide-react-native";
import { FlatList, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type StyleProp, type ViewStyle } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";

import { GlassButton } from "@/components/glass";
import { Like } from "@/components/like";
import { CoverPool } from "@/components/light";
import { LitCover } from "@/components/lit-cover";
import { ScrollEdge } from "@/components/scroll-edge";
import { MixTable } from "@/components/mix-table";
import { MixView } from "@/components/mix-view";
import { showTrackMenu } from "@/components/track-menu";
import { Seek, Transport } from "@/components/transport";
import { Inset, Key, Lamp, Note, Segments } from "@/components/ui";
import { VisualView } from "@/components/visual-view";
import { GlassGround } from "@/components/window";
import { count, formatDuration } from "@/lib/format";
import { useLayout } from "@/lib/layout";
import { useCurrentTrack, usePlayer } from "@/lib/player";
import { useActiveServer } from "@/lib/servers";
import { useSettings, type Preferences } from "@/lib/settings";
import { deck, font, glassLine, GroundContext, label, lamp } from "@/lib/theme";

const modes = [
  { value: "detailed", label: "Detailed" },
  { value: "minimal", label: "Minimal" },
  { value: "visual", label: "Visual" },
  { value: "mix", label: "Mix" },
] as const satisfies { value: Preferences["nowPlaying"]; label: string }[];

/**
 * Now playing, as on the website, in four layouts that the keys at the top
 * switch between (and that are remembered):
 *  - Detailed: the cover lit in its own colours in the amber ring, the track's
 *    number and album, its name lettered large, the artist and the heart, the
 *    waveform in a window of glass, the keys with shuffle and repeat at their
 *    ends, then the queue. A long press on a row of the queue moves it up next
 *    or takes it out.
 *  - Minimal: the cover, the name, the waveform and three keys, centred.
 *    Nothing fades on a phone: the keys are always there to touch.
 *  - Visual: a visualiser over the whole of it, following the track.
 *  - Mix: both decks beat by beat and the mixer between them, as Automix
 *    works it, with what it does next.
 * Linked to another device, a line at the top says which, with the way out.
 * It is a sheet on the glass, and pulling it down closes it. On an iPad it
 * covers the whole window: Detailed has the queue beside the track, and Mix
 * a mixer big enough to use (`mix-table.tsx`).
 */
export default function NowPlaying() {
  const { isWide } = useLayout();
  // Over the whole window it is no longer inside the pane, which has nothing to keep clear of.
  return isWide ? (
    <SafeAreaProvider>
      <Layouts />
    </SafeAreaProvider>
  ) : (
    <Layouts />
  );
}

function Layouts() {
  const router = useRouter();
  const { isWide, corner } = useLayout();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const track = useCurrentTrack();
  const playing = usePlayer((state) => state.playing);
  const loading = usePlayer((state) => state.loading);
  const mode = useSettings((state) => state.nowPlaying);
  const link = usePlayer((state) => state.link);
  // Detailed scrolls under the bar, which is taller while linked.
  const [barHeight, setBarHeight] = useState(isWide ? insets.top + 58 : 58);

  const bar = (
    <View onLayout={({ nativeEvent }) => setBarHeight(nativeEvent.layout.height)}>
      <View style={[styles.bar, isWide && { paddingTop: insets.top + 10, paddingLeft: Math.max(20, corner), paddingRight: 20 }]}>
        <Segments name="Layout" options={modes} value={mode} onChange={(nowPlaying) => useSettings.getState().change({ nowPlaying })} />
        <GlassButton label="Close" icon={X} size={38} onPress={() => router.back()} />
      </View>
      {link ? (
        <Inset style={styles.linked}>
          <Lamp lit={playing} />
          <Text numberOfLines={1} style={[label, { flex: 1, fontSize: 11, color: deck.chrome }]}>
            Playing on {link.name}
          </Text>
          <Key small label="Unlink" name={`Unlink from ${link.name}`} onPress={usePlayer.getState().unlink} />
        </Inset>
      ) : null}
    </View>
  );

  if (!track) {
    return (
      <GroundContext value="glass">
        <View style={[styles.page, { padding: 20, paddingTop: 20 + (isWide ? insets.top : 0), gap: 12 }]}>
          <GlassGround />
          <Note>Nothing on the deck.</Note>
          <Key label="Close" onPress={() => router.back()} />
        </View>
      </GroundContext>
    );
  }

  const cover = { type: "album", id: track.albumId } as const;

  if (mode === "visual" || mode === "mix") {
    const View = mode === "visual" ? VisualView : isWide ? MixTable : MixView;
    return (
      <GroundContext value="glass">
        <GlassGround />
        <View track={track} bar={bar} />
      </GroundContext>
    );
  }

  if (mode === "minimal") {
    // As big as there is room for, leaving the name, the waveform and the keys on screen.
    const side = Math.min(width - 64, height - (isWide ? 440 : 400));
    return (
      <GroundContext value="glass">
        <View style={styles.page}>
          <GlassGround>
            <CoverPool cover={cover} at="player" x={width / 2} y={height * 0.4} rx={side * 1.32} ry={side * 1.5} strength={0.4} />
          </GlassGround>
          {bar}
          <View style={[styles.minimal, { paddingBottom: insets.bottom + 24 }]}>
            <LitCover cover={cover} lit={playing} at="player" style={{ width: side, marginBottom: 28 }} />
            <Text numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.7} style={[styles.title, { textAlign: "center", opacity: loading ? 0.55 : 1 }]}>
              {track.title}
            </Text>
            <Text numberOfLines={1} style={[styles.artist, { textAlign: "center" }]}>
              {track.artistName}
            </Text>
            <View style={[{ alignSelf: "stretch", marginVertical: 22 }, isWide && { alignSelf: "center", width: Math.min(width - 96, 720) }]}>
              <Seek track={track} bare />
            </View>
            <Transport />
          </View>
        </View>
      </GroundContext>
    );
  }

  // Never so tall on a short phone that the keys are pushed off the screen.
  const side = isWide ? Math.min(width * 0.5 - 56, height * 0.46) : Math.min(width - 40, height * 0.4);
  const about = (
    <>
      <LitCover cover={cover} lit={playing} at="player" style={{ width: side, marginBottom: 18 }} />
      <Text numberOfLines={1} style={[label, styles.kind]}>
        {[track.trackNumber ? `Track ${track.trackNumber}` : "", track.albumName].filter(Boolean).join(" · ")}
      </Text>
      <Text numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.7} style={[styles.title, { opacity: loading ? 0.55 : 1 }]}>
        {track.title}
      </Text>
      <View style={styles.byline}>
        <Text numberOfLines={1} style={[styles.artist, { flexShrink: 1 }]}>
          {track.artistName}
        </Text>
        <Like track={track} />
      </View>
      <View style={{ marginTop: 16, marginBottom: 14 }}>
        <Seek track={track} />
      </View>
      <Transport withModes />
    </>
  );

  return (
    <GroundContext value="glass">
      <View style={styles.page}>
        <GlassGround>
          <CoverPool cover={cover} at="player" x={(isWide ? 32 : 20) + side / 2} y={isWide && width > height ? height * 0.4 : barHeight + 23 + side / 2} rx={side * 1.32} ry={side * 1.5} strength={0.4} />
        </GlassGround>
        {isWide ? (
          <View style={{ flex: 1, flexDirection: "row" }}>
            <About under={barHeight} style={[width > height && { justifyContent: "center" }, { paddingBottom: insets.bottom + 24 }]}>
              {about}
            </About>
            <QueueList under={barHeight} />
          </View>
        ) : (
          <QueueList under={barHeight}>{about}</QueueList>
        )}
        <ScrollEdge style={styles.over}>{bar}</ScrollEdge>
      </View>
    </GroundContext>
  );
}

/** The track, on an iPad where the queue is beside it. It scrolls, when it must, behind the bar over its top (`under`), so that the cover's light reaches up behind that too, and over towards the queue. */
function About({ under, children, style }: { under: number; children: ReactNode; style: StyleProp<ViewStyle> }) {
  return (
    <View style={{ flex: 1 }}>
      <ScrollView style={{ overflow: "visible" }} contentContainerStyle={[styles.beside, { paddingTop: under + 24 }, style]}>
        {children}
      </ScrollView>
    </View>
  );
}

/** The whole queue, the track that is on lit, under whatever is put at its top. It scrolls behind the bar, as `About` does. */
function QueueList({ under, children }: { under: number; children?: ReactNode }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const server = useActiveServer();
  const queue = usePlayer((state) => state.queue);
  const index = usePlayer((state) => state.index);
  const playing = usePlayer((state) => state.playing);
  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={queue}
        keyExtractor={(item, position) => `${item.id}-${position}`}
        ListHeaderComponent={
          <View style={[styles.detailed, { paddingTop: under + 22 }]}>
            {children}
            <View style={[styles.queueHead, !children && { marginTop: 0 }]}>
              <Text style={[label, { color: deck.chrome, fontSize: 11.5 }]}>Queue</Text>
              <Text style={{ fontFamily: font.body, fontSize: 12.5, color: deck.chrome2 }}>{count(queue.length, "track")}</Text>
            </View>
          </View>
        }
        contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}
        renderItem={({ item, index: position }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Play ${item.title}`}
            onPress={() => usePlayer.getState().jump(position)}
            onLongPress={({ nativeEvent }) => server && showTrackMenu({ server, track: item, router, queuePosition: position, anchor: Number(nativeEvent.target) })}
            style={({ pressed }) => [styles.row, { backgroundColor: pressed ? "rgba(227,235,232,0.08)" : "transparent" }]}
          >
            <Lamp lit={position === index && playing} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ fontFamily: font.medium, fontSize: 14.5, color: position === index ? lamp : deck.chrome }}>
                {item.title}
              </Text>
              <Text numberOfLines={1} style={{ fontFamily: font.body, fontSize: 12.5, color: deck.chrome2 }}>
                {item.artistName}
              </Text>
            </View>
            <Text style={{ fontFamily: font.body, fontSize: 12.5, color: deck.chrome2, fontVariant: ["tabular-nums"] }}>{formatDuration(item.duration)}</Text>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  linked: { flexDirection: "row", alignItems: "center", gap: 9, marginHorizontal: 16, marginTop: 10, marginBottom: 2, paddingLeft: 12, paddingRight: 7, paddingVertical: 7 },
  bar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingTop: 16, paddingBottom: 0 },
  over: { position: "absolute", top: 0, left: 0, right: 0 },
  detailed: { paddingHorizontal: 20 },
  beside: { flexGrow: 1, paddingHorizontal: 32 },
  minimal: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 24 },
  kind: { color: deck.chrome2, fontSize: 11 },
  title: { fontFamily: font.num, fontSize: 40, lineHeight: 42, color: deck.chrome, textTransform: "uppercase", marginTop: 4 },
  artist: { fontFamily: font.body, fontSize: 18, color: deck.chrome2 },
  byline: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 4 },
  queueHead: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 22, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: glassLine },
  row: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 20, paddingVertical: 7 },
});

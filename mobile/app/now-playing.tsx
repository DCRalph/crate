import { useState, type ReactNode } from "react";
import { Stack, useRouter } from "expo-router";
import { Maximize2, Minimize2, X } from "lucide-react-native";
import { FlatList, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type StyleProp, type ViewStyle } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";

import { Fades } from "@/components/fades";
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
import { Picker, VisualView } from "@/components/visual-view";
import { GlassGround } from "@/components/window";
import type { Track } from "@/lib/api";
import { count, formatDuration } from "@/lib/format";
import { useFullScreen } from "@/lib/full-screen";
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
 *  - Visual: a visualiser over the whole of it, following the track.
 *  - Mix: both decks beat by beat and the mixer between them, as Automix
 *    works it, with what it does next.
 * Minimal and Visual have a key for full screen, where the rest of the keys go
 * away until the screen is touched (`full-screen.ts`), and an iPhone can be
 * turned on its side.
 * Linked to another device, a line at the top says which, with the way out.
 * It covers the whole window, and only its Close key closes it, so that
 * nothing is lost to a finger that slips. On an iPad Detailed has the queue
 * beside the track, and Mix a mixer big enough to use (`mix-table.tsx`).
 */
export default function NowPlaying() {
  // Over the whole window it is no longer inside the pages, and has the status bar to keep clear of itself.
  return (
    <SafeAreaProvider>
      <Layouts />
    </SafeAreaProvider>
  );
}

function Layouts() {
  const router = useRouter();
  const { isWide, isShort, corner } = useLayout();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const track = useCurrentTrack();
  const playing = usePlayer((state) => state.playing);
  const loading = usePlayer((state) => state.loading);
  const mode = useSettings((state) => state.nowPlaying);
  const link = usePlayer((state) => state.link);
  // Detailed scrolls under the bar, which is taller while linked.
  const [barHeight, setBarHeight] = useState(insets.top + 58);
  const canFill = mode === "minimal" || mode === "visual";
  const full = useFullScreen(canFill, playing);

  // In line with the layouts where they fit, which on an iPhone held upright is under them.
  const isOneRow = isWide || isShort;
  const above = (
    <>
      {mode === "visual" ? <Picker /> : null}
      <View style={{ flex: 1 }} />
      {canFill ? <GlassButton label={full.isFull ? "Leave full screen" : "Full screen"} icon={full.isFull ? Minimize2 : Maximize2} size={38} onPress={full.toggle} /> : null}
    </>
  );
  const bar = (
    <View onLayout={({ nativeEvent }) => setBarHeight(nativeEvent.layout.height)}>
      <View style={[styles.bar, { paddingTop: insets.top + (isOneRow ? 10 : 6) }, isWide && { paddingLeft: Math.max(20, corner), paddingRight: 20 }, isShort && { paddingLeft: insets.left, paddingRight: insets.right }]}>
        <Segments name="Layout" options={modes} value={mode} onChange={(nowPlaying) => useSettings.getState().change({ nowPlaying })} />
        {isOneRow ? above : null}
        <GlassButton label="Close" icon={X} size={38} onPress={() => router.back()} />
      </View>
      {canFill && !isOneRow ? <View style={[styles.bar, { paddingTop: 10 }]}>{above}</View> : null}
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
        <View style={[styles.page, { padding: 20, paddingTop: 20 + insets.top, gap: 12 }]}>
          <GlassGround />
          <Note>Nothing on the deck.</Note>
          <Key label="Close" onPress={() => router.back()} />
        </View>
      </GroundContext>
    );
  }

  const cover = { type: "album", id: track.albumId } as const;
  // In every layout, as one that left it out would keep what the last one asked for.
  const statusBar = <Stack.Screen options={{ statusBarHidden: full.isFull, statusBarAnimation: "fade", autoHideHomeIndicator: full.isFull }} />;

  if (mode === "mix") {
    const View = isWide ? MixTable : MixView;
    return (
      <GroundContext value="glass">
        {statusBar}
        <GlassGround />
        <View track={track} bar={bar} />
      </GroundContext>
    );
  }

  if (canFill) {
    return (
      <GroundContext value="glass">
        {statusBar}
        {/* Round everything, so that it is told of a touch on anything, and has those on nothing else to itself. */}
        <Pressable accessible={false} disabled={!full.isFull} onTouchStart={full.stir} onPress={full.tap} style={styles.page}>
          {mode === "visual" ? <VisualView track={track} bar={bar} isBare={full.isBare} /> : <Minimal track={track} bar={bar} isBare={full.isBare} />}
        </Pressable>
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
      {statusBar}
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

/** The cover, the name, the waveform and three keys. `isBare` leaves out the keys (`full-screen.ts`). On an iPhone on its side the cover is beside the rest. */
function Minimal({ track, bar, isBare }: { track: Track; bar: ReactNode; isBare: boolean }) {
  const { width, height, isWide, isShort } = useLayout();
  const insets = useSafeAreaInsets();
  const playing = usePlayer((state) => state.playing);
  const loading = usePlayer((state) => state.loading);
  const cover = { type: "album", id: track.albumId } as const;
  // As big as there is room for, leaving the name, the waveform and the keys on screen.
  const side = isShort ? height - 150 : Math.min(width - 64, height - (isWide ? 440 : 400));
  const align = isShort ? "left" : "center";
  return (
    <View style={styles.page}>
      <GlassGround>
        <CoverPool cover={cover} at="player" x={isShort ? insets.left + side / 2 : width / 2} y={height * (isShort ? 0.55 : 0.4)} rx={side * 1.32} ry={side * 1.5} strength={0.4} />
      </GlassGround>
      <Fades out={isBare} pointerEvents={isBare ? "none" : "auto"}>
        {bar}
      </Fades>
      <View style={[styles.minimal, { paddingBottom: insets.bottom + 24 }, isShort && { flexDirection: "row", gap: 36, paddingLeft: insets.left, paddingRight: insets.right, paddingBottom: insets.bottom }]}>
        <LitCover cover={cover} lit={playing} at="player" style={{ width: side, marginBottom: isShort ? 0 : 28 }} />
        <View style={isShort ? { flex: 1 } : { alignSelf: "stretch" }}>
          <Text numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.7} style={[styles.title, { textAlign: align, opacity: loading ? 0.55 : 1 }]}>
            {track.title}
          </Text>
          <Text numberOfLines={1} style={[styles.artist, { textAlign: align }]}>
            {track.artistName}
          </Text>
          <View style={[{ marginVertical: isShort ? 14 : 22 }, isWide && { alignSelf: "center", width: Math.min(width - 96, 720) }]}>
            <Seek track={track} bare />
          </View>
          <Fades out={isBare} pointerEvents={isBare ? "none" : "auto"} style={isShort && { alignSelf: "flex-start" }}>
            <Transport />
          </Fades>
        </View>
      </View>
    </View>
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
            onLongPress={({ nativeEvent }) => server && showTrackMenu({ server, track: item, router, queuePosition: position, inPlayer: true, anchor: Number(nativeEvent.target) })}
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
  bar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, paddingHorizontal: 16 },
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

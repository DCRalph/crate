import { useEffect, useRef, useState } from "react";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { useRouter } from "expo-router";
import { Maximize2 } from "lucide-react-native";
import { FlatList, Modal, Pressable, StyleSheet, Text, TVFocusGuideView, useTVEventHandler, View } from "react-native";

import { Fades } from "@/components/fades";
import { CoverPool } from "@/components/light";
import { Like } from "@/components/like";
import { LitCover } from "@/components/lit-cover";
import { MixTable } from "@/components/mix-table";
import { MovesAhead } from "@/components/moves-ahead";
import { Seek, Transport, TransportLine } from "@/components/transport";
import { Key, Lamp, Note, Segments } from "@/components/ui";
import { useVisual, useVisualiser } from "@/components/use-visual";
import VisualStage from "@/components/visual-stage.dom";
import { Picker } from "@/components/visual-view";
import { GlassGround } from "@/components/window";
import type { Track } from "@/lib/api";
import { count, formatDuration } from "@/lib/format";
import { margin, useLayout } from "@/lib/layout.tv";
import { useCurrentTrack, usePlayer } from "@/lib/player";
import { useSettings, type Preferences } from "@/lib/settings";
import { deck, font, glassLine, GroundContext, ink, ink2, label, lamp, radius } from "@/lib/theme";

const modes = [
  { value: "detailed", label: "Detailed" },
  { value: "minimal", label: "Minimal" },
  { value: "visual", label: "Visual" },
  { value: "mix", label: "Mix" },
] as const satisfies { value: Preferences["nowPlaying"]; label: string }[];

/** How long the remote is left alone before the keys fade from over a cover or a visualiser. */
const restMs = 6000;

/** Whether the remote has been left alone for a while. Anything done with it brings the keys back. */
function useResting() {
  const [isResting, setResting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stir = () => {
    setResting(false);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setResting(true), restMs);
  };
  useEffect(() => {
    timer.current = setTimeout(() => setResting(true), restMs);
    return () => clearTimeout(timer.current);
  }, []);
  // These two are told of whatever moved the focus.
  useTVEventHandler(({ eventType }) => eventType !== "focus" && eventType !== "blur" && stir());
  return isResting;
}

/**
 * The remote, in full screen: nothing on the screen for it to be on, so it
 * can't press by mistake what isn't seen. Left and right (`onStep`) go through
 * the visualisers. The middle and Back both bring the keys back (`onLeave`).
 * A modal, as Back is then its own: over a page it would close the page.
 */
function FullScreen({ onStep, onLeave }: { onStep?: (by: 1 | -1) => void; onLeave: () => void }) {
  useTVEventHandler(({ eventType }) => {
    if (eventType === "left") onStep?.(-1);
    if (eventType === "right") onStep?.(1);
  });
  return (
    <Modal transparent animationType="none" onRequestClose={onLeave}>
      <Pressable hasTVPreferredFocus accessibilityRole="button" accessibilityLabel="Leave full screen" tvParallaxProperties={{ enabled: false }} onPress={onLeave} style={{ flex: 1 }} />
    </Modal>
  );
}

/**
 * Now playing on a TV, over the whole screen, in the iPad's four layouts, which
 * the keys at the top switch between: Detailed with the queue beside the
 * track, Minimal, Visual, and Mix, where the mixer is watched and not worked.
 * Over Minimal's cover and the visualisers the keys fade once the remote is
 * put down, and any key on it brings them back. Full screen sends them away at
 * once, and until they are asked for. The TV stays awake while it shows music playing.
 */
export default function NowPlaying() {
  const router = useRouter();
  const track = useCurrentTrack();
  const playing = usePlayer((state) => state.playing);
  const mode = useSettings((state) => state.nowPlaying);
  useEffect(() => {
    if (!playing) return;
    void activateKeepAwakeAsync("now-playing");
    return () => void deactivateKeepAwake("now-playing");
  }, [playing]);

  const [isOpening, setOpening] = useState(true);
  const canFill = mode === "minimal" || mode === "visual";
  const [isFull, setFull] = useState(false);
  const { step } = useVisualiser();
  const isResting = useResting() && playing && canFill;
  const isBare = isResting || isFull;

  if (!track)
    return (
      <GroundContext value="glass">
        <GlassGround />
        <View style={{ padding: 60, gap: 16, alignItems: "flex-start" }}>
          <Note>Nothing on the deck.</Note>
          <Key first label="Close" onPress={() => router.back()} />
        </View>
      </GroundContext>
    );
  const Layout = { detailed: Detailed, minimal: Minimal, visual: Visual, mix: Mix }[mode];
  return (
    <GroundContext value="glass">
      <GlassGround />
      <Layout track={track} isBare={isBare} first={isOpening} />
      {/* As wide as the page, so Up finds the keys from anywhere below them. */}
      <TVFocusGuideView autoFocus style={styles.bar}>
        <Fades out={isBare}>
          <View style={{ flexDirection: "row", gap: 16 }}>
            <TVFocusGuideView autoFocus>
              <Segments
                name="Layout"
                options={modes}
                value={mode}
                onChange={(nowPlaying) => {
                  setOpening(false);
                  useSettings.getState().change({ nowPlaying });
                }}
              />
            </TVFocusGuideView>
            {mode === "visual" ? (
              <TVFocusGuideView autoFocus>
                <Picker />
              </TVFocusGuideView>
            ) : null}
            {canFill ? <Key icon={Maximize2} label="Full screen" onPress={() => setFull(true)} /> : null}
          </View>
        </Fades>
      </TVFocusGuideView>
      {isFull ? <FullScreen onStep={mode === "visual" ? step : undefined} onLeave={() => setFull(false)} /> : null}
    </GroundContext>
  );
}

/** `isBare` is while the keys are away. `first` puts the remote on Play, as the page opens. Going between layouts leaves it on the keys that do. */
type LayoutProps = { track: Track; isBare: boolean; first: boolean };

function Detailed({ track, first }: LayoutProps) {
  const playing = usePlayer((state) => state.playing);
  const loading = usePlayer((state) => state.loading);
  const { width, height } = useLayout();
  const cover = { type: "album", id: track.albumId } as const;
  const side = 270;
  return (
    <View style={{ flex: 1 }}>
      <CoverPool cover={cover} at="player" x={margin.x + side / 2} y={height * 0.36} rx={side * 1.5} ry={side * 1.6} strength={0.4} />
      <View style={styles.underBar} />
      <View style={styles.sides}>
        <View style={{ width: width * 0.46, justifyContent: "center" }}>
          <LitCover cover={cover} lit={playing} at="player" style={{ width: side, marginBottom: 16 }} />
          <Text numberOfLines={1} style={[label, styles.kind]}>
            {[track.trackNumber ? `Track ${track.trackNumber}` : "", track.albumName].filter(Boolean).join(" · ")}
          </Text>
          <Text numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.6} style={[styles.title, { opacity: loading ? 0.55 : 1 }]}>
            {track.title}
          </Text>
          {/* Each row a guide as wide as the column, so Up and Down pass through them one by one. */}
          <TVFocusGuideView autoFocus style={styles.byline}>
            <Text numberOfLines={1} style={[styles.artist, { flexShrink: 1 }]}>
              {track.artistName}
            </Text>
            <Like track={track} />
          </TVFocusGuideView>
          <TVFocusGuideView autoFocus>
            <Seek track={track} style={{ marginTop: 14, marginBottom: 14 }} />
          </TVFocusGuideView>
          <TVFocusGuideView autoFocus>
            <Transport withModes first={first} />
          </TVFocusGuideView>
        </View>
        <Queue />
      </View>
    </View>
  );
}

const rowHeight = 46;

/** The whole queue, opening at the track that is on. The one the remote is on is a strip of ivory. */
function Queue() {
  const queue = usePlayer((state) => state.queue);
  const index = usePlayer((state) => state.index);
  const playing = usePlayer((state) => state.playing);
  const list = useRef<FlatList<Track>>(null);
  // It follows the music. Moving about in it, the remote has it instead.
  const isIn = useRef(false);
  useEffect(() => {
    if (!isIn.current) list.current?.scrollToOffset({ offset: Math.max(0, index - 1) * rowHeight, animated: true });
  }, [index]);
  return (
    <TVFocusGuideView autoFocus style={{ flex: 1 }}>
      <View style={styles.queueHead}>
        <Text style={[label, { color: deck.chrome, fontSize: 12 }]}>Queue</Text>
        <Text style={{ fontFamily: font.body, fontSize: 13.5, color: deck.chrome2 }}>{count(queue.length, "track")}</Text>
      </View>
      <FlatList
        ref={list}
        data={queue}
        keyExtractor={(item, position) => `${item.id}-${position}`}
        getItemLayout={(_, position) => ({ length: rowHeight, offset: rowHeight * position, index: position })}
        initialScrollIndex={Math.max(0, index - 1)}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: margin.y }}
        renderItem={({ item, index: position }) => {
          const isOn = position === index;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Play ${item.title}`}
              tvParallaxProperties={{ enabled: false }}
              onFocus={() => (isIn.current = true)}
              onBlur={() => (isIn.current = false)}
              onPress={() => usePlayer.getState().jump(position)}
              style={({ focused }) => [styles.row, focused && { backgroundColor: deck.strip }]}
            >
              {({ focused }) => (
                <>
                  <Lamp lit={isOn && playing} on={focused ? "print" : "ground"} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={{ fontFamily: font.medium, fontSize: 15.5, lineHeight: 20, color: focused ? ink : isOn ? lamp : deck.chrome }}>
                      {item.title}
                    </Text>
                    <Text numberOfLines={1} style={{ fontFamily: font.body, fontSize: 12.5, lineHeight: 16, color: focused ? ink2 : deck.chrome2 }}>
                      {item.artistName}
                    </Text>
                  </View>
                  <Text style={{ fontFamily: font.body, fontSize: 14, color: focused ? ink2 : deck.chrome2, fontVariant: ["tabular-nums"] }}>{formatDuration(item.duration)}</Text>
                </>
              )}
            </Pressable>
          );
        }}
      />
    </TVFocusGuideView>
  );
}

/** The cover, the name, the waveform and three keys. Bare, only the cover, the name and the waveform are left. */
function Minimal({ track, isBare, first }: LayoutProps) {
  const playing = usePlayer((state) => state.playing);
  const loading = usePlayer((state) => state.loading);
  const { width, height } = useLayout();
  const cover = { type: "album", id: track.albumId } as const;
  const side = 300;
  return (
    <View style={{ flex: 1 }}>
      <CoverPool cover={cover} at="player" x={width / 2} y={height * 0.4} rx={side * 1.6} ry={side * 1.6} strength={0.4} />
      <View style={styles.underBar} />
      <View style={styles.minimal}>
        <LitCover cover={cover} lit={playing} at="player" style={{ width: side, marginBottom: 20 }} />
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={[styles.title, { textAlign: "center", opacity: loading ? 0.55 : 1 }]}>
          {track.title}
        </Text>
        <Text numberOfLines={1} style={[styles.artist, { textAlign: "center" }]}>
          {track.artistName}
        </Text>
        {/* As wide as the page, to be under the keys at the top left. */}
        <TVFocusGuideView autoFocus style={styles.seek}>
          <Seek track={track} bare style={{ width: 720 }} />
        </TVFocusGuideView>
        <Fades out={isBare}>
          <Transport first={first} />
        </Fades>
      </View>
    </View>
  );
}

/** A visualiser over the whole screen. Bare, that is all there is, but for what the mix does next as one nears. */
function Visual({ track, isBare, first }: LayoutProps) {
  const { stage, moves } = useVisual(track);
  return (
    <View style={{ flex: 1, backgroundColor: "#000" }}>
      <VisualStage {...stage} />
      <View style={{ flex: 1 }} />
      {moves ? (
        <View style={styles.moves}>
          <MovesAhead {...moves} />
        </View>
      ) : null}
      <Fades out={isBare}>
        <TransportLine track={track} bare first={first} style={styles.foot}>
          <View style={{ width: 300 }}>
            <Text numberOfLines={1} style={[styles.title, { fontSize: 30, lineHeight: 33 }]}>
              {track.title}
            </Text>
            <Text numberOfLines={1} style={[styles.artist, { fontSize: 15.5 }]}>
              {track.artistName}
            </Text>
          </View>
        </TransportLine>
      </Fades>
    </View>
  );
}

/** The iPad's mixer, watched and not worked. */
function Mix({ track }: LayoutProps) {
  return <MixTable track={track} bar={<View style={styles.underBar} />} />;
}

const barTop = margin.y + 4;
const styles = StyleSheet.create({
  bar: { position: "absolute", top: barTop, left: margin.x, right: margin.x },
  underBar: { height: barTop + 40 },
  sides: { flex: 1, flexDirection: "row", gap: 48, paddingHorizontal: margin.x },
  minimal: { flex: 1, alignItems: "center", justifyContent: "center", paddingBottom: margin.y + 6 },
  seek: { alignSelf: "stretch", alignItems: "center", marginVertical: 16 },
  kind: { color: deck.chrome2, fontSize: 11.5 },
  title: { fontFamily: font.num, fontSize: 42, lineHeight: 44, color: deck.chrome, textTransform: "uppercase", marginTop: 3 },
  artist: { fontFamily: font.body, fontSize: 19, color: deck.chrome2 },
  byline: { flexDirection: "row", alignItems: "center", gap: 14, marginTop: 2 },
  queueHead: { flexDirection: "row", alignItems: "center", gap: 10, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: glassLine },
  row: { height: rowHeight, flexDirection: "row", alignItems: "center", gap: 11, paddingHorizontal: 12, borderRadius: radius.md },
  moves: { marginHorizontal: margin.x, marginBottom: margin.y, paddingVertical: 10, paddingHorizontal: 14, width: 520, borderRadius: 6, backgroundColor: "rgba(0,0,0,0.8)" },
  foot: { gap: 24, paddingHorizontal: margin.x, paddingTop: 14, paddingBottom: margin.y + 4, backgroundColor: "rgba(0,0,0,0.8)" },
});

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "expo-router";
import { PanelRightClose } from "lucide-react-native";
import { FlatList, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { clock, momentOf } from "~/lib/automix/moment";
import type { Track } from "@/lib/api";
import { queueIsAt, queueScrolledTo, rowHeight, useDrag } from "@/lib/drag";
import { count, formatDuration } from "@/lib/format";
import { useLayout } from "@/lib/layout";
import { useMix } from "@/lib/mixer";
import { useCurrentTrack, usePlayer } from "@/lib/player";
import { useActiveServer } from "@/lib/servers";
import { useSettings, type Preferences } from "@/lib/settings";
import { deck, font, glass, glassLine, GroundContext, label, lamp } from "@/lib/theme";
import { Draggable } from "./drag";
import { Like } from "./like";
import { LitCover } from "./lit-cover";
import { DeckName, Lanes, useMixDesk } from "./mix-desk";
import { MixCount, SmallChannel } from "./mix-view";
import { GlassGround } from "./window";
import { Fade } from "./screen-header";
import { showTrackMenu } from "./track-menu";
import { RepeatSign, ShuffleSign } from "./transport";
import { Cover, Inset, Key, Lamp, Note, Plate, Segments } from "./ui";
import { GlassWindow } from "./window";

const choices = [
  { value: "queue", label: "Queue" },
  { value: "playing", label: "Playing" },
  { value: "mix", label: "Mix" },
] as const satisfies { value: Preferences["side"]; label: string }[];

/**
 * The column beside the page on an iPad: the queue, the track that is
 * playing, or the mix, as chosen at its top, where it can also be put away.
 * While something is being carried it is the queue, whatever it was, as that
 * is where most things are dropped; put away, it comes back over the page
 * until the finger lifts.
 */
export function Side() {
  const { side: width } = useLayout();
  const { top } = useSafeAreaInsets();
  const chosen = useSettings((state) => state.side);
  const isDragging = useDrag((state) => state.cargo !== null);
  const isCovered = usePathname() === "/now-playing";
  const track = useCurrentTrack();
  const change = useSettings.getState().change;
  if (chosen === "none" && !isDragging) return null;
  const shown = isDragging || chosen === "none" ? "queue" : chosen;

  return (
    <GroundContext value="glass">
      <GlassWindow style={[{ width, marginRight: 10, marginBottom: 10 }, chosen === "none" && [styles.floating, { top }]]}>
        <GlassGround />
        <View style={styles.head}>
          <Segments small name="Beside the page" options={choices} value={shown} onChange={(side) => change({ side })} />
          <View style={{ flex: 1 }} />
          <Key small tone="ghost" icon={PanelRightClose} iconSize={19} name="Put the queue away" onPress={() => change({ side: "none" })} />
        </View>
        {shown === "queue" ? <Queue /> : !track ? <Empty>Nothing on the deck.</Empty> : shown === "playing" ? <Playing track={track} /> : isCovered ? null : <SideMix track={track} />}
      </GlassWindow>
    </GroundContext>
  );
}

const Empty = ({ children }: { children: string }) => (
  <View style={{ padding: 14 }}>
    <Note>{children}</Note>
  </View>
);

/** When the next mix comes in, or its next change once it has, with both tempos. Touched, it opens the mix. */
function MixesIn() {
  const router = useRouter();
  const mix = useMix((state) => state.mix);
  const position = usePlayer((state) => state.position);
  if (!mix) return null;
  const { count: left } = momentOf(mix, position, null);
  const isWaiting = left.until === "start";
  const [from, to] = [mix.from.bpm, mix.to.bpm].map((bpm) => bpm && Math.round(bpm));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={isWaiting ? `Mixes into ${mix.to.title} in ${clock(left.beats * mix.plan.beat)}` : `Mixing into ${mix.to.title}`}
      onPress={() => {
        useSettings.getState().change({ nowPlaying: "mix" });
        router.push("/now-playing");
      }}
    >
      <Inset style={styles.mixes}>
        <Lamp lit={!isWaiting} />
        <Text style={[label, { fontSize: 10.5, color: deck.chrome }]}>{isWaiting ? "Mixes in" : left.until === "swap" ? "Swaps in" : "Mixing"}</Text>
        {left.until === "end" ? null : <Text style={styles.until}>{isWaiting ? clock(left.beats * mix.plan.beat) : left.beats}</Text>}
        <View style={{ flex: 1 }} />
        {from && to ? <Text style={styles.tempo}>{from === to ? from : `${from} → ${to}`}</Text> : null}
      </Inset>
    </Pressable>
  );
}

/** What is still to come. A row plays when touched; rested on, it comes away to go somewhere else in the queue, or shows its menu if it is let go where it was. */
function Queue() {
  const { isRoomy } = useLayout();
  const router = useRouter();
  const server = useActiveServer();
  const queue = usePlayer((state) => state.queue);
  const index = usePlayer((state) => state.index);
  const over = useDrag((state) => (state.over?.kind === "queue" ? state.over.at : null));
  const view = useRef<View>(null);
  const list = useRef<FlatList<Track>>(null);
  useEffect(() => queueIsAt({ view, list }), []);
  const next = queue.slice(index + 1);
  const { jump, move, removeAt } = usePlayer.getState();

  return (
    <>
      <View style={{ paddingHorizontal: 14, gap: 4 }}>
        <MixesIn />
        <View style={styles.heading}>
          <Text style={[label, { flex: 1, fontSize: 11, color: deck.chrome2 }]}>{next.length ? `Next up · ${count(next.length, "track")}` : "Next up"}</Text>
          {isRoomy ? null : (
            <View style={{ flexDirection: "row", marginRight: -8 }}>
              <ShuffleSign />
              <RepeatSign />
            </View>
          )}
        </View>
      </View>
      <View ref={view} collapsable={false} style={{ flex: 1 }}>
        <FlatList
          ref={list}
          data={next}
          keyExtractor={(track, at) => `${track.id}-${index + 1 + at}`}
          getItemLayout={(_, at) => ({ length: rowHeight, offset: rowHeight * at, index: at })}
          onScroll={({ nativeEvent }) => queueScrolledTo(nativeEvent.contentOffset.y)}
          scrollEventThrottle={16}
          extraData={over}
          contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 14 }}
          ListEmptyComponent={over === null ? <Note>{queue.length ? "Nothing after this one. Drag a track, an album or a playlist here." : "Nothing on the deck. Drag something here to play it."}</Note> : <View style={{ height: rowHeight }} />}
          renderItem={({ item: track, index: at }) => {
            const position = index + 1 + at;
            const actions = [
              { name: "up", label: "Move up", run: () => move(position, position - 1) },
              { name: "down", label: "Move down", run: () => move(position, position + 1) },
              { name: "remove", label: "Remove from the queue", run: () => removeAt(position) },
            ];
            return (
              <Draggable cargo={{ kind: "row", track, position }} onHeld={(anchor) => server && showTrackMenu({ server, track, router, queuePosition: position, anchor })}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Play ${track.title}, ${track.artistName}`}
                  accessibilityActions={actions.map(({ name, label }) => ({ name, label }))}
                  onAccessibilityAction={({ nativeEvent }) => actions.find(({ name }) => name === nativeEvent.actionName)?.run()}
                  onPress={() => jump(position)}
                  style={({ pressed }) => [styles.row, { backgroundColor: pressed ? "rgba(227,235,232,0.08)" : "transparent" }]}
                >
                  <Cover type="album" id={track.albumId} size={96} style={styles.cover} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={styles.title}>
                      {track.title}
                    </Text>
                    <Text numberOfLines={1} style={styles.by}>
                      {track.artistName}
                    </Text>
                  </View>
                  <Text style={styles.time}>{formatDuration(track.duration)}</Text>
                </Pressable>
              </Draggable>
            );
          }}
        />
        <Landing at={over} />
      </View>
    </>
  );
}

/** The line where what is carried would go in. Over the list, at a place worked out from how far it is scrolled. */
function Landing({ at }: { at: number | null }) {
  const offset = useDrag((state) => state.offset);
  if (at === null) return null;
  return <View pointerEvents="none" style={[styles.landing, { top: Math.max(0, at * rowHeight - offset - 1.5) }]} />;
}

/** The track that is playing, big, with what is known of it. Its keys are on the console. */
function Playing({ track }: { track: Track }) {
  const router = useRouter();
  const { side: width } = useLayout();
  const playing = usePlayer((state) => state.playing);
  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ padding: 18, gap: 4 }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Open Now playing" onPress={() => router.push("/now-playing")}>
          <LitCover cover={{ type: "album", id: track.albumId }} lit={playing} at="player" style={{ width: width - 46, marginBottom: 20 }} />
        </Pressable>
        <Text numberOfLines={2} style={[label, { fontSize: 11, lineHeight: 16, color: deck.chrome2 }]}>
          {[track.trackNumber ? `Track ${track.trackNumber}` : "", track.albumName].filter(Boolean).join(" · ")}
        </Text>
        <Text accessibilityRole="header" numberOfLines={3} style={styles.name}>
          {track.title}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Text numberOfLines={2} style={{ flex: 1, fontFamily: font.body, fontSize: 16.5, color: deck.chrome2 }}>
            {track.artistName}
          </Text>
          <Like track={track} />
        </View>
        <View style={{ flexDirection: "row", gap: 8, marginTop: 10 }}>
          {track.bpm ? <Plate>{Math.round(track.bpm)}</Plate> : null}
          {track.key ? <Plate>{track.key}</Plate> : null}
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 14 }}>
          <Key small label="Go to album" onPress={() => router.push(`/album/${track.albumId}`)} />
          <Key small label="Add to a playlist" onPress={() => router.push({ pathname: "/playlist/add", params: { trackId: String(track.id) } })} />
        </View>
      </ScrollView>
      {/* The cover's light ends here, softly, rather than being cut off under the keys. */}
      <Fade from={glass} style={{ top: 0, height: 18 }} />
    </View>
  );
}

/** The mix in a column: both decks moving past, how long until the next change, and the mixer to watch. Its own page has the one to use. */
function SideMix({ track }: { track: Track }) {
  const { decks, lanes, strips, count: until, message, action } = useMixDesk(track);
  return (
    <View style={{ flex: 1 }}>
      <DeckName {...decks[0]} style={styles.deckName} />
      <Lanes {...lanes} style={{ marginHorizontal: 14 }} />
      <DeckName {...decks[1]} style={styles.deckName} />
      <View style={styles.desk}>
        <MixCount count={until} message={message} action={action} style={{ flexDirection: "column", alignItems: "stretch" }} />
        <View style={{ flexDirection: "row" }}>
          <SmallChannel title={decks[0].track?.title} strip={strips[0]} />
        </View>
        <View style={{ height: 1, backgroundColor: deck.line }} />
        <View style={{ flexDirection: "row" }}>
          <SmallChannel title={decks[1].track?.title} strip={strips[1]} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  desk: { backgroundColor: deck.cab, borderTopWidth: 1, borderTopColor: glassLine, padding: 14, gap: 12 },
  // Over the page, under the status bar as the page is.
  floating: { position: "absolute", right: 0, bottom: 0, zIndex: 20, shadowColor: "#000", shadowOpacity: 0.6, shadowRadius: 24, shadowOffset: { width: -8, height: 0 } },
  head: { flexDirection: "row", alignItems: "center", paddingLeft: 14, paddingRight: 8, paddingTop: 14, paddingBottom: 12 },
  heading: { flexDirection: "row", alignItems: "center", minHeight: 34 },
  mixes: { flexDirection: "row", alignItems: "center", gap: 8, height: 38, paddingHorizontal: 11 },
  until: { fontFamily: font.num, fontSize: 20, lineHeight: 24, color: lamp },
  tempo: { fontFamily: font.semi, fontSize: 11, letterSpacing: 0.8, color: deck.chrome2 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, height: rowHeight, borderTopWidth: 1, borderTopColor: glassLine },
  cover: { width: 36, borderRadius: 3 },
  title: { fontFamily: font.medium, fontSize: 14, lineHeight: 18, color: deck.chrome },
  by: { fontFamily: font.body, fontSize: 12.5, lineHeight: 16, color: deck.chrome2 },
  time: { fontFamily: font.body, fontSize: 12.5, color: deck.chrome2, fontVariant: ["tabular-nums"] },
  landing: { position: "absolute", left: 10, right: 10, height: 3, borderRadius: 2, backgroundColor: lamp, shadowColor: lamp, shadowOpacity: 0.8, shadowRadius: 5, shadowOffset: { width: 0, height: 0 } },
  name: { fontFamily: font.num, fontSize: 30, lineHeight: 32, color: deck.chrome, textTransform: "uppercase" },
  deckName: { paddingHorizontal: 14 },
});

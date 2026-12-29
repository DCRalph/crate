import { memo, type ReactElement } from "react";
import { useQuery } from "@tanstack/react-query";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";

import { useTRPC, type Track } from "@/lib/api";
import { formatDuration, rowNumber } from "@/lib/format";
import { useCurrentTrack, usePlayer } from "@/lib/player";
import { useActiveServer } from "@/lib/servers";
import { deck, font, ink, ink2, label, lamp, usePalette } from "@/lib/theme";
import { Bars } from "../bars";
import { Card, Cover, Lamp } from "../ui";

/** Every row is as tall as the next, so that a long list knows where each is. */
const rowHeight = 46;
const waveWidth = 150;
const numberWidth = 34;
/** The most tracks the server is asked for the waveforms of at once. */
const mostWaves = 500;

type RowProps = { track: Track; index: number; isCurrent: boolean; playing: boolean; peaks?: number[] | null; showCover: boolean; plays?: number; first?: boolean; onPress: (index: number) => void };

/** A row of the card. The remote inks it in: pale letters on ink, as the chosen one of a row of keys is. */
const Row = memo(function Row({ track, index, isCurrent, playing, peaks, showCover, plays, first, onPress }: RowProps) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Play ${track.title}, ${track.artistName}`}
      tvParallaxProperties={{ enabled: false }}
      hasTVPreferredFocus={first}
      onPress={() => onPress(index)}
      style={({ focused, pressed }) => [styles.row, { borderTopWidth: index ? 1 : 0, borderTopColor: palette.stripLine, backgroundColor: focused ? (pressed ? "#3a372e" : ink) : isCurrent ? palette.strip2 : "transparent" }]}
    >
      {({ focused }) => {
        const [text, quiet] = focused ? [palette.strip, deck.chrome2] : [ink, ink2];
        return (
          <>
            <View style={styles.number}>
              <Lamp lit={isCurrent && playing} on={focused ? "ground" : "print"} />
              <Text style={{ fontFamily: font.num, fontSize: 16, color: isCurrent && focused ? lamp : isCurrent ? ink : quiet }}>{rowNumber(index)}</Text>
            </View>
            {showCover ? <Cover type="album" id={track.albumId} size={96} style={styles.cover} /> : null}
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ fontFamily: isCurrent ? font.semi : font.medium, fontSize: 15.5, lineHeight: 20, color: text }}>
                {track.title}
              </Text>
              <Text numberOfLines={1} style={{ fontFamily: font.body, fontSize: 12.5, lineHeight: 16, color: quiet }}>
                {track.artistName}
              </Text>
            </View>
            <View style={{ width: waveWidth, height: 26 }}>{peaks ? <Bars peaks={peaks} count={peaks.length} color={text} opacity={focused ? 0.8 : 0.4} /> : null}</View>
            {plays === undefined ? null : <Text style={[styles.figure, { width: 46, fontFamily: font.num, fontSize: 16, color: text }]}>{plays.toLocaleString()}</Text>}
            <Text style={[styles.figure, { color: quiet }]}>{formatDuration(track.duration)}</Text>
          </>
        );
      }}
    </Pressable>
  );
});

type TableProps = { tracks: Track[]; showCover?: boolean; plays?: Record<number, number>; from?: string };

/** What the rows of a list of tracks need, whichever way it is laid out. */
export function useRows({ tracks, showCover = false, plays, from }: TableProps) {
  const trpc = useTRPC();
  const server = useActiveServer();
  const current = useCurrentTrack();
  const playing = usePlayer((state) => state.playing);
  const waves = useQuery(trpc.library.trackRows.queryOptions({ trackIds: tracks.slice(0, mostWaves).map((track) => track.id) }, { enabled: tracks.length > 0, staleTime: Infinity })).data;
  const onPress = (index: number) => server && usePlayer.getState().play(server, tracks, index, from);
  return (track: Track, index: number): ReactElement => <Row key={`${track.id}-${index}`} track={track} index={index} isCurrent={current?.id === track.id} playing={playing} peaks={waves?.[track.id]?.peaks} showCover={showCover} plays={plays && (plays[track.id] ?? 0)} onPress={onPress} />;
}

/** The coral heading of a card of tracks. */
export function Heading({ plays = false }: { plays?: boolean }) {
  const palette = usePalette();
  return (
    <View style={[styles.head, { backgroundColor: palette.band }]}>
      <Text style={[label, styles.heading, { width: numberWidth }]}>No.</Text>
      <Text style={[label, styles.heading, { flex: 1 }]}>Title</Text>
      {plays ? <Text style={[label, styles.heading, { width: 60, textAlign: "right" }]}>Plays</Text> : null}
      <Text style={[label, styles.heading, { width: 44, textAlign: "right" }]}>Time</Text>
    </View>
  );
}

/**
 * A list of tracks on a TV, as the printed card the phone and the iPad have,
 * scrolling inside itself with its heading staying put, so a long one keeps
 * up with the remote. The one it is on is inked in; pressed, the list plays
 * from there.
 */
export function TrackTable(props: TableProps) {
  const row = useRows(props);
  return (
    <Card style={{ flexShrink: 1 }}>
      <Heading plays={!!props.plays} />
      <FlatList
        data={props.tracks}
        keyExtractor={(track, index) => `${track.id}-${index}`}
        getItemLayout={(_, index) => ({ length: rowHeight, offset: rowHeight * index, index })}
        showsVerticalScrollIndicator={false}
        initialNumToRender={12}
        renderItem={({ item, index }) => row(item, index)}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: 12, height: 30, paddingHorizontal: 14 },
  heading: { color: ink, fontSize: 11.5 },
  row: { height: rowHeight, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14 },
  number: { flexDirection: "row", alignItems: "center", gap: 7, width: numberWidth },
  cover: { width: 34, borderRadius: 3 },
  figure: { minWidth: 44, fontFamily: font.body, fontSize: 14, fontVariant: ["tabular-nums"], textAlign: "right" },
});

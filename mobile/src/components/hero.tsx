import type { ReactNode } from "react";
import { Pause, Play, Shuffle } from "lucide-react-native";
import { StyleSheet, Text, View } from "react-native";

import type { Track } from "@/lib/api";
import type { CoverOf } from "@/lib/halo";
import { useLayout } from "@/lib/layout";
import { usePlayer } from "@/lib/player";
import { useActiveServer } from "@/lib/servers";
import { deck, font, label, space } from "@/lib/theme";
import { CoverPool } from "./light";
import { LitCover } from "./lit-cover";
import { useHeaderSpace } from "./screen-header";
import { Key } from "./ui";

/** Whether a page this wide has room for the bigger cover and name. */
const isRoomy = (pane: number) => pane >= 460;
const coverWidth = (pane: number) => (isRoomy(pane) ? 168 : 128);

/**
 * The cover's strongest colour on the glass behind the top of an album or
 * playlist page, spreading from the cover right up behind the clock. It is
 * the first thing in the page's scroller and leaves with it.
 */
export function Backdrop({ cover }: { cover: CoverOf }) {
  const top = useHeaderSpace();
  const { pane } = useLayout();
  const half = coverWidth(pane) / 2;
  return <CoverPool cover={cover} at="page" x={space.lg + half} y={top + half} rx={half * 6.7} ry={half * 5.9} strength={0.42} />;
}

/**
 * The top of an album or playlist page, on the glass: the cover lit in its
 * own colours (in the amber ring while this is what is playing), what it is
 * in small capitals, its name lettered large, who it is by and its facts.
 * It is bigger where the page is wide enough. Under them the keys: Play (Pause while this is playing), Shuffle, and any
 * of the page's own (`children`).
 */
export function Hero({ cover, kind, title, by, facts, from, tracks, children }: { cover: CoverOf; kind: string; title: string; by?: string; facts: string[]; from: string; tracks: Track[]; children?: ReactNode }) {
  const mine = useIsOn(from);
  const { pane } = useLayout();
  const isBig = isRoomy(pane);

  return (
    <View style={{ gap: space.lg }}>
      <View style={styles.top}>
        <LitCover cover={cover} lit={mine} at="page" style={{ width: coverWidth(pane) }} />
        <View style={styles.words}>
          <Text style={[label, styles.kind]}>{kind}</Text>
          <Text accessibilityRole="header" numberOfLines={3} adjustsFontSizeToFit minimumFontScale={0.7} style={[styles.title, isBig && { fontSize: 46, lineHeight: 46 }]}>
            {title}
          </Text>
          {by ? (
            <Text numberOfLines={1} style={styles.by}>
              {by}
            </Text>
          ) : null}
          <Text numberOfLines={2} style={styles.facts}>
            {facts.join(" · ")}
          </Text>
        </View>
      </View>
      <View style={styles.keys}>
        <PlayKeys from={from} tracks={tracks} />
        {children}
      </View>
    </View>
  );
}

/** Whether what is playing was played from here. */
export function useIsOn(from: string) {
  const server = useActiveServer();
  return usePlayer((state) => state.from === from && state.serverId === server?.id && state.queue.length > 0);
}

/** The keys that play a list of tracks: Play, which is Pause while it is what is playing, and Shuffle. */
export function PlayKeys({ from, tracks }: { from: string; tracks: Track[] }) {
  const server = useActiveServer();
  const mine = useIsOn(from);
  const sounding = usePlayer((state) => state.playing) && mine;
  const { play, toggle, toggleShuffle } = usePlayer.getState();
  return (
    <>
      <Key first tone="brand" icon={sounding ? Pause : Play} fill label={sounding ? "Pause" : "Play"} disabled={!tracks.length} onPress={() => (mine ? toggle() : server && play(server, tracks, 0, from))} />
      <Key
        icon={Shuffle}
        name="Shuffle"
        disabled={tracks.length < 2}
        onPress={() => {
          if (!server) return;
          // Any track first, then the rest mixed after it.
          play(server, tracks, Math.floor(Math.random() * tracks.length), from);
          toggleShuffle();
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: "row", alignItems: "flex-end", gap: 16 },
  words: { flex: 1, minWidth: 0, gap: 3 },
  kind: { color: deck.chrome2, fontSize: 10.5 },
  title: { fontFamily: font.num, fontSize: 32, lineHeight: 32, color: deck.chrome, textTransform: "uppercase", marginTop: 2 },
  by: { fontFamily: font.medium, fontSize: 15, color: deck.chrome },
  facts: { fontFamily: font.body, fontSize: 12.5, color: deck.chrome2 },
  keys: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});

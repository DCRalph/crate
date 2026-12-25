import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react-native";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { cuesOf } from "~/lib/automix/cues";
import { comingUp, type MoveAhead } from "~/lib/automix/moment";
import { visualisers } from "~/lib/visualisers";
import { MovesAhead } from "@/components/moves-ahead";
import { Seek, Transport } from "@/components/transport";
import { Inset } from "@/components/ui";
import { useWhileOpen } from "@/components/use-while-open";
import VisualStage, { type VisualFeed } from "@/components/visual-stage.dom";
import { useTRPC, type Track } from "@/lib/api";
import { useLayout } from "@/lib/layout";
import { look, useMix } from "@/lib/mixer";
import { hearDecks, positionNow, usePlayer } from "@/lib/player";
import { useSettings } from "@/lib/settings";
import { deck, font, label } from "@/lib/theme";

/** The choice of visualiser, stepped through one way or the other. */
function Picker() {
  const chosen = useSettings((state) => state.visualiser);
  const at = Math.max(0, visualisers.findIndex(({ id }) => id === chosen));
  const step = (by: number) => useSettings.getState().change({ visualiser: visualisers[(at + by + visualisers.length) % visualisers.length]!.id });
  return (
    <Inset style={styles.picker}>
      <Pressable accessibilityRole="button" accessibilityLabel="Previous visualiser" hitSlop={8} onPress={() => step(-1)} style={styles.step}>
        <ChevronLeft size={17} color={deck.chrome2} />
      </Pressable>
      <Text accessibilityLiveRegion="polite" numberOfLines={1} style={[label, styles.picked]}>
        {visualisers[at]!.name}
      </Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Next visualiser" hitSlop={8} onPress={() => step(1)} style={styles.step}>
        <ChevronRight size={17} color={deck.chrome2} />
      </Pressable>
    </Inset>
  );
}

/**
 * Now playing's Visual: a visualiser over the whole of it, following the
 * track's structure and its sound, with what the mix does next over it as one
 * nears. Drawn by a page of its own (`visual-stage.dom.tsx`), which is told
 * where the track is and given its sound while the app is in front.
 */
export function VisualView({ track, bar }: { track: Track; bar: ReactNode }) {
  const trpc = useTRPC();
  const insets = useSafeAreaInsets();
  const { isWide } = useLayout();
  const visualiser = useSettings((state) => state.visualiser);
  const automix = useSettings((state) => state.automix);
  const playing = usePlayer((state) => state.playing && !state.loading);
  const position = usePlayer((state) => state.position);
  const isLinked = usePlayer((state) => state.link !== null);
  const mix = useMix((state) => state.mix);
  const partner = mix && (mix.swapped ? mix.from : mix.to);
  const structure = useQuery(trpc.library.structure.queryOptions({ trackId: track.id }, { staleTime: Infinity })).data ?? null;
  const partnerStructure = useQuery(trpc.library.structure.queryOptions({ trackId: partner?.id ?? 0 }, { enabled: partner !== null, staleTime: Infinity })).data ?? null;
  const onStage = useMemo(() => ({ structure, duration: track.duration }), [structure, track.duration]);
  // The desk can be a moment behind the track that is playing.
  const isMixing = mix !== null && (mix.swapped ? mix.to : mix.from).id === track.id;
  const mixing = useMemo(
    () => (isMixing && mix && partner ? { state: { plan: mix.plan, swapped: mix.swapped }, other: { structure: partnerStructure, duration: partner.duration } } : null),
    [isMixing, mix, partner, partnerStructure],
  );
  const cues = useMemo(() => (mix ? cuesOf(mix.plan) : []), [mix]);
  const [moves, setMoves] = useState<MoveAhead[]>([]);
  const stage = useRef<VisualFeed>(null);

  // The sound, and with it where the track is. It is stopped while the app is away.
  useEffect(() => {
    if (!playing || isLinked) return;
    let stop: (() => void) | undefined;
    const set = (state: string) => {
      stop?.();
      stop = state === "active" ? hearDecks((sound, rate) => stage.current?.feed?.(positionNow(), speedNow(), sound, rate, 1 / Math.max(0.05, usePlayer.getState().volume))) : undefined;
    };
    set(AppState.currentState);
    const listener = AppState.addEventListener("change", set);
    return () => {
      stop?.();
      listener.remove();
    };
  }, [playing, isLinked, automix]);

  useWhileOpen(
    () => {
      const now = positionNow();
      if (!playing || isLinked) stage.current?.feed?.(now, playing ? 1 : 0, null, 44100, 1);
      const next = isMixing && mix ? comingUp(mix, cues, now) : [];
      setMoves((last) => (JSON.stringify(last) === JSON.stringify(next) ? last : next));
    },
    100,
    playing,
    // Paused, a point moved to is drawn once.
    playing ? track.id : position,
  );

  return (
    <View style={{ flex: 1, backgroundColor: "#000" }}>
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <VisualStage ref={stage} visualiser={visualiser} track={onStage} mix={mixing} playing={playing} dom={{ style: { flex: 1 }, scrollEnabled: false }} />
      </View>
      {bar}
      <View style={{ alignSelf: "flex-start", marginLeft: isWide ? 20 : 16, marginTop: 10 }}>
        <Picker />
      </View>
      <View style={{ flex: 1 }} pointerEvents="none" />
      {mix && moves.length ? (
        <View style={styles.moves}>
          <MovesAhead moves={moves} titles={{ out: mix.from.title, into: mix.to.title }} />
        </View>
      ) : null}
      <View style={[styles.foot, { paddingBottom: insets.bottom + 14 }]}>
        <Text numberOfLines={1} style={styles.title}>
          {track.title}
        </Text>
        <Text numberOfLines={1} style={styles.artist}>
          {track.artistName}
        </Text>
        <View style={{ marginVertical: 10 }}>
          <Seek track={track} bare />
        </View>
        <Transport />
      </View>
    </View>
  );
}

/** How fast the current track plays: not quite its own speed around a mix. */
const speedNow = () => look()?.[useMix.getState().live].speed ?? 1;

const styles = StyleSheet.create({
  picker: { flexDirection: "row", alignItems: "center", padding: 3 },
  step: { width: 30, height: 28, alignItems: "center", justifyContent: "center" },
  picked: { width: 108, textAlign: "center", fontSize: 11, color: deck.chrome },
  moves: { marginHorizontal: 12, marginBottom: 10, padding: 10, borderRadius: 6, backgroundColor: "rgba(0,0,0,0.8)" },
  foot: { paddingHorizontal: 20, paddingTop: 14, backgroundColor: "rgba(0,0,0,0.8)" },
  title: { fontFamily: font.num, fontSize: 28, lineHeight: 30, color: deck.chrome, textTransform: "uppercase" },
  artist: { fontFamily: font.body, fontSize: 15, color: deck.chrome2 },
});

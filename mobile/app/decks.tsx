import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { AudioLines, Laptop, Pause, Play, SkipBack, SkipForward, Smartphone, X } from "lucide-react-native";
import { Alert, PanResponder, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { GlassButton } from "@/components/glass";
import { Cover, Inset, Key, Lamp, Note, Strip } from "@/components/ui";
import { Waveform } from "@/components/waveform";
import { useTRPC } from "@/lib/api";
import { useRack } from "@/lib/decks";
import { device } from "@/lib/layout";
import { positionNow, useCurrentTrack, usePlayer } from "@/lib/player";
import { useActiveServer } from "@/lib/servers";
import { useSettings } from "@/lib/settings";
import { deck as cabinet, font, GroundContext, insetLine, label, lamp, radius } from "@/lib/theme";
import type { RackDeck } from "~/lib/deck-link";

/**
 * The decks of the person's other devices, as on the website: each a small
 * console of its own that shows what is on there and controls it, with a key
 * to bring its music to this phone. A sheet on the night cabinet.
 */
export default function Decks() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { decks, at } = useRack();
  const shares = useSettings((state) => state.syncQueue);
  const volume = usePlayer((state) => (state.link ? 1 : state.volume));
  return (
    <GroundContext value="glass">
      <View style={styles.page}>
        <View style={styles.bar}>
          <Text accessibilityRole="header" style={styles.title}>
            Decks
          </Text>
          <GlassButton label="Close" icon={X} size={38} onPress={() => router.back()} />
        </View>
        <ScrollView contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: insets.bottom + 16, gap: 10 }}>
          {volume < 1 ? (
            <View style={[styles.deck, styles.row]}>
              <Smartphone size={15} color={cabinet.chrome2} />
              <Text style={[styles.word, { color: cabinet.chrome }]}>This {device} was turned down to {Math.round(volume * 100)}%</Text>
              <Key small label="Full volume" onPress={() => usePlayer.getState().setVolume(1)} />
            </View>
          ) : null}
          {decks?.map((deck) => <Deck key={deck.id} deck={deck} at={at} />)}
          {!shares ? (
            <Note>Turn on Share the queue between devices, in Settings, to see and control your other devices here.</Note>
          ) : decks?.length === 0 ? (
            <Note>Nothing else is on. Open Crate in a browser or on another device, or play something in a music app, and its deck shows up here.</Note>
          ) : decks === null && at ? (
            <Note>Can&apos;t reach the server. Trying again.</Note>
          ) : null}
        </ScrollView>
      </View>
    </GroundContext>
  );
}

/** How far into its track a deck is now, in seconds: where it was at `at`, moved on while it plays. */
function useDeckTime({ positionMs, durationMs, playing, controls }: RackDeck, at: number) {
  const [now, setNow] = useState(at);
  const moves = playing && positionMs !== null && !controls?.loading;
  useEffect(() => {
    if (!moves) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [moves, at]);
  return Math.min((positionMs ?? 0) + (moves ? Math.max(now - at, 0) : 0), durationMs) / 1000;
}

const icons = { browser: Laptop, phone: Smartphone, app: AudioLines };

/**
 * One device's deck. Play here moves its music to this phone at the same
 * second and stops it there; Play there does the reverse. Link leaves the
 * music there and makes everything done on this phone happen on that device. A Subsonic app
 * can't be told anything, so its deck can only be picked up from, as can a
 * phone whose app has gone to sleep.
 */
function Deck({ deck, at }: { deck: RackDeck; at: number }) {
  const trpc = useTRPC();
  const server = useActiveServer();
  const { controls, track, playing, name, linkedTo } = deck;
  const linked = usePlayer((state) => state.link?.id === deck.id);
  const time = useDeckTime(deck, at);
  const here = useCurrentTrack();
  const failed = (error: { message: string }) => Alert.alert("That didn't work", error.message);
  const send = useMutation(trpc.decks.send.mutationOptions({ onError: failed }));
  const pickUp = useMutation(
    trpc.decks.pickUp.mutationOptions({
      onError: failed,
      onSuccess: ({ tracks, index, positionMs }) => {
        // Its music comes here, so this phone stops being its remote.
        if (linked) usePlayer.getState().unlink();
        if (server) usePlayer.getState().takeOn(server, tracks, index, positionMs / 1000, true);
      },
    }),
  );
  const tell = (command: Parameters<typeof send.mutate>[0]["command"]) => send.mutate({ id: deck.id, command });
  const playThere = () => {
    const { queue, index } = usePlayer.getState();
    send.mutate(
      { id: deck.id, command: { type: "load", trackIds: queue.map((item) => item.id), index, positionMs: Math.round(positionNow() * 1000), playing: true } },
      { onSuccess: () => usePlayer.getState().playing && usePlayer.getState().toggle() },
    );
  };
  const link = () => {
    if (!server) return;
    const player = usePlayer.getState();
    // What plays there is left alone. With nothing playing there, what is on here goes along.
    player.linkTo({ id: deck.id, name, serverId: server.id }, !!here && player.serverId === server.id && !playing && (player.playing || !track));
  };
  const Icon = /iPhone|iPad|Android/.test(name) ? Smartphone : icons[deck.kind];

  return (
    <View style={styles.deck}>
      <View style={styles.head}>
        <Icon size={14} color={cabinet.chrome2} />
        <Text numberOfLines={1} style={[label, { flex: 1, fontSize: 11, color: cabinet.chrome }]}>
          {name}
        </Text>
        <Lamp lit={playing} />
      </View>
      {track ? (
        <>
          <View style={styles.row}>
            <Cover type="album" id={track.albumId} size={160} style={styles.cover} />
            <Strip title={track.title} band={track.artistName} style={styles.strip} />
          </View>
          <Inset style={styles.wave}>
            <View pointerEvents={controls ? "auto" : "none"} style={{ flexDirection: "row" }}>
              <Waveform trackId={track.id} position={time} duration={deck.durationMs / 1000} color={cabinet.chrome} lit={playing ? lamp : cabinet.chrome} height={28} onSeek={(seconds) => tell({ type: "seek", positionMs: Math.round(seconds * 1000) })} />
            </View>
          </Inset>
        </>
      ) : null}
      {controls && track ? (
        <View style={styles.row}>
          <Key icon={SkipBack} fill name={`Previous on ${name}`} onPress={() => tell({ type: "previous" })} style={styles.key} />
          <Key tone="brand" icon={playing ? Pause : Play} fill name={`${playing ? "Pause" : "Play"} ${name}`} onPress={() => tell({ type: playing ? "pause" : "play" })} style={[styles.key, { width: 52 }]} />
          <Key icon={SkipForward} fill name={`Next on ${name}`} disabled={!controls.canSkip} onPress={() => tell({ type: "next" })} style={styles.key} />
          <Fader name={name} volume={controls.volume} onChange={(volume) => tell({ type: "volume", volume })} />
        </View>
      ) : null}
      <View style={[styles.row, { justifyContent: "flex-end" }]}>
        {controls && track ? null : <Text style={[styles.word, { flex: 1 }]}>{linkedTo ? `Linked to ${linkedTo.name ?? `this ${device}`}` : track ? (deck.kind === "phone" ? "Asleep" : deck.positionMs === null ? "Track only" : "Position only") : "Nothing on the deck"}</Text>}
        {controls ? <Key small label={linked ? "Unlink" : "Link"} name={linked ? `Unlink from ${name}` : `Link to ${name}`} onPress={linked ? usePlayer.getState().unlink : link} /> : null}
        {controls && here && !linked ? <Key small label="Play there" name={`Play ${here.title} on ${name}`} disabled={send.isPending} onPress={playThere} /> : null}
        {track ? <Key small label={deck.kind === "app" ? "Pick up" : "Play here"} name={`${track.title} from ${name}, on this ${device}`} disabled={pickUp.isPending} onPress={() => pickUp.mutate({ id: deck.id })} /> : null}
      </View>
      {controls?.blocked ? <Text style={styles.word}>That browser wants a click on its own page before it will play.</Text> : null}
    </View>
  );
}

/** The most often a fader being dragged tells the other device, in milliseconds. */
const faderEvery = 150;

/** A deck's volume. A finger along it moves it, and it stays where it was put until the device has had time to say. */
function Fader({ name, volume, onChange }: { name: string; volume: number; onChange: (volume: number) => void }) {
  const [held, setHeld] = useState<number | null>(null);
  const width = useRef(1);
  const latest = useRef(onChange);
  const waiting = useRef<ReturnType<typeof setTimeout>>(undefined);
  const release = useRef<ReturnType<typeof setTimeout>>(undefined);
  const to = useRef(volume);
  useEffect(() => {
    latest.current = onChange;
  });
  useEffect(
    () => () => {
      clearTimeout(waiting.current);
      clearTimeout(release.current);
    },
    [],
  );
  const { move, responder } = useMemo(() => {
    const move = (value: number) => {
      to.current = Math.round(Math.min(1, Math.max(0, value)) * 50) / 50;
      setHeld(to.current);
      waiting.current ??= setTimeout(() => {
        waiting.current = undefined;
        latest.current(to.current);
      }, faderEvery);
      clearTimeout(release.current);
      release.current = setTimeout(() => setHeld(null), 1000);
    };
    const follow = (event: { nativeEvent: { locationX: number } }) => move(event.nativeEvent.locationX / width.current);
    // Kept once it has the touch, so the sheet doesn't scroll or close under a finger on it.
    const responder = PanResponder.create({ onStartShouldSetPanResponder: () => true, onMoveShouldSetPanResponder: () => true, onPanResponderTerminationRequest: () => false, onPanResponderGrant: follow, onPanResponderMove: follow });
    return { move, responder };
  }, []);
  const shown = held ?? volume;
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={`Volume on ${name}`}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(shown * 100) }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={({ nativeEvent }) => move(shown + (nativeEvent.actionName === "increment" ? 0.1 : -0.1))}
      onLayout={(event) => (width.current = Math.max(event.nativeEvent.layout.width, 1))}
      style={styles.fader}
      {...responder.panHandlers}
    >
      <View pointerEvents="none" style={styles.groove}>
        <View style={[styles.level, { width: `${shown * 100}%` }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: cabinet.cab },
  bar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingTop: 16, paddingBottom: 14 },
  title: { fontFamily: font.title, fontSize: 30, color: cabinet.chrome, textTransform: "uppercase" },
  deck: { backgroundColor: cabinet.cab3, borderRadius: radius.lg, borderTopWidth: 1, borderTopColor: insetLine, padding: 11, gap: 9 },
  head: { flexDirection: "row", alignItems: "center", gap: 7 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  cover: { width: 44, borderRadius: 3 },
  strip: { flex: 1, minWidth: 0, borderRadius: 3, overflow: "hidden" },
  wave: { paddingHorizontal: 9, paddingVertical: 3 },
  key: { width: 42, height: 38, paddingHorizontal: 0 },
  word: { flexShrink: 1, fontFamily: font.body, fontSize: 13, color: cabinet.chrome2 },
  fader: { flex: 1, height: 38, justifyContent: "center", marginLeft: 6 },
  groove: { height: 5, borderRadius: 3, backgroundColor: "#071a1d", overflow: "hidden" },
  level: { height: 5, borderRadius: 3, backgroundColor: cabinet.chrome },
});

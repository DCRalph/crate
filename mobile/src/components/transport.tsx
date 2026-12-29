import { Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, type LucideIcon } from "lucide-react-native";
import { useState, type ReactNode, type Ref } from "react";
import { StyleSheet, Text, TVFocusGuideView, View, type StyleProp, type ViewStyle } from "react-native";

import { Press } from "@/components/press";
import { Inset, Key } from "@/components/ui";
import { Waveform } from "@/components/waveform";
import type { Track } from "@/lib/api";
import { formatDuration } from "@/lib/format";
import { useMix } from "@/lib/mixer";
import { usePlayer, type Repeat as RepeatMode } from "@/lib/player";
import { deck, font, lamp } from "@/lib/theme";

/** A sign that is either on or off: shuffle, repeat. On is the lamp's amber. */
export function Mode({ icon: Icon, name, on, onPress }: { icon: LucideIcon; name: string; on: boolean; onPress: () => void }) {
  return (
    <Press accessibilityRole="button" accessibilityLabel={name} accessibilityState={{ selected: on }} hitSlop={10} onPress={onPress} style={({ pressed }) => [styles.mode, { opacity: pressed ? 0.6 : 1 }]}>
      <Icon size={20} color={on ? lamp : deck.chrome2} />
    </Press>
  );
}

/** Repeat goes round: off, the whole queue, the one track. */
const afterRepeat: Record<RepeatMode, RepeatMode> = { off: "all", all: "one", one: "off" };
const repeatNames: Record<RepeatMode, string> = { off: "Repeat, off", all: "Repeat, the queue", one: "Repeat, this track" };

export function ShuffleSign() {
  const isShuffled = usePlayer((state) => state.unshuffled !== null);
  return <Mode icon={Shuffle} name="Shuffle" on={isShuffled} onPress={usePlayer.getState().toggleShuffle} />;
}
export function RepeatSign() {
  const repeat = usePlayer((state) => state.repeat);
  return <Mode icon={repeat === "one" ? Repeat1 : Repeat} name={repeatNames[repeat]} on={repeat !== "off"} onPress={() => usePlayer.getState().setRepeat(afterRepeat[repeat])} />;
}

/** Next. It is lit while Automix finds its way out of the track, and pressed again it doesn't wait. */
export function NextKey({ iconSize, style }: { iconSize?: number; style?: StyleProp<ViewStyle> }) {
  const canNext = usePlayer((state) => state.index < state.queue.length - 1 || (state.repeat === "all" && state.queue.length > 1));
  const skipping = useMix((state) => state.skipping);
  return <Key icon={SkipForward} fill name={skipping ? "Skip now" : "Next"} lit={skipping} iconSize={iconSize} disabled={!canNext} onPress={usePlayer.getState().next} style={style} />;
}

/** Previous, the coral Play key and Next, as keys: big on a page of their own, or `small` in a line with other things. Detailed puts shuffle and repeat at its ends. On a TV the remote starts on Play if it is `first`. */
export function Transport({ withModes = false, small = false, first, play }: { withModes?: boolean; small?: boolean; first?: boolean; play?: Ref<View> }) {
  const playing = usePlayer((state) => state.playing);
  const { toggle, previous } = usePlayer.getState();
  if (small) {
    return (
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Key icon={SkipBack} fill name="Previous" onPress={previous} style={styles.smallSide} />
        <Key ref={play} tone="brand" icon={playing ? Pause : Play} fill first={first} name={playing ? "Pause" : "Play"} iconSize={20} onPress={toggle} style={styles.smallPlay} />
        <NextKey style={styles.smallSide} />
      </View>
    );
  }
  return (
    <View style={[styles.transport, !withModes && { justifyContent: "center", gap: 18 }]}>
      {withModes ? <ShuffleSign /> : null}
      <Key icon={SkipBack} fill name="Previous" iconSize={20} onPress={previous} style={styles.side} />
      <Key ref={play} tone="brand" icon={playing ? Pause : Play} fill first={first} name={playing ? "Pause" : "Play"} iconSize={26} onPress={toggle} style={styles.play} />
      <NextKey iconSize={20} style={styles.side} />
      {withModes ? <RepeatSign /> : null}
    </View>
  );
}

/** Where the track is, as its waveform with the time either side, `lit` where it has been played. A finger along it moves through the track, unless it is only to be read (`still`). `at` is where it is being moved to by something else, meanwhile. */
export function Seek({ track, bare = false, still = false, lit, at, style }: { track: Track; bare?: boolean; still?: boolean; lit?: string; at?: number | null; style?: StyleProp<ViewStyle> }) {
  const played = usePlayer((state) => state.position);
  const position = at ?? played;
  const duration = usePlayer((state) => state.duration);
  const row = (
    <>
      <Text numberOfLines={1} style={styles.time}>{formatDuration(position)}</Text>
      <Waveform trackId={track.id} position={position} duration={duration} color={deck.chrome} lit={lit} height={bare ? 44 : 36} onSeek={still ? undefined : usePlayer.getState().seek} />
      <Text numberOfLines={1} style={[styles.time, { textAlign: "right" }]}>{formatDuration(duration)}</Text>
    </>
  );
  return bare ? <View style={[styles.seek, style]}>{row}</View> : <Inset style={[styles.seek, styles.inset, style]}>{row}</Inset>;
}

/**
 * The small keys with the waveform beside them, in one line, after any `children`. A TV's remote
 * always comes in on Play: the waveform keeps left and right for itself, so
 * the keys are got back to by going up and down again.
 */
export function TransportLine({ first, style, children, ...seek }: Parameters<typeof Seek>[0] & { first?: boolean; children?: ReactNode }) {
  const [play, setPlay] = useState<View | null>(null);
  return (
    <TVFocusGuideView destinations={play ? [play] : undefined} style={[styles.line, style]}>
      {children}
      <Transport small first={first} play={setPlay} />
      <Seek {...seek} style={styles.along} />
    </TVFocusGuideView>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", alignItems: "center", gap: 16 },
  along: { flex: 1, height: 50 },
  seek: { flexDirection: "row", alignItems: "center", gap: 8 },
  inset: { paddingHorizontal: 10, paddingVertical: 6 },
  time: { fontFamily: font.body, fontSize: 12, color: deck.chrome2, minWidth: 34, fontVariant: ["tabular-nums"] },
  transport: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  mode: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  side: { width: 56, height: 46, paddingHorizontal: 0 },
  play: { width: 86, height: 58, paddingHorizontal: 0 },
  smallSide: { width: 42, height: 38, paddingHorizontal: 0 },
  smallPlay: { width: 54, height: 38, paddingHorizontal: 0 },
});

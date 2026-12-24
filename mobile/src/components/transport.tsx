import { Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, type LucideIcon } from "lucide-react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Inset, Key } from "@/components/ui";
import { Waveform } from "@/components/waveform";
import type { Track } from "@/lib/api";
import { formatDuration } from "@/lib/format";
import { usePlayer, type Repeat as RepeatMode } from "@/lib/player";
import { deck, font, lamp } from "@/lib/theme";

/** A sign at the edge of the transport that is either on or off: shuffle, repeat. On is the lamp's amber. */
function Mode({ icon: Icon, name, on, onPress }: { icon: LucideIcon; name: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={name} accessibilityState={{ selected: on }} hitSlop={10} onPress={onPress} style={({ pressed }) => [styles.mode, { opacity: pressed ? 0.6 : 1 }]}>
      <Icon size={20} color={on ? lamp : deck.chrome2} />
    </Pressable>
  );
}

/** Repeat goes round: off, the whole queue, the one track. */
const afterRepeat: Record<RepeatMode, RepeatMode> = { off: "all", all: "one", one: "off" };
const repeatNames: Record<RepeatMode, string> = { off: "Repeat, off", all: "Repeat, the queue", one: "Repeat, this track" };

/** Previous, the coral Play key and Next, as keys. Detailed puts shuffle and repeat at its ends. */
export function Transport({ withModes }: { withModes: boolean }) {
  const playing = usePlayer((state) => state.playing);
  const canNext = usePlayer((state) => state.index < state.queue.length - 1 || (state.repeat === "all" && state.queue.length > 1));
  const repeat = usePlayer((state) => state.repeat);
  const isShuffled = usePlayer((state) => state.unshuffled !== null);
  const { toggle, next, previous, setRepeat, toggleShuffle } = usePlayer.getState();
  return (
    <View style={[styles.transport, !withModes && { justifyContent: "center", gap: 18 }]}>
      {withModes ? <Mode icon={Shuffle} name="Shuffle" on={isShuffled} onPress={toggleShuffle} /> : null}
      <Key icon={SkipBack} fill name="Previous" iconSize={20} onPress={previous} style={styles.side} />
      <Key tone="brand" icon={playing ? Pause : Play} fill name={playing ? "Pause" : "Play"} iconSize={26} onPress={toggle} style={styles.play} />
      <Key icon={SkipForward} fill name="Next" iconSize={20} disabled={!canNext} onPress={next} style={styles.side} />
      {withModes ? <Mode icon={repeat === "one" ? Repeat1 : Repeat} name={repeatNames[repeat]} on={repeat !== "off"} onPress={() => setRepeat(afterRepeat[repeat])} /> : null}
    </View>
  );
}

/** Where the track is, as its waveform with the time either side. A finger along it moves through the track. `at` is where it is being moved to by something else, meanwhile. */
export function Seek({ track, bare, at }: { track: Track; bare: boolean; at?: number | null }) {
  const played = usePlayer((state) => state.position);
  const position = at ?? played;
  const duration = usePlayer((state) => state.duration);
  const row = (
    <>
      <Text style={styles.time}>{formatDuration(position)}</Text>
      <Waveform trackId={track.id} position={position} duration={duration} color={deck.chrome} height={bare ? 44 : 36} onSeek={usePlayer.getState().seek} />
      <Text style={[styles.time, { textAlign: "right" }]}>{formatDuration(duration)}</Text>
    </>
  );
  return bare ? <View style={styles.seek}>{row}</View> : <Inset style={[styles.seek, styles.inset]}>{row}</Inset>;
}

const styles = StyleSheet.create({
  seek: { flexDirection: "row", alignItems: "center", gap: 8 },
  inset: { paddingHorizontal: 10, paddingVertical: 6 },
  time: { fontFamily: font.body, fontSize: 12, color: deck.chrome2, width: 34, fontVariant: ["tabular-nums"] },
  transport: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  mode: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  side: { width: 56, height: 46, paddingHorizontal: 0 },
  play: { width: 86, height: 58, paddingHorizontal: 0 },
});

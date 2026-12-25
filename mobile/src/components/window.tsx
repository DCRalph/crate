import type { ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { glass, insetLine, radius } from "@/lib/theme";

/**
 * A window of glass set into the cabinet, with a rim round it, as the
 * website's `glass-window`: the page and the queue on an iPad. Without
 * `isSet` it is only what is in it, edge to edge, as on a phone; the views
 * are the same either way, so nothing in it starts over when a window is
 * resized.
 */
export function GlassWindow({ children, isSet = true, style }: { children: ReactNode; isSet?: boolean; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[isSet && styles.rim, style]}>
      <View style={[styles.glass, isSet && styles.set]}>{children}</View>
      {isSet ? <View pointerEvents="none" style={styles.line} /> : null}
    </View>
  );
}

const rim = 4;
const styles = StyleSheet.create({
  rim: { padding: rim, borderRadius: radius.lg + rim + 1, backgroundColor: "rgba(0,0,0,0.22)", borderWidth: 1, borderColor: "rgba(255,255,255,0.14)" },
  glass: { flex: 1, backgroundColor: glass, overflow: "hidden" },
  set: { borderRadius: radius.lg },
  line: { position: "absolute", top: rim, right: rim, bottom: rim, left: rim, borderRadius: radius.lg, borderWidth: 1, borderColor: insetLine },
});

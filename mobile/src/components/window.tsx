import type { ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { glass, insetLine, radius } from "@/lib/theme";
import { falloff } from "./light";

/** The glass and its sheen, as a style for a page set on it. */
export const glassGround = { backgroundColor: glass, overflow: "hidden", experimental_backgroundImage: `radial-gradient(120% 360px at 50% 0%, ${falloff("60, 120, 125", 0.2)})` } as const;

/** The glass window's own light: a faint sheen across its top, as the website's `glass-window`, tapering away with no edge. Still, and under everything. */
export function GlassGround({ children }: { children?: ReactNode }) {
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, glassGround]}>
      {children}
    </View>
  );
}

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
    </View>
  );
}

const rim = 4;
const styles = StyleSheet.create({
  rim: { padding: rim, borderRadius: radius.lg + rim + 1, backgroundColor: "rgba(0,0,0,0.22)", borderWidth: 1, borderColor: "rgba(255,255,255,0.14)" },
  glass: { flex: 1, backgroundColor: glass, overflow: "hidden" },
  // The line inside the edge is an outline, which draws over what is in the window. A view laid over it would keep a TV's remote off it all.
  set: { borderRadius: radius.lg, outlineStyle: "solid", outlineWidth: 1, outlineOffset: -1, outlineColor: insetLine },
});

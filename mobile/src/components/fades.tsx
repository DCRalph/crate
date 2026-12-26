import type { ComponentProps } from "react";
import Animated from "react-native-reanimated";

/** What fades from over a cover or a visualiser while nobody needs it: slowly `out`, and quickly back. */
export function Fades({ out, style, ...view }: ComponentProps<typeof Animated.View> & { out: boolean }) {
  return <Animated.View {...view} style={[{ opacity: out ? 0 : 1, transitionProperty: "opacity", transitionDuration: out ? 900 : 180 }, style]} />;
}

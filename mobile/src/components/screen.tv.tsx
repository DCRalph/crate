import type { ComponentProps } from "react";
import { Animated, StyleSheet, Text, View } from "react-native";

import { font, glass, GroundContext, space, useGround, usePalette } from "@/lib/theme";
import type { Screen as Phone } from "./screen";
import { Fade } from "./screen-header";
import { glassGround } from "./window";

/**
 * A page on a TV, set in the cabinet's window. There is no bar and nothing to
 * press at its top: the rail is the way round, and the remote's Back the way
 * back. Its name is lettered over it, the page dissolving as it scrolls up
 * behind; a page that letters its own name (`titleAt`) goes without.
 */
export function Screen({ children, ground = "glass", title, titleAt, scroll }: ComponentProps<typeof Phone>) {
  const palette = usePalette();
  return (
    <GroundContext value={ground}>
      <View style={[{ flex: 1 }, ground === "glass" ? glassGround : { backgroundColor: palette.cab }]}>
        {children}
        {title && titleAt === undefined ? <Name title={title} scroll={scroll} /> : null}
      </View>
    </GroundContext>
  );
}

function Name({ title, scroll }: { title: string } & Pick<ComponentProps<typeof Phone>, "scroll">) {
  const ground = useGround();
  const colour = ground.ground === "glass" ? glass : ground.base;
  return (
    <>
      {/* Only once something is behind the name: over a page at its top it would show as a band. */}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { bottom: undefined, opacity: scroll.y.interpolate({ inputRange: [0, 40], outputRange: [0, 1], extrapolate: "clamp" }) }]}>
        <View style={{ height: behind, backgroundColor: colour }} />
        <Fade from={colour} style={{ top: behind, height: 34 }} />
      </Animated.View>
      <Text accessibilityRole="header" style={[styles.name, { color: ground.chrome }]}>
        {title}
      </Text>
    </>
  );
}

/** How far down the page is gone behind its name, before it dissolves in. */
const behind = 54;
const styles = StyleSheet.create({
  name: { position: "absolute", top: 12, left: space.lg, fontFamily: font.title, fontSize: 32, lineHeight: 40, textTransform: "uppercase" },
});

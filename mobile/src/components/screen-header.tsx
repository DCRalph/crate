import { useEffect, useRef, useState } from "react";
import { Animated, FlatList, Platform, ScrollView, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { useLayout } from "@/lib/layout";
import { glass } from "@/lib/theme";

/** How far below the status bar a page's own content starts: the system's bar, and enough air under its islands that nothing is out of focus before it moves. */
const headerHeight = 72;
/** The system starts its bar lower in a pane, which has no status bar over it. */
const paneHeaderHeight = 88;
/** A TV's page has its name there and no bar (`screen.tv.tsx`). */
const tvHeaderHeight = 70;

/** What a page tells its bar: how far it has scrolled, and the way back to its top. */
export type Scroll = { y: Animated.Value; toTop: () => void };

/**
 * The scrolling of a page under a bar. Spread `scrollProps` on an
 * `Animated.ScrollView` or `Animated.FlatList`, and hand `scroll` to `Screen`.
 */
export function useScroll() {
  const y = useRef(new Animated.Value(0)).current;
  const scroller = useRef<object>(null);
  const onScroll = Animated.event([{ nativeEvent: { contentOffset: { y } } }], { useNativeDriver: true });
  const toTop = () => {
    const node = scroller.current;
    if (node instanceof FlatList) node.scrollToOffset({ offset: 0 });
    else if (node instanceof ScrollView) node.scrollTo({ y: 0 });
  };
  return { scroll: { y, toTop }, scrollProps: { ref: (node: object | null) => void (scroller.current = node), onScroll, scrollEventThrottle: 16 } };
}

/** Whether the page has scrolled `at` points; always true with no `at`. Heard on the JS side, and only a crossing draws anything. */
export function useScrolledPast({ y }: Scroll, at?: number) {
  const [isPast, setPast] = useState(false);
  useEffect(() => {
    if (at === undefined) return;
    const id = y.addListener(({ value }) => setPast(value >= at));
    return () => y.removeListener(id);
  }, [y, at]);
  return at === undefined || isPast;
}

/** Room a page leaves above its content, for the bar. */
export function useHeaderSpace() {
  const { isWide } = useLayout();
  return useSafeAreaInsets().top + (Platform.isTV ? tvHeaderHeight : isWide ? paneHeaderHeight : headerHeight);
}

/** Content dissolving into the glass at the bottom edge, under the floating tabs and deck. Fixed, and ignores touches. */
export function BottomFade({ height }: { height: number }) {
  // Keyed by height, as the deck arriving changes it (see `Fade`).
  return <Fade key={height} from={glass} up style={{ bottom: 0, height }} />;
}

/** Slow to start and slow to finish, so a fade has no line at either end. */
const eased = Array.from({ length: 11 }, (_, step) => ({ at: step / 10, opacity: 1 - (step / 10) ** 2 * (3 - (2 * step) / 10) }));

/** A full-width vertical gradient from `from` to clear; `up` puts the colour at the bottom instead of the top. */
export function Fade({ from, up, style }: { from: string; up?: boolean; style: { top?: number; bottom?: number; height: number } }) {
  // Keyed by width: a gradient is not redrawn when its box changes size, as it does when an iPad turns.
  const { pane } = useLayout();
  return (
    <Svg key={pane} pointerEvents="none" style={[styles.fade, style]} preserveAspectRatio="none">
      <Defs>
        <LinearGradient id="fade" x1="0" y1={up ? "1" : "0"} x2="0" y2={up ? "0" : "1"}>
          {eased.map(({ at, opacity }) => (
            <Stop key={at} offset={at} stopColor={from} stopOpacity={opacity} />
          ))}
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#fade)" />
    </Svg>
  );
}

const styles = StyleSheet.create({
  fade: { position: "absolute", left: 0, right: 0 },
});

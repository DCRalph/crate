import { useEffectEvent, useLayoutEffect, useState, type ReactNode } from "react";
import { useIsFocused, useNavigation, useRouter, type NativeStackHeaderItemButton, type NativeStackNavigationOptions } from "expo-router";
import { StyleSheet, Text, View } from "react-native";

import { useLayout } from "@/lib/layout";
import { GroundContext, font, glass, usePalette, type Ground } from "@/lib/theme";
import { falloff } from "./light";
import { SystemScrollEdge } from "./scroll-edge";
import { useScrolledPast, type Scroll } from "./screen-header";

/** The glass window's own light: a faint sheen across its top, as the website's `glass-window`, tapering away with no edge. Still, and under everything. */
export function GlassGround({ children }: { children?: ReactNode }) {
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.glass]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  name: { fontFamily: font.title, fontSize: 22 },
  hidden: { position: "absolute", opacity: 0 },
  glass: { backgroundColor: glass, overflow: "hidden", experimental_backgroundImage: `radial-gradient(120% 360px at 50% 0%, ${falloff("60, 120, 125", 0.2)})` },
});

type SFSymbol = Extract<NonNullable<NativeStackHeaderItemButton["icon"]>, { type: "sfSymbol" }>["name"];

/** A round key on a page's bar, with one of the system's own signs on it. */
type BarKey = { label: string; sign: SFSymbol; onPress: () => void };

/**
 * A page: its scrolling content, under the system's navigation bar. The bar
 * has no ground of its own: what is on it floats over the page as separate
 * pieces of Liquid Glass (the way back, the page's name, its keys), which the
 * system morphs from one page's into the next's, and the page goes softly out
 * of focus as it nears the top. The page owns the scroller, and hands over
 * `scroll` from `useScroll`.
 *  - `ground`: what the page is set on. The library is behind the glass window, edge to edge; the settings are on the cabinet. What is drawn on the page takes its colours from it (`useGround`).
 *  - `title`: the page's name, lettered on an island of its own; touching it goes back to the top. With `titleAt` it arrives only once the page has scrolled that far, for a page that letters its own name.
 *  - `back`: the system's Back first on the bar, for a page reached from another. A page without it is one of the tabs, whose bar is the root stack's.
 *  - `search`, `settings`: keys to Search and to Settings. An iPad's rail has them instead.
 *  - `action`: another key of the page's own, before them.
 */
export function Screen({
  children,
  scroll,
  ground = "glass",
  title,
  titleAt,
  back = false,
  search = false,
  settings = false,
  action,
}: {
  children: ReactNode;
  scroll: Scroll;
  ground?: Ground;
  title?: string;
  titleAt?: number;
  back?: boolean;
  search?: boolean;
  settings?: boolean;
  action?: BarKey | null;
}) {
  const palette = usePalette();
  const router = useRouter();
  const navigation = useNavigation();
  const isFocused = useIsFocused();
  const { isWide, pane, corner } = useLayout();
  const isNamed = useScrolledPast(scroll, titleAt);
  const isNight = ground === "glass" || palette.isNight;
  // White, as the system letters its own glass by night: the deck's paler chrome is lost over ivory passing under.
  const lettering = isNight ? "#fff" : palette.chrome;

  const keys: BarKey[] = [];
  if (action) keys.push(action);
  if (search && !isWide) keys.push({ label: "Search", sign: "magnifyingglass", onPress: () => router.push("/search") });
  if (settings && !isWide) keys.push({ label: "Settings", sign: "gearshape", onPress: () => router.push("/settings") });
  const press = useEffectEvent((label: string) => keys.find((key) => key.label === label)?.onPress());
  const toTop = useEffectEvent(scroll.toTop);
  // The bar is told only when something on it changes, as each telling redraws it.
  const signs = keys.map(({ label, sign }) => `${label}:${sign}`).join();

  // The system never shortens a name: one too long for the bar would push the keys off it, into a menu. A page that letters its own may have such a name, so its first line in the room there is is what the bar gets.
  const room = pane - (isWide ? 0 : corner) - 140 - (keys.length ? 12 + 46 * keys.length : 0);
  const [line, setLine] = useState<string>();
  const full = title?.toUpperCase();
  const name = full && line && line.length < full.length ? `${line}…` : full;

  useLayoutEffect(() => {
    if (!isFocused) return;
    const bar: NativeStackNavigationOptions = {
      title,
      headerTintColor: lettering,
      unstable_headerLeftItems: ({ canGoBack }) => [
        // A page opened cold has nothing behind it to go back to.
        ...(back && !canGoBack ? [barItem({ label: "Back", sign: "chevron.backward", onPress: () => router.replace("/") })] : []),
        ...(name && isNamed ? [{ type: "button", identifier: `name:${title}`, label: name, labelStyle: { ...styles.name, color: lettering }, accessibilityLabel: title, accessibilityHint: "Goes back to the top", sharesBackground: false, onPress: () => toTop() } as const] : []),
      ],
      unstable_headerRightItems: () => keys.map(({ label, sign }) => barItem({ label, sign, onPress: () => press(label) })),
      unstable_nativeProps: { headerConfig: { experimental_userInterfaceStyle: isNight ? "dark" : "light" } },
    };
    (back ? navigation : navigation.getParent())?.setOptions(bar);
    // `signs` stands for `keys`, which are new at every render.
  }, [navigation, router, isFocused, back, title, name, isNamed, signs, isNight, lettering]);

  return (
    <GroundContext value={ground}>
      <View style={[{ flex: 1 }, ground === "glass" ? styles.glass : { backgroundColor: palette.cab }]}>
        {children}
        <SystemScrollEdge isFocused={isFocused} pointerEvents="none" style={styles.hidden} />
        {full && titleAt !== undefined ? (
          <View pointerEvents="none" accessibilityElementsHidden style={styles.hidden}>
            <Text allowFontScaling={false} onTextLayout={({ nativeEvent }) => setLine(nativeEvent.lines[0]?.text.trim())} style={[styles.name, { width: room }]}>
              {full}
            </Text>
          </View>
        ) : null}
      </View>
    </GroundContext>
  );
}

const barItem = ({ label, sign, onPress }: BarKey) => ({ type: "button", identifier: label, label: "", accessibilityLabel: label, icon: { type: "sfSymbol", name: sign }, onPress }) as const;

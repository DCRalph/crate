import { requireNativeView } from "expo";
import type { ViewProps } from "react-native";

/**
 * A page going softly out of focus as it scrolls up under a bar, as the
 * system does it (`modules/scroll-edge`). Each goes after the page's scroller,
 * in the same parent, and finds it by itself.
 */

/** Holds a bar the app draws itself, over the top of the scroller. */
export const ScrollEdge = requireNativeView<ViewProps>("ScrollEdge", "OwnBarView");

/** For a page under the system's bar: draws nothing, and tells the bar what scrolls under it while the page `isFocused`. */
export const SystemScrollEdge = requireNativeView<ViewProps & { isFocused: boolean }>("ScrollEdge", "SystemBarView");

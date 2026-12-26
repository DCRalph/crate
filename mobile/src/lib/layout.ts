import { Dimensions, Platform, useWindowDimensions } from "react-native";

import { useSettings } from "./settings";

/** Whether this is an iPad, and what the app calls the device it is on. */
export const isPad = Platform.OS === "ios" && Platform.isPad;
export const device: string = isPad ? "iPad" : "phone";

/** An iPad's window this wide is the cabinet: the rail, the page and the queue side by side. An iPad mini held upright is 744. Anything narrower is laid out as on a phone. */
const wideFrom = 700;
/** From here up the rail names its pages. Below, it is their signs alone. */
const roomyFrom = 1000;

/** From iPadOS 26 a window that doesn't fill the screen has the system's close and resize buttons over its top left corner, this far in from its edge. */
const buttons = isPad && Number.parseInt(String(Platform.Version), 10) >= 26 ? 68 : 0;

/** The gap round each window of glass, which its rim is drawn in. */
export const glassGap = 14;

/**
 * How the window is laid out now, which changes as an iPad turns or its window
 * is resized. `pane` is how wide the page is: what a page goes by to decide
 * how many tiles go in a row. `corner` is how much of the top left the
 * system's window buttons take, for what is lettered there to start after.
 * `isShort` is an iPhone on its side, which only full screen lets it be.
 */
export function useLayout() {
  const { width, height } = useWindowDimensions();
  const screen = Dimensions.get("screen");
  const hasSide = useSettings((state) => state.side !== "none");
  const isWide = isPad && width >= wideFrom;
  const isShort = !isPad && width > height;
  const isRoomy = width >= roomyFrom;
  const rail = isRoomy ? 198 : 66;
  const side = isRoomy ? 296 : 262;
  const pane = isWide ? width - rail - glassGap - (hasSide ? side + glassGap : 0) : width;
  const corner = width < screen.width || height < screen.height ? buttons : 0;
  return { width, height, isWide, isRoomy, isShort, rail, side, pane, corner };
}

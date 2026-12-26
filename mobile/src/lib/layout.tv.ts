import type * as Phone from "./layout";

/**
 * A TV is watched from across the room, so the app is laid out in a window
 * the size of an iPad's and drawn this many times as big (`tv/_layout.tsx`):
 * what is made for an iPad then reads as well from the sofa.
 */
export const zoom = 1.6;
const screen = { width: 1920 / zoom, height: 1080 / zoom };
/** How far in from the screen's edges anything read or pressed is kept, as some TVs cut them off. */
export const margin = { x: 40, y: 22 };

export const isPad: typeof Phone.isPad = false;
export const device: string = "Apple TV";
export const glassGap = 14;

/** What the console along the foot takes, with the margin under it. */
export const foot = 96;
const rail = 176;

/** The one layout there is: the cabinet, with no queue beside the page. */
const layout: ReturnType<typeof Phone.useLayout> = {
  ...screen,
  isWide: true,
  isRoomy: true,
  isShort: false,
  rail,
  side: 0,
  pane: screen.width - margin.x * 2 - rail - glassGap,
  corner: 0,
};
export const useLayout = () => layout;

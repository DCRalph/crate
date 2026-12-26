import type { RefObject } from "react";
import { AppState } from "react-native";

/** What draws on a canvas, asked for each frame. It says whether there is another to come. */
export type Painter = { frame: () => boolean; dispose?: () => void };

/**
 * Calls `draw` a frame at a time for as long as it says there is another and
 * the app is in front, and again from when `redraw`, which it fills in, is
 * called. Returns how to stop.
 */
export function frames(redraw: RefObject<() => void>, draw: () => boolean) {
  let frame = 0;
  const next = () => {
    if (AppState.currentState === "active" && draw()) frame = requestAnimationFrame(next);
  };
  const begin = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(next);
  };
  begin();
  redraw.current = begin;
  const listener = AppState.addEventListener("change", (state) => state === "active" && begin());
  return () => {
    listener.remove();
    cancelAnimationFrame(frame);
    redraw.current = () => {};
  };
}

import { useEffect, useRef, useState } from "react";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import * as ScreenOrientation from "expo-screen-orientation";

import { isPad } from "./layout";

/** How long the screen is left alone before the keys step back. */
const restMs = 4000;

/**
 * Full screen, for Minimal and Visual: nothing over them but what a touch
 * brings back. `isBare` is while the keys are away. The screen given to it
 * passes on every touch (`stir`), and one on nothing in particular (`tap`),
 * which brings the keys back or sends them away again.
 *
 * Meanwhile the screen stays awake while music plays, and an iPhone turns on
 * its side with the hand that holds it. Everywhere else it is held upright.
 */
export function useFullScreen(canFill: boolean, playing: boolean) {
  const [isOn, setOn] = useState(false);
  const [isBare, setBare] = useState(false);
  const isFull = isOn && canFill;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    if (!isFull) return;
    if (!isPad) void ScreenOrientation.unlockAsync();
    return () => {
      clearTimeout(timer.current);
      if (!isPad) void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP);
    };
  }, [isFull]);
  useEffect(() => {
    if (!isFull || !playing) return;
    void activateKeepAwakeAsync("full-screen");
    return () => void deactivateKeepAwake("full-screen");
  }, [isFull, playing]);

  return {
    isFull,
    isBare: isFull && isBare,
    toggle: () => {
      setOn(!isFull);
      setBare(!isFull);
    },
    tap: () => setBare(!isBare),
    stir: () => {
      clearTimeout(timer.current);
      if (isFull) timer.current = setTimeout(() => setBare(true), restMs);
    },
  };
}

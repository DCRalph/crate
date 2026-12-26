import { useEffect, useState, type RefObject } from "react";
import { PixelRatio, StyleSheet } from "react-native";
import { GLView, type ExpoWebGLRenderingContext } from "expo-gl";

import { zoom } from "@/lib/layout.tv";
import { frames, type Painter } from "./frames";

const screen = { width: 1920, height: 1080 };

/**
 * The whole screen, drawn on by the GPU as the website does with WebGL 2: Expo's
 * GL is that but for a few extensions. `make` is given something a scene's
 * `studio` takes for a canvas, once. It is always an HD screen's worth of
 * pixels, on a 4K one too. Give it another `key` for another scene.
 */
export function Lit({ make, redraw }: { make: (canvas: HTMLCanvasElement) => Painter; redraw: RefObject<() => void> }) {
  const [gl, setGl] = useState<ExpoWebGLRenderingContext | null>(null);

  useEffect(() => {
    if (!gl) return;
    let painter: Painter | null = null;
    const stop = frames(redraw, () => {
      // Says it is a whole canvas, where it is the parts of one that are used.
      painter ??= make({ ...screen, getContext: () => gl } as unknown as HTMLCanvasElement);
      const isMore = painter.frame();
      gl.endFrameEXP();
      // Waits for the frame to be handed to the GPU. A slow one would have them pile up behind it otherwise.
      gl.flushEXP();
      return isMore;
    });
    return () => {
      stop();
      painter?.dispose?.();
    };
  }, [gl, make, redraw]);

  return <GLView style={styles.screen} pointerEvents="none" msaaSamples={0} onContextCreate={setGl} />;
}

const ratio = PixelRatio.get();
const styles = StyleSheet.create({
  // A point of its own for each of its pixels, drawn at the size the app is (`layout.tv.ts`).
  screen: { ...StyleSheet.absoluteFill, right: undefined, bottom: undefined, width: screen.width / ratio, height: screen.height / ratio, transformOrigin: "top left", transform: [{ scale: ratio / zoom }] },
});

import { useEffect, useState, type RefObject } from "react";
import { AppState, PixelRatio, StyleSheet, View } from "react-native";
import { Canvas, Image, Skia, useCanvasRef, type SkImage } from "@shopify/react-native-skia";
import { scheduleOnUI } from "react-native-worklets";
import { useSharedValue } from "react-native-reanimated";

import { makeCanvas } from "@/lib/canvas";
import { zoom } from "@/lib/layout.tv";

/** What draws: given a canvas and its size in pixels, once for each, and then asked for each frame. It says whether there is another to come. */
export type Painter = { frame: () => boolean; dispose?: () => void };

/**
 * A canvas filling its parent, drawn on as the website draws on one
 * (`canvas.ts`). `make` is called again when it changes, and with it the
 * canvas starts empty. Frames are drawn while the painter says there is
 * another, and again from when `redraw`, which it fills in, is called. It draws
 * at up to `most` pixels a point.
 */
export function Drawing({ make, redraw, most = 4 }: { make: (canvas: HTMLCanvasElement, ratio: number) => Painter; redraw: RefObject<() => void>; most?: number }) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const shown = useCanvasRef();
  const image = useSharedValue<SkImage | null>(null);

  useEffect(() => {
    if (!size.width) return;
    const ratio = Math.min(most, zoom * PixelRatio.get());
    const { canvas, texture, dispose } = makeCanvas();
    const [width, height] = [Math.round(size.width * ratio), Math.round(size.height * ratio)];
    [canvas.width, canvas.height] = [width, height];
    const painter = make(canvas, ratio);
    let frame = 0;
    let isShown = false;
    const draw = () => {
      const isMore = painter.frame();
      const drawn = texture();
      // The same texture all along, so it is handed over once.
      if (!isShown) {
        isShown = true;
        scheduleOnUI(() => {
          "worklet";
          image.value = Skia.Image.MakeImageFromNativeTextureUnstable(drawn, width, height);
        });
      }
      shown.current?.redraw();
      if (isMore && AppState.currentState === "active") frame = requestAnimationFrame(draw);
    };
    const begin = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    };
    begin();
    redraw.current = begin;
    const listener = AppState.addEventListener("change", (state) => state === "active" && begin());
    return () => {
      listener.remove();
      cancelAnimationFrame(frame);
      redraw.current = () => {};
      painter.dispose?.();
      dispose();
    };
  }, [make, size, most, image, shown, redraw]);

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" onLayout={({ nativeEvent: { layout } }) => setSize((last) => (last.width === layout.width && last.height === layout.height ? last : { width: layout.width, height: layout.height }))}>
      <Canvas ref={shown} style={StyleSheet.absoluteFill}>
        <Image image={image} x={0} y={0} width={size.width} height={size.height} fit="fill" />
      </Canvas>
    </View>
  );
}

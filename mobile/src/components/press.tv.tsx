import { use, useState } from "react";
import { Pressable } from "react-native";
import Animated from "react-native-reanimated";

import { deck, ink, PrintContext, useGround } from "@/lib/theme";
import type { PressProps } from "./press";

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/**
 * Something to press, on a TV. The one the remote is on comes forward a
 * little in an ivory frame, as a key about to be pressed; amber stays for what
 * is live. The system's own growing and tilting is off.
 */
export function Press({ style, frame, inset = false, onLayout, onFocus, onBlur, onPressIn, onPressOut, ...props }: PressProps) {
  const ground = useGround();
  const isOnPrint = use(PrintContext);
  const [isFocused, setFocused] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [width, setWidth] = useState(0);
  // About as far for a wide one as for a key, so neither runs into what is beside it.
  const lifted = 1 + Math.min(0.07, 10 / Math.max(width, 1));
  const colour = frame ?? (isOnPrint ? ink : ground.isNight ? deck.strip : ground.chrome);
  return (
    <AnimatedPressable
      {...props}
      tvParallaxProperties={{ enabled: false }}
      onLayout={(event) => {
        setWidth(event.nativeEvent.layout.width);
        onLayout?.(event);
      }}
      onFocus={(event) => {
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        setPressed(false);
        onBlur?.(event);
      }}
      onPressIn={(event) => {
        setPressed(true);
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        setPressed(false);
        onPressOut?.(event);
      }}
      style={[
        typeof style === "function" ? style({ pressed }) : style,
        { outlineStyle: "solid", transitionProperty: "transform", transitionDuration: 140, outlineColor: colour, outlineWidth: isFocused ? 2.5 : 0, outlineOffset: inset ? -3.5 : 3, transform: [{ scale: isFocused && !pressed && !inset ? lifted : 1 }], zIndex: isFocused ? 1 : 0 },
      ]}
    />
  );
}

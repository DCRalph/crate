import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Pressable, StyleSheet, TVFocusGuideView, useTVEventHandler, View } from "react-native";

import { useTRPC } from "@/lib/api";
import { deck } from "@/lib/theme";
import { Bars, pitch } from "./bars";
import type { Waveform as Phone } from "./waveform";

/** How far one press goes, in seconds, and how often a key held down goes that far again. */
const step = 10;
const againMs = 160;
/** How long after the last press the music goes there. */
const settleMs = 450;

/**
 * A track drawn as its waveform, on a TV: the played part solid, the rest
 * faint. With the remote on it left and right move through the track, ten
 * seconds a press or on and on while held; the music follows a moment after.
 * Without `onSeek` it is only to be read, and the remote passes it by.
 */
export function Waveform({ trackId, position, duration, color, lit = color, onSeek, height = 40 }: Parameters<typeof Phone>[0]) {
  const trpc = useTRPC();
  const waveform = useQuery(trpc.library.waveform.queryOptions({ trackId: trackId ?? 0 }, { enabled: trackId !== undefined, staleTime: Infinity, retry: false }));
  const [width, setWidth] = useState(0);
  const [isFocused, setFocused] = useState(false);
  /** Where it is being moved to, in seconds, until the music has gone there. */
  const [target, setTarget] = useState<number | null>(null);
  const held = useRef<ReturnType<typeof setInterval>>(undefined);
  const peaks = trackId === undefined ? undefined : waveform.data;
  const count = Math.max(1, Math.floor(width / pitch));
  const at = target ?? position;
  const played = duration ? Math.min(at / duration, 1) : 0;

  const move = (by: number) => setTarget((last) => Math.min(Math.max(0, duration - 1), Math.max(0, (last ?? position) + by)));
  const letGo = () => clearInterval(held.current);
  useTVEventHandler(({ eventType, eventKeyAction }) => {
    if (!isFocused || !onSeek) return;
    if (eventType === "left" || eventType === "swipeLeft") move(-step);
    if (eventType === "right" || eventType === "swipeRight") move(step);
    if (eventType !== "longLeft" && eventType !== "longRight") return;
    letGo();
    // 0 is held down, 1 let go of.
    if (eventKeyAction === 0) held.current = setInterval(() => move(eventType === "longLeft" ? -step : step), againMs);
  });
  useEffect(() => letGo, []);
  useEffect(() => {
    if (target === null) return;
    const timer = setTimeout(() => {
      onSeek?.(target);
      setTarget(null);
    }, settleMs);
    return () => clearTimeout(timer);
  }, [target, onSeek]);

  const drawing = (
    <View style={{ height, justifyContent: "center" }} onLayout={(event) => setWidth(Math.round(event.nativeEvent.layout.width))}>
      {peaks && width ? (
        <>
          <View style={StyleSheet.absoluteFill}>
            <Bars peaks={peaks} count={count} color={color} opacity={0.4} />
          </View>
          <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${played * 100}%`, overflow: "hidden" }}>
            <View style={{ width, height: "100%" }}>
              <Bars peaks={peaks} count={count} color={lit} opacity={1} />
            </View>
          </View>
        </>
      ) : (
        <View style={{ height: 3, borderRadius: 2, backgroundColor: `${color}40` }}>
          <View style={{ height: 3, borderRadius: 2, width: `${played * 100}%`, backgroundColor: lit }} />
        </View>
      )}
    </View>
  );
  if (!onSeek) return <View style={{ flex: 1 }}>{drawing}</View>;
  return (
    <TVFocusGuideView trapFocusLeft trapFocusRight style={{ flex: 1 }}>
      <Pressable
        tvParallaxProperties={{ enabled: false }}
        accessibilityRole="adjustable"
        accessibilityLabel="Seek"
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          letGo();
        }}
        style={{ borderRadius: 4, outlineStyle: "solid", outlineColor: deck.strip, outlineOffset: 4, outlineWidth: isFocused ? 2.5 : 0 }}
      >
        {drawing}
      </Pressable>
    </TVFocusGuideView>
  );
}

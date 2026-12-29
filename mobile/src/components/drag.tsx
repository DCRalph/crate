import { useEffect, useId, useRef, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react-native";
import { findNodeHandle, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { FadeOut, useAnimatedStyle, ZoomIn } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import type { Cargo } from "@/lib/cargo";
import { finger, letFall, moveTo, pickUp, putDown, useDrag } from "@/lib/drag";
import { useLayout } from "@/lib/layout";
import { deck, font, ink, insetLine, lamp, radius } from "@/lib/theme";
import { Cover, Strip } from "./ui";

/** How long a finger rests on something before it comes away with it. */
const holdMs = 320;

type Held = { cargo: Cargo; onHeld?: (view: number | null) => void; children: ReactNode };

/**
 * Something that can be picked up on an iPad, by resting a finger on it, and
 * dropped in the queue or on a playlist. Let go of without moving, it was a
 * long press, and `onHeld` is told, with the view a menu can point at. On a
 * phone there is nowhere to drop it, and what is inside is all there is.
 */
export function Draggable(props: Held) {
  const { isWide } = useLayout();
  return isWide ? <Grip {...props} /> : props.children;
}

function Grip({ cargo, onHeld, children }: Held) {
  const key = useId();
  const queryClient = useQueryClient();
  const isCarried = useDrag((state) => state.key === key);
  const start = (x: number, y: number) => pickUp(cargo, key, x, y);
  const view = useRef<View>(null);
  // Gone while it is carried (a row of the queue whose turn came), its gesture may never say that it ended.
  useEffect(() => () => void (useDrag.getState().key === key && letFall()), [key]);
  const end = () => {
    if (!putDown(queryClient)) onHeld?.(findNodeHandle(view.current));
  };
  const pan = Gesture.Pan()
    .activateAfterLongPress(holdMs)
    .onStart(({ absoluteX, absoluteY }) => {
      finger.x.value = absoluteX;
      finger.y.value = absoluteY;
      scheduleOnRN(start, absoluteX, absoluteY);
    })
    .onUpdate(({ absoluteX, absoluteY }) => {
      finger.x.value = absoluteX;
      finger.y.value = absoluteY;
      scheduleOnRN(moveTo, absoluteX, absoluteY);
    })
    .onEnd((_, wasFinished) => scheduleOnRN(wasFinished ? end : letFall));
  return (
    <GestureDetector gesture={pan}>
      <View ref={view} collapsable={false} style={{ opacity: isCarried ? 0.35 : 1 }}>
        {children}
      </View>
    </GestureDetector>
  );
}

/** What is being carried, under the finger, over everything: an album or a playlist as its tile, a track as a card. The plus says it would land where it is. */
export function Ghost() {
  const { cargo, over } = useDrag();
  const { width } = useLayout();
  const isTile = cargo?.kind === "album" || cargo?.kind === "playlist";
  // A card is over the finger rather than under it, so where it would land can be read, and never runs off the window.
  const follow = useAnimatedStyle(() => ({
    transform: [{ translateX: isTile ? finger.x.value : Math.min(width - cardWidth - 14, Math.max(8, finger.x.value - cardWidth / 2)) }, { translateY: finger.y.value }],
  }));
  if (!cargo) return null;
  return (
    <Animated.View pointerEvents="none" exiting={FadeOut.duration(120)} style={[styles.finger, follow]}>
      {/* The zoom is on a view of its own: it would replace the tile's tilt. */}
      <Animated.View entering={ZoomIn.duration(140)}>
        <View style={isTile ? styles.tile : styles.card}>
          {cargo.kind === "album" ? (
            <>
              <Cover type="album" id={cargo.album.id} size={400} />
              <Strip title={cargo.album.name} band={cargo.album.artistName} />
            </>
          ) : cargo.kind === "playlist" ? (
            <>
              <Cover type="playlist" id={cargo.playlist.id} version={cargo.playlist.coverKey} size={400} />
              <Strip title={cargo.playlist.name} band="Playlist" />
            </>
          ) : (
            <>
              <Cover type="album" id={cargo.track.albumId} size={96} style={styles.cover} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={styles.title}>
                  {cargo.track.title}
                </Text>
                <Text numberOfLines={1} style={styles.by}>
                  {cargo.track.artistName}
                </Text>
              </View>
            </>
          )}
          {over && cargo.kind !== "row" ? (
            <View style={styles.plus}>
              <Plus size={17} color={ink} strokeWidth={2.5} />
            </View>
          ) : null}
        </View>
      </Animated.View>
    </Animated.View>
  );
}

const tileWidth = 138;
const cardWidth = 236;
const styles = StyleSheet.create({
  // A point across and not nothing: a view with no size is left wherever iOS last had it.
  finger: { position: "absolute", left: 0, top: 0, width: 1, height: 1, zIndex: 50 },
  // Held a little below and right of its middle, so the finger doesn't cover it.
  tile: { position: "absolute", left: -tileWidth * 0.6, top: -tileWidth * 0.7, width: tileWidth, transform: [{ rotate: "-3deg" }], shadowColor: "#000", shadowOpacity: 0.55, shadowRadius: 18, shadowOffset: { width: 0, height: 10 } },
  card: {
    position: "absolute",
    left: 0,
    top: -72,
    width: cardWidth,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 7,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: insetLine,
    backgroundColor: deck.cab2,
    shadowColor: "#000",
    shadowOpacity: 0.55,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
  },
  cover: { width: 36, borderRadius: 3 },
  title: { fontFamily: font.medium, fontSize: 14.5, color: deck.chrome },
  by: { fontFamily: font.body, fontSize: 12.5, color: deck.chrome2 },
  plus: { position: "absolute", top: -12, right: -12, width: 28, height: 28, borderRadius: 14, backgroundColor: lamp, alignItems: "center", justifyContent: "center" },
});

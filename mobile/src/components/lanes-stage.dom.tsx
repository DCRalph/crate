"use dom";

import { useEffect, useEffectEvent, useMemo, useRef, useState, type Ref } from "react";
import { useDOMImperativeHandle, type DOMImperativeFactory, type DOMProps } from "expo/dom";

import { laneTrack } from "~/lib/automix/desk";
import { drawLanes, type LaneColours, type LaneCue } from "~/lib/automix/lanes";
import type { Structure } from "~/lib/structure";
import { runningPlace } from "./dom-clock";

type Two<T> = [T, T];
/** Where both decks are, how fast each plays and how loud its channel is, how many seconds off the swap is, and what a lane says until its track comes into sight. */
export type LanesFeed = { feed: (at: Two<number>, speed: Two<number>, level: Two<number>, swapIn: number | null, waiting: Two<string | null>) => void };
export type StageLane = { duration: number; structure: Structure | null; coarse: number[] | null; fine: string | null; cues: LaneCue[] };
type Props = { ref: Ref<LanesFeed>; lanes: Two<StageLane | null>; swapLabel: string; colours: LaneColours; playing: boolean; dom?: DOMProps };

/** Both decks' waveforms moving past now, drawn as the website draws them. It draws only while the music plays. */
export default function LanesStage({ ref, lanes, swapLabel, colours, playing }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [places] = useState(() => [runningPlace(), runningPlace()] as const);
  const told = useRef<{ speed: Two<number>; level: Two<number>; swap: { at: number; deck: 0 | 1 } | null; waiting: Two<string | null> }>({ speed: [1, 1], level: [1, 0], swap: null, waiting: [null, null] });
  const tracks = useMemo(() => lanes.map((lane) => lane && laneTrack(lane.duration, lane.structure, lane.coarse, lane.fine)), [lanes]);
  const redraw = useRef(() => {});

  useDOMImperativeHandle(
    // What comes over the bridge is plain JSON, so it is typed as that here and read with care.
    ref as Ref<DOMImperativeFactory>,
    () => ({
      feed: (at, speed, level, swapIn, waiting) => {
        const [ats, speeds, levels] = [at, speed, level] as Two<number>[];
        if (!ats || !speeds || !levels) return;
        const moves = playing ? 1 : 0;
        ([0, 1] as const).forEach((deck) => places[deck].told(ats[deck], speeds[deck] * moves));
        // Kept as a place in the louder deck's track, so that it moves with it in between.
        const deck = levels[0] >= levels[1] ? 0 : 1;
        told.current = { speed: speeds, level: levels, swap: typeof swapIn === "number" ? { at: ats[deck] + swapIn * speeds[deck], deck } : null, waiting: waiting as Two<string | null> };
        if (!playing) redraw.current();
      },
    }),
    [places, playing],
  );

  const paint = useEffectEvent((element: HTMLCanvasElement) => {
    const g = element.getContext("2d");
    if (!g) return false;
    const { speed, level, swap, waiting } = told.current;
    const at: Two<number> = [places[0].now(), places[1].now()];
    const laneOf = (deck: 0 | 1) => {
      const [lane, track] = [lanes[deck], tracks[deck]];
      return lane && track ? { track, at: at[deck], speed: speed[deck], level: level[deck], waiting: waiting[deck], cues: lane.cues } : null;
    };
    const ratio = element.width / Math.max(1, element.clientWidth);
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    drawLanes(g, { width: element.clientWidth, height: element.clientHeight, lanes: [laneOf(0), laneOf(1)], swap: swap && { in: (swap.at - at[swap.deck]) / speed[swap.deck], label: swapLabel }, colours });
    return playing;
  });

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let frame = 0;
    const draw = () => {
      if (paint(element)) frame = requestAnimationFrame(draw);
    };
    const start = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    };
    const fit = () => {
      const ratio = Math.min(3, window.devicePixelRatio || 1);
      element.width = Math.round(window.innerWidth * ratio);
      element.height = Math.round(window.innerHeight * ratio);
      start();
    };
    fit();
    window.addEventListener("resize", fit);
    redraw.current = start;
    return () => {
      window.removeEventListener("resize", fit);
      cancelAnimationFrame(frame);
      redraw.current = () => {};
    };
  }, []);
  useEffect(() => redraw.current(), [playing, lanes]);

  return <canvas ref={canvas} style={{ position: "fixed", inset: 0, width: "100vw", height: "100vh" }} />;
}

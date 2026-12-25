import { useCallback, useEffect, useEffectEvent, useImperativeHandle, useMemo, useRef, useState } from "react";

import { laneTrack } from "~/lib/automix/desk";
import { drawLanes } from "~/lib/automix/lanes";
import { runningPlace } from "./dom-clock";
import { Drawing } from "./tv/drawing";
import type Phone from "./lanes-stage.dom";
import type { LanesFeed } from "./lanes-stage.dom";

type Told = { speed: Parameters<LanesFeed["feed"]>[1]; level: Parameters<LanesFeed["feed"]>[2]; swap: { at: number; deck: 0 | 1 } | null; waiting: Parameters<LanesFeed["feed"]>[4] };

/** Mix's waveforms on a TV, which has no web view to put the website's in: drawn by the same code, by the app itself. */
export default function LanesStage({ ref, lanes, swapLabel, colours, playing }: Parameters<typeof Phone>[0]) {
  const [places] = useState(() => [runningPlace(), runningPlace()] as const);
  const told = useRef<Told>({ speed: [1, 1], level: [1, 0], swap: null, waiting: [null, null] });
  const tracks = useMemo(() => lanes.map((lane) => lane && laneTrack(lane.duration, lane.structure, lane.coarse, lane.fine)), [lanes]);
  const redraw = useRef(() => {});

  useImperativeHandle(
    ref,
    () => ({
      feed: (at, speed, level, swapIn, waiting) => {
        ([0, 1] as const).forEach((deck) => places[deck].told(at[deck], playing ? speed[deck] : 0));
        // Kept as a place in the louder deck's track, so that it moves with it in between.
        const deck = level[0] >= level[1] ? 0 : 1;
        told.current = { speed, level, swap: swapIn === null ? null : { at: at[deck] + swapIn * speed[deck], deck }, waiting };
        if (!playing) redraw.current();
      },
    }),
    [places, playing],
  );

  const paint = useEffectEvent((canvas: HTMLCanvasElement, ratio: number) => {
    const g = canvas.getContext("2d")!;
    const { speed, level, swap, waiting } = told.current;
    const at = [places[0].now(), places[1].now()] as const;
    const laneOf = (deck: 0 | 1) => {
      const [lane, track] = [lanes[deck], tracks[deck]];
      return lane && track ? { track, at: at[deck], speed: speed[deck], level: level[deck], waiting: waiting[deck], cues: lane.cues } : null;
    };
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    drawLanes(g, { width: canvas.width / ratio, height: canvas.height / ratio, lanes: [laneOf(0), laneOf(1)], swap: swap && { in: (swap.at - at[swap.deck]) / speed[swap.deck], label: swapLabel }, colours });
    return playing;
  });
  const make = useCallback((canvas: HTMLCanvasElement, ratio: number) => ({ frame: () => paint(canvas, ratio) }), []);

  useEffect(() => redraw.current(), [playing, lanes]);

  return <Drawing make={make} redraw={redraw} />;
}

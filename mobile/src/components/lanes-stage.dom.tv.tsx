import { useCallback, useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from "react";

import type { Slot } from "~/lib/automix/desk";
import { drawLanes } from "~/lib/automix/lanes";
import { runningPlace } from "./dom-clock";
import type Phone from "./lanes-stage.dom";
import { Drawing } from "./tv/drawing";
import { useLanes, type Two } from "./use-lanes";

/** Pixels a step along a waveform takes at the least. Each is a call into Skia from slow JavaScript, so there are fewer than elsewhere: from the sofa that isn't seen. */
const step = 3;

/** Mix's waveforms on a TV, which has no web view to put the website's in: drawn by the same code, by the app itself. */
export default function LanesStage({ ref, lanes, plan, out, colours, playing }: Parameters<typeof Phone>[0]) {
  const [places] = useState(() => [runningPlace(), runningPlace()] as const);
  const told = useRef<{ speed: Two<number>; waiting: Two<string | null> }>({ speed: [1, 1], waiting: [null, null] });
  // Nothing is turned by hand on a TV.
  const { ruled, laneOf, drawn } = useLanes({ lanes, plan, out });
  const redraw = useRef(() => {});

  useImperativeHandle(
    ref,
    () => ({
      feed: (at, speed, waiting) => {
        ([0, 1] as const).forEach((deck) => places[deck].told(at[deck], playing ? speed[deck] : 0));
        told.current = { speed, waiting };
        if (!playing) redraw.current();
      },
    }),
    [places, playing],
  );

  const paint = useEffectEvent((canvas: HTMLCanvasElement, ratio: number) => {
    const g = canvas.getContext("2d")!;
    const { speed, waiting } = told.current;
    const lane = (slot: Slot) => laneOf(slot, places[slot].now(), speed[slot], waiting[slot]);
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    drawLanes(g, { width: canvas.width / ratio, height: canvas.height / ratio, lanes: [lane(0), lane(1)], ruled, colours, step });
    return playing;
  });
  const make = useCallback((canvas: HTMLCanvasElement, ratio: number) => ({ frame: () => paint(canvas, ratio) }), []);

  useEffect(() => redraw.current(), [playing, drawn]);

  return <Drawing make={make} redraw={redraw} />;
}

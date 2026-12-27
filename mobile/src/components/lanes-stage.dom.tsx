"use dom";

import { useEffect, useEffectEvent, useRef, useState, type Ref } from "react";
import { useDOMImperativeHandle, type DOMImperativeFactory, type DOMProps } from "expo/dom";

import type { Slot } from "~/lib/automix/desk";
import type { Turned } from "~/lib/automix/heard";
import { drawLanes, type LaneColours } from "~/lib/automix/lanes";
import { runningPlace } from "./dom-clock";
import { loadFonts } from "./dom-fonts";
import { useLanes, type LanesFeed, type Two } from "./use-lanes";

type Props = { ref: Ref<LanesFeed>; colours: LaneColours; playing: boolean; dom?: DOMProps } & Parameters<typeof useLanes>[0];

/** Both decks' waveforms moving past now, drawn as the website draws them. It draws only while the music plays. */
export default function LanesStage({ ref, lanes, plan, out, colours, playing }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [places] = useState(() => [runningPlace(), runningPlace()] as const);
  const told = useRef<{ speed: Two<number>; waiting: Two<string | null> }>({ speed: [1, 1], waiting: [null, null] });
  const { ruled, turn, laneOf, drawn } = useLanes({ lanes, plan, out });
  const redraw = useRef(() => {});

  useDOMImperativeHandle(
    // What comes over the bridge is plain JSON, so it is typed as that here and read with care.
    ref as Ref<DOMImperativeFactory>,
    () => ({
      feed: (at, speed, waiting, turned) => {
        const [ats, speeds] = [at, speed] as Two<number>[];
        if (!ats || !speeds) return;
        const moves = playing ? 1 : 0;
        ([0, 1] as const).forEach((deck) => places[deck].told(ats[deck], speeds[deck] * moves));
        told.current = { speed: speeds, waiting: waiting as Two<string | null> };
        turn(turned as Two<Turned | null>);
        if (!playing) redraw.current();
      },
    }),
    [places, playing],
  );

  const paint = useEffectEvent((element: HTMLCanvasElement) => {
    const g = element.getContext("2d");
    if (!g) return false;
    const { speed, waiting } = told.current;
    const lane = (slot: Slot) => laneOf(slot, places[slot].now(), speed[slot], waiting[slot]);
    const ratio = element.width / Math.max(1, element.clientWidth);
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    drawLanes(g, { width: element.clientWidth, height: element.clientHeight, lanes: [lane(0), lane(1)], ruled, colours });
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
  useEffect(() => redraw.current(), [playing, drawn]);
  useEffect(() => void loadFonts().then(() => redraw.current(), () => {}), []);

  return <canvas ref={canvas} style={{ position: "fixed", inset: 0, width: "100vw", height: "100vh" }} />;
}

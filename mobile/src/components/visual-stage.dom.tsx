"use dom";

import { useEffect, useEffectEvent, useMemo, useRef, useState, type Ref } from "react";
import { useDOMImperativeHandle, type DOMImperativeFactory, type DOMProps } from "expo/dom";

import type { MixState } from "~/lib/automix/moment";
import type { Structure } from "~/lib/structure";
import { director, hearing, noStructure, settings, timeline, visualisers, withMix } from "~/lib/visualisers";
import { ears } from "~/lib/visualisers/ears";
import type { Scene } from "~/lib/visualisers/engine";
import { runningPlace } from "./dom-clock";

/** What the app tells the stage many times a second: where the track is, and the sound since the last time (16-bit samples in base64). */
export type VisualFeed = { feed: (place: number, speed: number, sound: string | null, rate: number, scale: number) => void };
type OnStage = { structure: Structure | null; duration: number };
type Props = {
  ref: Ref<VisualFeed>;
  visualiser: string;
  track: OnStage;
  /** The mix the track is in, and the track it is mixed with. */
  mix: { state: MixState; other: OnStage } | null;
  playing: boolean;
  dom?: DOMProps;
};

/**
 * The website's visualisers in the app, on a page of their own inside Now
 * playing: the same scenes, following the same structure. The sound comes from
 * the app, as the page plays none. It draws only while the music plays.
 */
export default function VisualStage({ ref, visualiser: chosen, track, mix, playing }: Props) {
  const visualiser = visualisers.find(({ id }) => id === chosen) ?? visualisers[0]!;
  const values = useMemo(() => settings(visualiser), [visualiser]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ear] = useState(ears);
  const [hear] = useState(hearing);
  const [place] = useState(runningPlace);
  const lab = useMemo(() => director(track.structure ?? noStructure, track.duration, hear), [track, hear]);
  const other = useMemo(() => mix?.other.structure && timeline(mix.other.structure, mix.other.duration), [mix]);
  const redraw = useRef(() => {});

  useDOMImperativeHandle(
    // What comes over the bridge is plain JSON, so it is typed as that here and read with care.
    ref as Ref<DOMImperativeFactory>,
    () => ({
      feed: (at, speed, sound, rate, scale) => {
        place.told(Number(at), Number(speed));
        if (typeof sound === "string" && sound) {
          const bytes = Uint8Array.from(atob(sound), (char) => char.charCodeAt(0));
          ear.hear(new Int16Array(bytes.buffer), Number(rate), Number(scale));
        }
        if (!speed) redraw.current();
      },
    }),
    [ear, place],
  );

  const paint = useEffectEvent((scene: Scene<Record<string, number>>, dt: number) => {
    const frame = lab.frame(Math.max(0, place.now()), playing ? dt : 0, ear);
    scene.draw(mix && other ? withMix(frame, mix.state, other) : frame, values);
    return playing;
  });

  // The scene: made again when the visualiser changes, on a fresh canvas (a canvas keeps the kind of context it first gave).
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const scene = visualiser.create(element);
    let last = performance.now();
    let frameId = 0;
    const draw = () => {
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (paint(scene, dt)) frameId = requestAnimationFrame(draw);
    };
    const start = () => {
      cancelAnimationFrame(frameId);
      last = performance.now();
      draw();
    };
    const fit = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      element.width = Math.round(window.innerWidth * ratio);
      element.height = Math.round(window.innerHeight * ratio);
      scene.resize(element.width, element.height);
      start();
    };
    fit();
    window.addEventListener("resize", fit);
    redraw.current = start;
    return () => {
      window.removeEventListener("resize", fit);
      cancelAnimationFrame(frameId);
      redraw.current = () => {};
      scene.dispose?.();
    };
  }, [visualiser]);
  useEffect(() => redraw.current(), [playing, lab]);

  return <canvas key={visualiser.id} ref={canvas} style={{ position: "fixed", inset: 0, width: "100vw", height: "100vh", background: "#000" }} />;
}

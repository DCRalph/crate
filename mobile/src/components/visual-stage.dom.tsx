"use dom";

import { useEffect, useEffectEvent, useMemo, useRef, useState, type Ref } from "react";
import { useDOMImperativeHandle, type DOMImperativeFactory, type DOMProps } from "expo/dom";

import type { MixState } from "~/lib/automix/moment";
import type { Structure } from "~/lib/structure";
import { director, hearing, loadCover, noStructure, perform, settings, timeline, visualisers, withMix } from "~/lib/visualisers";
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
  /** The track's cover as a data URL: the page can't ask the server for it. */
  cover: string | null;
  playing: boolean;
  dom?: DOMProps;
};

/**
 * The website's visualisers in the app, on a page of their own inside Now
 * playing: the same scenes, following the same structure. The sound comes from
 * the app, as the page plays none. It draws only while the music plays.
 */
export default function VisualStage({ ref, visualiser: chosen, track, mix, cover, playing }: Props) {
  const visualiser = visualisers.find(({ id }) => id === chosen) ?? visualisers[0]!;
  const values = useMemo(() => settings(visualiser), [visualiser]);
  const stage = useRef<HTMLDivElement>(null);
  const [ear] = useState(ears);
  const [hear] = useState(hearing);
  const [place] = useState(runningPlace);
  const lab = useMemo(() => director(track.structure ?? noStructure, track.duration, hear), [track, hear]);
  const other = useMemo(() => mix?.other.structure && timeline(mix.other.structure, mix.other.duration), [mix]);
  const [art, setArt] = useState<HTMLImageElement | null>(null);
  useEffect(() => (cover ? loadCover(cover, setArt) : undefined), [cover]);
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
    const frame = lab.frame(Math.max(0, place.now()), playing ? dt : 0, ear, cover ? art : null);
    scene.draw(mix && other ? withMix(frame, mix.state, other) : frame, values);
    return playing;
  });

  // The scene: made again when the visualiser changes.
  useEffect(() => {
    if (!stage.current) return;
    const show = perform(stage.current, visualiser, (scene, dt) => paint(scene, dt));
    redraw.current = show.redraw;
    return () => {
      redraw.current = () => {};
      show.close();
    };
  }, [visualiser]);
  useEffect(() => redraw.current(), [playing, lab, art]);

  return <div ref={stage} style={{ position: "fixed", inset: 0, background: "#000" }} />;
}

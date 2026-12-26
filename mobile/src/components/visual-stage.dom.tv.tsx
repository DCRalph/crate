import { useCallback, useEffect, useEffectEvent, useImperativeHandle, useMemo, useRef, useState } from "react";
import { AlphaType, ColorType, Skia } from "@shopify/react-native-skia";

import { director, hearing, noStructure, settings, timeline, visualisers, withMix } from "~/lib/visualisers";
import { ears } from "~/lib/visualisers/ears";
import type { Pixels, Scene } from "~/lib/visualisers/engine";
import { fromBase64 } from "@/lib/format";
import { runningPlace } from "./dom-clock";
import { Drawing } from "./tv/drawing";
import { Lit } from "./tv/lit";
import type Phone from "./visual-stage.dom";

/** The cover's pixels, read out of its data URL. */
function pixelsOf(cover: string): Pixels | null {
  const image = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBase64(cover.slice(cover.indexOf(",") + 1)));
  if (!image) return null;
  const [width, height] = [image.width(), image.height()];
  const data = image.readPixels(0, 0, { width, height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul });
  return data && { data, width, height };
}

/** The visualisers on a TV, which has no web view to put the website's in: the same scenes, drawn by the app itself. */
export default function VisualStage({ ref, visualiser: chosen, track, mix, cover, playing }: Parameters<typeof Phone>[0]) {
  const visualiser = visualisers.find(({ id }) => id === chosen) ?? visualisers[0]!;
  const values = useMemo(() => settings(visualiser), [visualiser]);
  const [ear] = useState(ears);
  const [hear] = useState(hearing);
  const [place] = useState(runningPlace);
  const lab = useMemo(() => director(track.structure ?? noStructure, track.duration, hear), [track, hear]);
  const other = useMemo(() => mix?.other.structure && timeline(mix.other.structure, mix.other.duration), [mix]);
  const art = useMemo(() => cover && pixelsOf(cover), [cover]);
  const redraw = useRef(() => {});

  useImperativeHandle(
    ref,
    () => ({
      feed: (at, speed, sound, rate, scale) => {
        place.told(at, speed);
        if (sound) ear.hear(new Int16Array(fromBase64(sound).buffer), rate, scale);
        if (!speed) redraw.current();
      },
    }),
    [ear, place],
  );

  const paint = useEffectEvent((scene: Scene<Record<string, number>>, dt: number) => {
    const frame = lab.frame(Math.max(0, place.now()), playing ? dt : 0, ear, art || null);
    scene.draw(mix && other ? withMix(frame, mix.state, other) : frame, values);
    return playing;
  });
  const make = useCallback(
    (canvas: HTMLCanvasElement) => {
      const scene = visualiser.create(canvas);
      scene.resize(canvas.width, canvas.height);
      let last = performance.now();
      return {
        frame: () => {
          const now = performance.now();
          const dt = Math.min(0.1, (now - last) / 1000);
          last = now;
          return paint(scene, dt);
        },
        dispose: () => scene.dispose?.(),
      };
    },
    [visualiser],
  );

  useEffect(() => redraw.current(), [playing, lab, art]);

  // As many pixels as an HD screen, on a 4K one too.
  return visualiser.flat ? <Drawing make={make} redraw={redraw} most={1.6} /> : <Lit key={visualiser.id} make={make} redraw={redraw} />;
}

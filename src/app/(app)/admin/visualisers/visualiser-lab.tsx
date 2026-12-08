"use client";

import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Maximize, Pause, Play, RotateCcw } from "lucide-react";

import { Page } from "~/components/shell/page";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Slider } from "~/components/ui/slider";
import type { Structure } from "~/lib/structure";
import { demoDuration, demoStructure, renderDemo } from "~/lib/visualisers/demo-track";
import { css, palettes, type Scene } from "~/lib/visualisers/engine";
import { director, visualisers } from "~/lib/visualisers";
import { cn } from "~/lib/utils";
import { useTRPC } from "~/trpc/react";

/** What plays: the synthesised demo, or an analysed track from the library. */
type Source = { id: "demo"; title: string; duration: number } | { id: number; title: string; duration: number };

const demo: Source = { id: "demo", title: "Demo track (synthesised)", duration: demoDuration };

type Values = Record<string, Record<string, number>>;
const defaults = (): Values => Object.fromEntries(visualisers.map((v) => [v.id, Object.fromEntries(Object.entries(v.dials).map(([key, dial]) => [key, dial.value]))]));

/**
 * The visualiser lab: plays the demo track or an analysed one through an
 * analyser and draws the chosen visualiser from its structure and spectrum,
 * with each visualiser's dials to tune. Draws only while playing.
 */
export function VisualiserLab() {
  const trpc = useTRPC();
  const [source, setSource] = useState<Source>(demo);
  const [chosen, setChosen] = useState(visualisers[0]!.id);
  const [values, setValues] = useState<Values>(defaults);
  const [search, setSearch] = useState("");
  const [playing, setPlaying] = useState(false);
  const [demoUrl, setDemoUrl] = useState<string | null>(null);

  const trackStructure = useQuery({
    ...trpc.library.structure.queryOptions({ trackId: typeof source.id === "number" ? source.id : 0 }),
    enabled: typeof source.id === "number",
  });
  const tracks = useQuery(trpc.admin.visualisers.tracks.queryOptions({ search }));
  const structure: Structure | null = source.id === "demo" ? demoStructure : (trackStructure.data ?? null);

  const audio = useRef<HTMLAudioElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  /** Where the playhead is in the structure, written each frame without a render. */
  const readout = useRef<HTMLParagraphElement>(null);
  const graph = useRef<{ context: AudioContext; analyser: AnalyserNode } | null>(null);
  const visualiser = visualisers.find((v) => v.id === chosen)!;
  // One a track: it keeps the smoothing and clock of what has played.
  const lab = useMemo(() => (structure ? director(structure, source.duration) : null), [structure, source.duration]);

  // The demo is rendered once, on first use, and kept as a WAV the audio element plays like any track.
  useEffect(() => {
    if (source.id !== "demo" || demoUrl) return;
    let cancelled = false;
    void renderDemo().then((buffer) => {
      if (!cancelled) setDemoUrl(URL.createObjectURL(toWav(buffer)));
    });
    return () => {
      cancelled = true;
    };
  }, [source.id, demoUrl]);

  /** Draws one frame of the scene, with the dials as they are now. False once there is nothing more to draw: paused. */
  const paint = useEffectEvent((scene: Scene<Record<string, number>>, dt: number) => {
    const player = audio.current;
    if (!lab || !player) return false;
    const frame = lab.frame(player.currentTime, player.paused ? 0 : dt, graph.current?.analyser ?? null);
    scene.draw(frame, values[chosen]!);
    if (readout.current) readout.current.textContent = `${frame.section?.type ?? "no section"} · bar ${frame.bar + 1}.${frame.barBeat + 1} · energy ${frame.energy.toFixed(2)}`;
    return !player.paused;
  });

  // The scene: made again when the visualiser changes, on a fresh canvas (a canvas keeps the kind of context it first gave).
  useEffect(() => {
    const element = canvas.current;
    const box = stage.current;
    if (!element || !box) return;
    const scene = visualiser.create(element);
    let last = performance.now();
    let frameId = 0;
    const draw = () => {
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      // Nothing loops while paused: one frame shows where it is.
      if (paint(scene, dt)) frameId = requestAnimationFrame(draw);
    };
    const resize = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      element.width = Math.round(box.clientWidth * ratio);
      element.height = Math.round(box.clientHeight * ratio);
      scene.resize(element.width, element.height);
      cancelAnimationFrame(frameId);
      draw();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(box);
    const player = audio.current;
    const start = () => {
      last = performance.now();
      cancelAnimationFrame(frameId);
      draw();
    };
    player?.addEventListener("play", start);
    player?.addEventListener("seeked", start);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frameId);
      player?.removeEventListener("play", start);
      player?.removeEventListener("seeked", start);
      scene.dispose?.();
    };
  }, [visualiser, lab]);

  const toggle = async () => {
    const player = audio.current;
    if (!player) return;
    if (!graph.current) {
      // Made on the first press: browsers start audio only from a click.
      const context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 4096;
      analyser.smoothingTimeConstant = 0.5;
      context.createMediaElementSource(player).connect(analyser).connect(context.destination);
      graph.current = { context, analyser };
    }
    await graph.current.context.resume();
    if (player.paused) await player.play();
    else player.pause();
  };

  const seek = (time: number) => {
    if (audio.current) audio.current.currentTime = time;
  };

  const choose = (next: Source) => {
    audio.current?.pause();
    setSource(next);
  };

  const sections = lab?.timeline.sections ?? [];
  const src = source.id === "demo" ? demoUrl : `/api/stream/${source.id}`;
  const missing = typeof source.id === "number" && trackStructure.isSuccess && !trackStructure.data;

  return (
    <Page maxWidth="max-w-7xl" detail={source.title}>
      <div className="grid gap-5 lg:grid-cols-[1fr_300px]">
        <div className="min-w-0 space-y-3">
          <div ref={stage} className="relative aspect-video w-full overflow-hidden rounded-lg bg-black" onDoubleClick={() => void stage.current?.requestFullscreen()}>
            <canvas key={chosen} ref={canvas} className="absolute inset-0 size-full" />
            {missing ? <p className="absolute inset-0 grid place-items-center text-sm text-white/70">This track hasn&apos;t been listened to by the music model.</p> : null}
            {source.id === "demo" && !demoUrl ? <p className="absolute inset-0 grid place-items-center text-sm text-white/70">Rendering the demo track</p> : null}
          </div>
          {/* The sections, each as wide as it lasts and as bright as its energy. Click one to go there. */}
          <div className="flex h-7 w-full gap-px overflow-hidden rounded">
            {sections.map((section) => (
              <button
                key={section.index}
                type="button"
                title={`${section.type}, energy ${section.energy.toFixed(2)}`}
                onClick={() => seek(section.start)}
                className="h-full min-w-px hover:brightness-125"
                style={{ flexGrow: section.end - section.start, background: css(palettes[section.type][0], 0.25 + section.energy) }}
              />
            ))}
          </div>
          <div className="flex items-center gap-3">
            <Button size="icon" variant="brand" onClick={() => void toggle()} disabled={!src || !structure} aria-label={playing ? "Pause" : "Play"}>
              {playing ? <Pause /> : <Play />}
            </Button>
            <audio ref={audio} src={src ?? undefined} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} preload="auto" controls className="h-9 min-w-0 flex-1" />
            <Button size="icon" variant="ghost" onClick={() => void stage.current?.requestFullscreen()} aria-label="Full screen">
              <Maximize />
            </Button>
          </div>
          <p ref={readout} className="text-muted-foreground text-xs tabular-nums" />
        </div>

        <aside className="space-y-6">
          <section className="space-y-1">
            {visualisers.map((v) => (
              <button key={v.id} type="button" onClick={() => setChosen(v.id)} className={cn("block w-full rounded px-2 py-1.5 text-left", v.id === chosen ? "bg-accent" : "hover:bg-accent/60")}>
                <span className="block text-sm font-medium">{v.name}</span>
                <span className="text-muted-foreground block text-xs">{v.about}</span>
              </button>
            ))}
          </section>

          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-muted-foreground text-xs font-semibold tracking-widest uppercase">{visualiser.name} dials</h2>
              <Button size="sm" variant="ghost" onClick={() => setValues((all) => ({ ...all, [chosen]: defaults()[chosen]! }))}>
                <RotateCcw /> Reset
              </Button>
            </div>
            {Object.entries(visualiser.dials).map(([key, dial]) => {
              const value = values[chosen]![key]!;
              return (
                <label key={key} className="block space-y-1">
                  <span className="flex justify-between text-xs">
                    <span>{dial.label}</span>
                    <span className="text-muted-foreground tabular-nums">{value}</span>
                  </span>
                  <Slider min={dial.min} max={dial.max} step={dial.step} value={[value]} aria-label={dial.label} onValueChange={([next]) => setValues((all) => ({ ...all, [chosen]: { ...all[chosen]!, [key]: next! } }))} />
                </label>
              );
            })}
          </section>

          <section className="space-y-2">
            <h2 className="text-muted-foreground text-xs font-semibold tracking-widest uppercase">Track</h2>
            <button type="button" onClick={() => choose(demo)} className={cn("block w-full rounded px-2 py-1 text-left text-sm", source.id === "demo" ? "bg-accent" : "hover:bg-accent/60")}>
              {demo.title}
            </button>
            <Input placeholder="Find an analysed track" value={search} onChange={(event) => setSearch(event.target.value)} />
            <div className="max-h-72 overflow-y-auto">
              {tracks.data?.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => choose({ id: row.id, title: `${row.artist} · ${row.title}`, duration: row.duration })}
                  className={cn("block w-full rounded px-2 py-1 text-left text-sm", source.id === row.id ? "bg-accent" : "hover:bg-accent/60")}
                >
                  <span className="block truncate">{row.title}</span>
                  <span className="text-muted-foreground block truncate text-xs">
                    {row.artist}
                    {row.bpm ? ` · ${row.bpm} BPM` : ""}
                  </span>
                </button>
              ))}
              {tracks.data?.length === 0 ? <p className="text-muted-foreground px-2 text-xs">No analysed tracks yet. Set GRID_MODEL_DIR and run Analyse tracks.</p> : null}
            </div>
          </section>
        </aside>
      </div>
    </Page>
  );
}

/** 16-bit mono WAV of a rendered buffer, for an audio element to play. */
function toWav(buffer: AudioBuffer) {
  const samples = buffer.getChannelData(0);
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at: number, value: string) => [...value].forEach((char, i) => view.setUint8(at + i, char.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i]!)) * 0x7fff, true);
  return new Blob([view], { type: "audio/wav" });
}

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AppState } from "react-native";

import { cuesOf } from "~/lib/automix/cues";
import { comingUp, type MoveAhead } from "~/lib/automix/moment";
import { visualisers } from "~/lib/visualisers";
import { useWhileOpen } from "@/components/use-while-open";
import type { VisualFeed } from "@/components/visual-stage.dom";
import { useTRPC, type Track } from "@/lib/api";
import { look, useMix } from "@/lib/mixer";
import { hearDecks, positionNow, usePlayer } from "@/lib/player";
import { useSettings } from "@/lib/settings";

/** The visualiser chosen, and the way to the next one along, either way. */
export function useVisualiser() {
  const chosen = useSettings((state) => state.visualiser);
  const at = Math.max(0, visualisers.findIndex(({ id }) => id === chosen));
  const step = (by: 1 | -1) => useSettings.getState().change({ visualiser: visualisers[(at + by + visualisers.length) % visualisers.length]!.id });
  return { name: visualisers[at]!.name, step };
}

/** How fast the current track plays: not quite its own speed around a mix. */
const speedNow = () => look()?.[useMix.getState().live].speed ?? 1;

/**
 * What Now playing's Visual shows of `track`: `stage` is for the stage it is
 * drawn on (`visual-stage.dom.tsx`), which is told where the track is and
 * given its sound while the app is in front, and `moves` is what the mix does
 * next, as one nears.
 */
export function useVisual(track: Track) {
  const trpc = useTRPC();
  const visualiser = useSettings((state) => state.visualiser);
  const automix = useSettings((state) => state.automix);
  const playing = usePlayer((state) => state.playing && !state.loading);
  const position = usePlayer((state) => state.position);
  const isLinked = usePlayer((state) => state.link !== null);
  const mix = useMix((state) => state.mix);
  const partner = mix && (mix.swapped ? mix.from : mix.to);
  const structure = useQuery(trpc.library.structure.queryOptions({ trackId: track.id }, { staleTime: Infinity })).data ?? null;
  const partnerStructure = useQuery(trpc.library.structure.queryOptions({ trackId: partner?.id ?? 0 }, { enabled: partner !== null, staleTime: Infinity })).data ?? null;
  const onStage = useMemo(() => ({ structure, duration: track.duration }), [structure, track.duration]);
  // The desk can be a moment behind the track that is playing.
  const isMixing = mix !== null && (mix.swapped ? mix.to : mix.from).id === track.id;
  const mixing = useMemo(
    () => (isMixing && mix && partner ? { state: { plan: mix.plan, swapped: mix.swapped }, other: { structure: partnerStructure, duration: partner.duration } } : null),
    [isMixing, mix, partner, partnerStructure],
  );
  const cues = useMemo(() => (mix ? cuesOf(mix.plan) : []), [mix]);
  const [moves, setMoves] = useState<MoveAhead[]>([]);
  const stage = useRef<VisualFeed>(null);

  // The sound, and with it where the track is. It is stopped while the app is away.
  useEffect(() => {
    if (!playing || isLinked) return;
    let stop: (() => void) | undefined;
    const set = (state: string) => {
      stop?.();
      stop = state === "active" ? hearDecks((sound, rate) => stage.current?.feed?.(positionNow(), speedNow(), sound, rate, 1 / Math.max(0.05, usePlayer.getState().volume))) : undefined;
    };
    set(AppState.currentState);
    const listener = AppState.addEventListener("change", set);
    return () => {
      stop?.();
      listener.remove();
    };
  }, [playing, isLinked, automix]);

  useWhileOpen(
    () => {
      const now = positionNow();
      if (!playing || isLinked) stage.current?.feed?.(now, playing ? 1 : 0, null, 44100, 1);
      const next = isMixing && mix ? comingUp(mix, cues, now) : [];
      setMoves((last) => (JSON.stringify(last) === JSON.stringify(next) ? last : next));
    },
    100,
    playing,
    // Paused, a point moved to is drawn once.
    playing ? track.id : position,
  );

  return {
    stage: { ref: stage, visualiser, track: onStage, mix: mixing, playing },
    moves: mix && moves.length ? { moves, titles: { out: mix.from.title, into: mix.to.title } } : null,
  };
}

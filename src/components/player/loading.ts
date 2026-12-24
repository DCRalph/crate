import type { LoadStage } from "~/components/ui/load-line";
import { usePlayhead } from "./playhead";
import { useAsked, usePlayer } from "./store";

/** The list whose tracks are on their way. Nothing once something else was chosen in the meantime. */
const useAskedFor = () => {
  const asked = useAsked((state) => state.asked);
  const turn = usePlayer((state) => state.turn);
  return asked?.turn === turn ? asked : null;
};

/** How far the current track has got while it is wanted and not yet heard. Null once it sounds, or while paused. */
export function useTrackLoading(): LoadStage | null {
  const playing = usePlayer((state) => state.playing);
  const turn = usePlayer((state) => state.turn);
  const loadedTurn = usePlayhead((state) => state.turn);
  const loading = usePlayhead((state) => state.loading);
  if (!playing) return null;
  // Chosen this moment, and the engine hasn't taken it up yet.
  return loadedTurn === turn ? loading : "asked";
}

/** The same for the whole player, which also waits while a list's tracks are fetched to be played or queued. */
export function usePlayerLoading(): LoadStage | null {
  const track = useTrackLoading();
  return useAskedFor() ? "asked" : track;
}

/** The same for one list ("album:12"): from its Play key being pressed until its track sounds. */
export function useListLoading(from: string): LoadStage | null {
  const asked = useAskedFor();
  const track = useTrackLoading();
  const mine = usePlayer((state) => state.from === from);
  return asked?.from === from ? "asked" : mine ? track : null;
}

import { create } from "zustand";

import type { NoMix, Slot } from "~/lib/automix/desk";
import type { Channel } from "~/lib/automix/moves";
import type { MixPlan } from "~/lib/automix/plan";
import type { WebTrack } from "~/server/api/routers/library";
import { usePlayer } from "./store";

/** Both decks at one moment, for drawing them once a frame. */
export type Look = {
  /** How far into the current track it is, in seconds. */
  now: number;
  /** Whether a mix has the other deck running too. */
  isMixing: boolean;
  /** How fast the current track plays. Not 1 while it eases back from a mix. */
  speed: number;
  /** Where the mixer's knobs are, once there is a mixer. */
  channels: readonly [Channel, Channel] | null;
};

type Desk = {
  /** Which deck has the current track. They take turns: a mix leaves the next track on the other. */
  live: Slot;
  /** The mix out of the current track, planned or under way. `out` is the deck it leaves; `swapped` once the next track has taken over. */
  mix: { plan: MixPlan; from: WebTrack; to: WebTrack; out: Slot; swapped: boolean } | null;
  without: NoMix | null;
  /** The mix called off by hand: out of this play of the current track (the player's `turn`), into this one. */
  dropped: { turn: number; trackId: number } | null;
  /** The play of a track (the player's `turn`) that Next was pressed in, while the mix out of it is on its way. */
  skipping: number | null;
  /** Set by the engine; null before it is ready. */
  look: (() => Look) | null;
  /** Calls off the mix out of the current track. That one then plays to its end. Clearing `dropped` takes it back. */
  callOff: (() => void) | null;
  /** Has the current track mixed into the next as soon as that sounds right. False when the queue should just move on. */
  mixOn: (() => boolean) | null;
};

/** The two decks and the mix between them as the engine has them, for the Mix view. The engine owns the sound and keeps this up to date. */
export const useDesk = create<Desk>()(() => ({ live: 0, mix: null, without: null, dropped: null, skipping: null, look: null, callOff: null, mixOn: null }));

/** Next, as a person presses it. With Automix on, the first press asks for a mix, and the second doesn't wait for it. */
export function skip() {
  if (!useDesk.getState().mixOn?.()) usePlayer.getState().next();
}

/** Whether Next was pressed and the mix it asked for is still to come. */
export function useSkipping() {
  const turn = usePlayer((state) => state.turn);
  return useDesk(({ skipping, mix }) => skipping === turn && !mix?.swapped);
}

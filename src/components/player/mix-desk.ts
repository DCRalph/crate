import { create } from "zustand";

import type { Channel } from "~/lib/automix/moves";
import type { MixPlan } from "~/lib/automix/plan";
import type { WebTrack } from "~/server/api/routers/library";

/** One of the player's two decks. */
export type Slot = 0 | 1;

/** Why Automix has no mix into the next track: next on the same album, still being looked up, one of the two never analysed, or no place left to do it. */
export type NoMix = "album" | "loading" | "unheard" | "room";

/** Both decks at one moment, for drawing them once a frame. */
export type Look = {
  /** How far into the current track it is, in seconds. */
  now: number;
  /** How far the other deck's track is, while a mix has it running. */
  next: number | null;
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
  /** Set by the engine; null before it is ready. */
  look: (() => Look) | null;
  /** Calls off the mix out of the current track. That one then plays to its end. Clearing `dropped` takes it back. */
  callOff: (() => void) | null;
};

/** The two decks and the mix between them as the engine has them, for the Mix view. The engine owns the sound and keeps this up to date. */
export const useDesk = create<Desk>()(() => ({ live: 0, mix: null, without: null, dropped: null, look: null, callOff: null }));

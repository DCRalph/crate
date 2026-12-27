import { useMemo, useState } from "react";

import { laneTrack, ruledBy, type Slot } from "~/lib/automix/desk";
import { heardAlong, type Turned } from "~/lib/automix/heard";
import type { MixPlan } from "~/lib/automix/plan";
import type { Structure } from "~/lib/structure";

export type Two<T> = [T, T];
/** Where both decks are, how fast each plays, what a lane says until its track comes into sight, and the knobs a hand has. */
export type LanesFeed = { feed: (at: Two<number>, speed: Two<number>, waiting: Two<string | null>, turned: Two<Turned | null>) => void };
/** A deck's track as it is sent to a stage: plain, so that it can go into a page. */
export type StageLane = { duration: number; structure: Structure | null; coarse: number[] | null; bands: string | null };

/** What both of Mix's stages (`lanes-stage.dom.tsx`, and a TV's) draw from. `turn` takes the knobs a hand has, which are only worked through again once they have moved. */
export function useLanes({ lanes, plan, out }: { lanes: Two<StageLane | null>; plan: MixPlan | undefined; out: Slot }) {
  const [first, second] = lanes;
  const [turned, setTurned] = useState<Two<Turned | null>>([null, null]);
  const tracks = useMemo(() => [first, second].map((lane) => lane && laneTrack(lane.duration, lane.structure, lane.coarse, lane.bands)), [first, second]);
  const heard = useMemo(() => turned.map((hand, slot) => heardAlong(plan, slot === out ? "out" : "into", hand ?? undefined)), [plan, out, turned]);
  const ruled = useMemo(() => ruledBy(plan, out), [plan, out]);
  return {
    ruled,
    turn: (next: Two<Turned | null>) => setTurned((last) => (JSON.stringify(last) === JSON.stringify(next) ? last : next)),
    laneOf: (slot: Slot, at: number, speed: number, waiting: string | null) => {
      const [track, share] = [tracks[slot], heard[slot]];
      return track && share ? { track, heard: share, at, speed, waiting } : null;
    },
    /** Another object whenever there is something else to draw, for the one frame it takes while the music is paused. */
    drawn: useMemo(() => ({ tracks, heard, ruled }), [tracks, heard, ruled]),
  };
}

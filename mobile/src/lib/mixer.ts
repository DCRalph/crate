import { NativeModule, requireOptionalNativeModule } from "expo";
import type { AudioStatus } from "expo-audio";
import { create } from "zustand";

import type { NoMix } from "~/lib/automix/desk";
import { headroom, type Channel } from "~/lib/automix/moves";
import type { MixPlan, MixTrack } from "~/lib/automix/plan";
import { clientFor, type Track } from "./api";
import { scriptOf, type MixScript } from "./mix-script";
import type { Server } from "./servers";

// Automix on the phone. The native side (`modules/mixer`) is two decks and a
// mixer that runs a mix by itself, on the beat, with the phone locked. Which
// tracks and how is worked out here with the website's own planner. A build
// without the module has no Automix.

/** What a deck says of itself: the part of expo-audio's status the player reads. */
export type DeckStatus = Pick<AudioStatus, "currentTime" | "duration" | "playing" | "isLoaded" | "didJustFinish">;
type About = { title: string; artist: string; albumTitle: string; artworkUrl?: string };
/** A deck as the player works it: one of expo-audio's players, or one of the mixer's. */
export type Deck = {
  play: () => void;
  pause: () => void;
  replace: (source: { uri?: string; headers?: Record<string, string> }) => void;
  seekTo: (seconds: number) => Promise<void>;
  volume: number;
  readonly currentTime: number;
  readonly duration: number;
  readonly playing: boolean;
  readonly isLoaded: boolean;
  setActiveForLockScreen: (active: boolean, about: About, options: { isLiveStream: boolean }) => void;
  updateLockScreenMetadata: (about: About) => void;
  clearLockScreenControls: () => void;
};

/** What became of a mix. `sought` is a point moved to from the lock screen, which ends any mix. */
export type MixEvent = { state: "started" | "swapped" | "done" | "dropped" | "sought"; position: number };

declare class Mixer extends NativeModule<{ onStatus: (status: DeckStatus & { slot: number }) => void; onMix: (event: MixEvent) => void }> {
  load(slot: number, uri: string): void;
  play(slot: number): void;
  pause(slot: number): void;
  seek(slot: number, seconds: number): void;
  setVolume(slot: number, volume: number): void;
  empty(): void;
  arm(script: MixScript): void;
  disarm(gently: boolean): void;
  hurry(): void;
  look(): number[];
  listen(on: boolean): void;
  heard(): { samples: string; rate: number };
  showTrack(slot: number, track: { title: string; artist: string; album: string }): void;
  showCover(uri: string): void;
  clearScreen(): void;
}
const native = requireOptionalNativeModule<Mixer>("Mixer");

/** Whether this build can mix. */
export const canMix = native !== null;

/** Both decks this moment: where each track is, how fast it plays, whether it does, and where its channel's knobs are. */
export function look(): [DeckLook, DeckLook] | null {
  const values = native?.look();
  if (!values?.length) return null;
  const deck = (slot: 0 | 1): DeckLook => {
    const [fader = 1, low = 0, mid = 0, high = 0, filter = 0] = values.slice(6 + slot * 5, 11 + slot * 5);
    return { at: values[slot]!, speed: values[2 + slot]!, playing: values[4 + slot] === 1, channel: { fader, low, mid, high, filter } };
  };
  return [deck(0), deck(1)];
}
export type DeckLook = { at: number; speed: number; playing: boolean; channel: Channel };

/** The mixer's two decks, for the player to use in place of expo-audio's. `onStatus` hears both. */
export function mixerDecks(onStatus: (slot: 0 | 1, status: DeckStatus) => void): [Deck, Deck] {
  const states: [DeckStatus, DeckStatus] = [silent, silent];
  const make = (slot: 0 | 1): Deck => {
    let volume = 1;
    return {
      play: () => native?.play(slot),
      pause: () => native?.pause(slot),
      replace: ({ uri }) => {
        states[slot] = silent;
        if (uri) native?.load(slot, uri);
      },
      seekTo: async (seconds) => native?.seek(slot, seconds),
      get volume() {
        return volume;
      },
      set volume(to) {
        volume = to;
        native?.setVolume(slot, to * headroom);
      },
      get currentTime() {
        return look()?.[slot].at ?? 0;
      },
      get duration() {
        return states[slot].duration;
      },
      get playing() {
        return states[slot].playing;
      },
      get isLoaded() {
        return states[slot].isLoaded;
      },
      setActiveForLockScreen: (_active, about) => native?.showTrack(slot, { title: about.title, artist: about.artist, album: about.albumTitle }),
      updateLockScreenMetadata: ({ artworkUrl }) => artworkUrl && native?.showCover(artworkUrl),
      clearLockScreenControls: () => native?.clearScreen(),
    };
  };
  native?.removeAllListeners("onStatus");
  native?.addListener("onStatus", ({ slot, ...status }) => {
    if (slot !== 0 && slot !== 1) return;
    states[slot] = status;
    onStatus(slot, status);
  });
  return [make(0), make(1)];
}
const silent: DeckStatus = { currentTime: 0, duration: 0, playing: false, isLoaded: false, didJustFinish: false };

export const onMix = (heard: (event: MixEvent) => void) => native?.addListener("onMix", heard);
/** Lets go of both tracks, once the player has gone back to expo-audio's decks. */
export const emptyMixer = () => native?.empty();
/** Has the mixer keep what it plays for `heardNow`, or stop. */
export const listen = (on: boolean) => native?.listen(on);
/** The sound since it was last asked for, as 16-bit samples in base64. */
export const heardNow = () => native?.heard() ?? null;

type Mix = { plan: MixPlan; from: Track; to: Track; out: 0 | 1; started: boolean; swapped: boolean };

/** The mix out of the current track, planned or under way, for the player and Now playing. */
export const useMix = create<{
  mix: Mix | null;
  without: NoMix | null;
  /** The next track a mix into was called off by hand, in this play of the current one (`turn`). */
  dropped: { turn: number; trackId: number } | null;
  /** Which deck has the current track. They take turns. */
  live: 0 | 1;
}>()(() => ({ live: 0, mix: null, without: null, dropped: null }));

/** Has the mixer make a mix once the track on deck `out` gets there. */
export function armMix(plan: MixPlan, from: Track, to: Track, out: 0 | 1) {
  native?.arm(scriptOf(plan, out));
  useMix.setState({ mix: { plan, from, to, out, started: false, swapped: false }, without: null });
}

/** Calls off the mix. `gently`: what can already be heard fades out, and the current track goes back to its own speed bit by bit. */
export function dropMix(gently: boolean) {
  const { mix } = useMix.getState();
  if (!mix) return;
  native?.disarm(gently);
  // After the swap there is nothing to call off gently: the last track is on its way out.
  if (!gently || !mix.swapped) useMix.setState({ mix: null });
}

/** The next track takes over now. False when there is no mix far enough along for that. */
export function hurryMix() {
  const { mix } = useMix.getState();
  if (!mix?.started || mix.swapped) return false;
  native?.hurry();
  return true;
}

/** What the planner needs of a track, kept for the tracks last asked about. Null for one the server never analysed. */
const known = new Map<string, Promise<MixTrack | null>>();
export function mixTrack(server: Server, track: Track) {
  const key = `${server.id}:${track.id}`;
  const asked = known.get(key);
  if (asked) return asked;
  const { library } = clientFor(server);
  const input = { trackId: track.id };
  const answer = Promise.all([library.structure.query(input), library.waveform.query(input)]).then(([structure, peaks]) => (structure && peaks ? { structure, peaks, duration: track.duration, key: track.key } : null));
  known.set(key, answer);
  // Asked again next time: the server was out of reach.
  answer.catch(() => known.delete(key));
  if (known.size > 40) known.delete(known.keys().next().value!);
  return answer;
}

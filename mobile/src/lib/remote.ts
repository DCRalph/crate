import { NativeModule, requireOptionalNativeModule } from "expo";

// The buttons on the lock screen, Control Centre, headphones and a car. The
// native side is `modules/remote-controls`. For the phone's own music the
// audio library does play, pause and seeking itself, and only Next and
// Previous come here; linked to another device, they all do. A no-op on a
// build without the module.

/** What the device the phone is linked to has on, for the lock screen. Times are in seconds. */
export type LinkedTrack = {
  title: string;
  artist: string;
  album: string;
  cover: { uri: string; headers: Record<string, string> };
  duration: number;
  position: number;
  playing: boolean;
  loading: boolean;
  /** Whether to hold on to the lock screen, by playing silence. That also keeps the app running with the phone locked. */
  hold: boolean;
};

type Buttons = {
  onNext: () => void;
  onPrevious: () => void;
  onPlay: () => void;
  onPause: () => void;
  onToggle: () => void;
  onSeek: (to: { position: number }) => void;
};

declare class RemoteControls extends NativeModule<Buttons> {
  setEnabled(next: boolean, previous: boolean): void;
  showLinked(track: LinkedTrack): void;
  hideLinked(): void;
  keepAwake(on: boolean): void;
}

const native = requireOptionalNativeModule<RemoteControls>("RemoteControls");

export const onRemote = <Button extends keyof Buttons>(button: Button, pressed: Buttons[Button]) => native?.addListener(button, pressed);
/** Greys out a button that would do nothing. */
export const setRemoteEnabled = (next: boolean, previous: boolean) => native?.setEnabled(next, previous);
export const showLinked = (track: LinkedTrack) => native?.showLinked(track);
export const hideLinked = () => native?.hideLinked();

let underway = 0;
/** Keeps the app running until `work` is done, or for as long as iOS allows (about half a minute). With the phone locked and nothing sounding it would be stopped where it is, and a track on its way would never arrive. */
export async function awake<Result>(work: Promise<Result>) {
  if (!underway++) native?.keepAwake(true);
  try {
    return await work;
  } finally {
    if (!--underway) native?.keepAwake(false);
  }
}

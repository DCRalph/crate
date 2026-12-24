import { coverSource } from "./media";
import { usePlayer } from "./player";
import { hideLinked, onRemote, setRemoteEnabled, showLinked } from "./remote";
import { useServers } from "./servers";

// The lock screen while the phone is linked to another device: it shows what
// that device has on, and its buttons work that device. The phone's own music
// is put there by the player.

/** How long a paused device keeps the lock screen, and the app running to follow it. After that Play still works, but what is done on the other device doesn't show until the app is back. */
const pausedFor = 10 * 60_000;
/** Changes this close together are shown as one. Longer than expo-audio takes to give up the phone's sound after a pause (100 ms), so that linking doesn't lose the lock screen straight away. */
const gatherMs = 300;

let holding = false;
/** Whether the lock screen is held for the linked device. The app then runs on with the phone locked. */
export const isHoldingLockScreen = () => holding;

/** Keeps the lock screen up to date with the linked device, and answers its buttons. `onHold` is told when holding it begins or ends. Call once, at launch. */
export function watchLockScreen(onHold: () => void) {
  let soon: ReturnType<typeof setTimeout> | undefined;
  let letGo: ReturnType<typeof setTimeout> | undefined;

  const hold = (now: boolean) => {
    clearTimeout(letGo);
    letGo = undefined;
    if (holding === now) return;
    holding = now;
    onHold();
  };

  const draw = () => {
    soon = undefined;
    const { link, queue, index, playing, loading, position, duration, repeat } = usePlayer.getState();
    const server = useServers.getState().servers.find((candidate) => candidate.id === link?.serverId);
    const track = queue[index];
    if (!link || !server || !track) {
      hideLinked();
      return hold(false);
    }
    if (playing) hold(true);
    else if (holding) {
      letGo ??= setTimeout(() => {
        hold(false);
        draw();
      }, pausedFor);
    }
    const { uri, headers } = coverSource(server, "album", track.albumId, 600);
    showLinked({ title: track.title, artist: track.artistName, album: track.albumName, cover: { uri, headers }, duration, position, playing, loading, hold: holding });
    setRemoteEnabled(index < queue.length - 1 || (repeat === "all" && queue.length > 1), true);
  };

  onRemote("onNext", () => usePlayer.getState().next());
  onRemote("onPrevious", () => usePlayer.getState().previous());
  // These come only while linked. What is asked for may already be so, when the other device got there first.
  const setPlaying = (wanted: boolean) => usePlayer.getState().playing !== wanted && usePlayer.getState().toggle();
  onRemote("onPlay", () => setPlaying(true));
  onRemote("onPause", () => setPlaying(false));
  onRemote("onToggle", () => usePlayer.getState().toggle());
  onRemote("onSeek", ({ position }) => usePlayer.getState().seek(position));

  usePlayer.subscribe((now, was) => {
    if (!now.link) {
      // At once, so as not to take down the phone's own music, which may be about to play.
      if (was.link) {
        clearTimeout(soon);
        draw();
      }
      return;
    }
    const isSame = now.link === was.link && now.queue === was.queue && now.index === was.index && now.playing === was.playing && now.loading === was.loading && now.repeat === was.repeat;
    // The lock screen runs its own clock. A jump in time is a seek, or the same track started over.
    if (isSame && Math.abs(now.position - was.position) < 1.5) return;
    soon ??= setTimeout(draw, gatherMs);
  });
  if (usePlayer.getState().link) draw();
}

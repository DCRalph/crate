import { toast } from "sonner";

import type { TRPCClient } from "@trpc/client";
import { followDeck, type Following } from "~/lib/deck-follow";
import type { RackNews } from "~/lib/deck-link";
import type { AppRouter } from "~/server/api/root";
import { startTrackAt, takeStartAt, usePlayhead } from "./playhead";
import { usePlayer } from "./store";

// This tab linked to another device's deck: everything played, queued and
// turned here happens there, and this tab makes no sound. The player store
// then holds what that device has on, so the whole app reads and works it as
// ever; `~/lib/deck-follow` carries the changes both ways.

let following: Following | null = null;

/** Kept for the tab, so a page loaded again is still linked. */
const linkKey = "crate-link";

/** How far into its track the device this tab is linked to is, in seconds. */
export const linkedPosition = () => following?.position() ?? 0;
export const linkedSeek = (seconds: number) => following?.seek(seconds);

/**
 * Links this tab to a deck. What is on there is taken up. If nothing is
 * playing there, what is on here goes along (`bring`). What this tab had on
 * is put aside, to come back to.
 */
export function linkTo({ id, name }: { id: string; name: string }, bring = false) {
  const player = usePlayer.getState();
  const { queue, index, lineup, from, queuedAt, repeat, volume, volumeBeforeMute } = player;
  const track = queue[index];
  const seconds = usePlayhead.getState().position();
  if (bring && track) startTrackAt(track.id, seconds);
  usePlayer.setState({
    // Going straight from one device to another keeps what was put aside first.
    link: { id, name, ...(player.link ? { own: player.link.own, seconds: player.link.seconds } : { own: { queue, index, lineup, from, queuedAt, repeat, volume, volumeBeforeMute }, seconds }) },
    turn: player.turn + 1,
    sleep: null,
    ...(bring ? {} : { queue: [], index: 0, lineup: null, from: null, playing: false }),
  });
}

/** Plays here again: what this tab had on before is back, paused where it was. The other device carries on by itself. */
export function unlink() {
  const { link, turn } = usePlayer.getState();
  if (!link) return;
  const { own, seconds } = link;
  const track = own.queue[own.index];
  if (track) startTrackAt(track.id, seconds);
  usePlayer.setState({ ...own, link: null, playing: false, turn: turn + 1 });
}

/** Follows whichever deck this tab is linked to, from now until the returned function is called. `news` gives the latest of the rack. */
export function followLink(client: TRPCClient<AppRouter>, news: () => RackNews | null) {
  const follow = (deckId: string | undefined) => {
    following?.stop();
    following = null;
    if (!deckId) return;
    following = followDeck({
      id: deckId,
      bring: usePlayer.getState().queue.length > 0,
      send: (input) => client.decks.send.mutate(input),
      queue: (input) => client.decks.queue.query(input),
      read: usePlayer.getState,
      startMs: () => {
        const { queue, index } = usePlayer.getState();
        const track = queue[index];
        return track ? takeStartAt(track.id) * 1000 : 0;
      },
      draw: ({ queue, loading, ...now }) => {
        const { index, lineup, turn, sleep } = usePlayer.getState();
        const isNext = queue !== undefined || index !== now.index;
        usePlayer.setState({ ...now, ...(queue && { queue, lineup: lineup && queue, from: null }), ...(now.volume > 0 && { volumeBeforeMute: now.volume }) });
        // How much has been fetched is that device's business, so all of the track is drawn alike.
        usePlayhead.setState({ turn, loading: loading ? "answered" : null, fetched: Infinity });
        // The track the sleep timer was waiting for has ended. After this, so that it counts as done here.
        if (isNext && now.playing && sleep?.choice === "track") {
          queueMicrotask(() => {
            usePlayer.getState().setPlaying(false);
            usePlayer.getState().setSleep(null);
          });
        }
      },
      lost: () => {
        const name = usePlayer.getState().link?.name;
        unlink();
        toast(`The link to ${name} ended. This plays here again.`);
      },
      failed: (message) => toast.error(message),
    });
    const latest = news();
    if (latest) following.hear(latest);
  };

  // What is on there is taken up again. This browser's own queue has just been read back, and isn't to be sent there.
  const kept = sessionStorage.getItem(linkKey);
  if (kept) linkTo(JSON.parse(kept) as { id: string; name: string });
  follow(usePlayer.getState().link?.id);
  const off = usePlayer.subscribe((now, was) => {
    if (now.link?.id === was.link?.id) return following?.changed();
    if (now.link) sessionStorage.setItem(linkKey, JSON.stringify({ id: now.link.id, name: now.link.name }));
    else sessionStorage.removeItem(linkKey);
    follow(now.link?.id);
  });
  return {
    hear: (latest: RackNews) => following?.hear(latest),
    stop: () => {
      off();
      following?.stop();
      following = null;
    },
  };
}

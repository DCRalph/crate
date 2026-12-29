import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { Alert, AppState } from "react-native";
import { create } from "zustand";

import { followDeck, type Following } from "~/lib/deck-follow";
import { linkDeck, reportedQueue, type DeckOrder, type RackDeck, type RackNews } from "~/lib/deck-link";
import { clientFor } from "./api";
import { device } from "./layout";
import { isHoldingLockScreen, watchLockScreen } from "./lock-screen";
import { positionNow, usePlayer } from "./player";
import { activeServer, useServers, type Server } from "./servers";
import { useSettings } from "./settings";

/** What is on the person's other devices, and when that was true by this phone's clock. Null before the server has said (`at` is then 0), and while it can't be reached. */
export const useRack = create<{ decks: RackDeck[] | null; at: number }>()(() => ({ decks: null, at: 0 }));

/** Another device that is playing, or failing that one that could. */
export const useElsewhere = () => useRack((state) => state.decks?.find((deck) => deck.playing && deck.track) ?? state.decks?.find((deck) => deck.controls));

/** This phone's deck on a server: the same each time the app opens, and no other phone's. */
const deckIdOf = (server: Server) => bytesToHex(sha256(utf8ToBytes(`deck:${server.token}`))).slice(0, 32);

/** Does what another device asked of this phone. */
function act(server: Server, order: DeckOrder) {
  const player = usePlayer.getState();
  switch (order.type) {
    case "play":
      return player.playing ? undefined : player.toggle();
    case "pause":
      return player.playing ? player.toggle() : undefined;
    case "next":
      return player.next();
    case "previous":
      player.previous();
      return usePlayer.getState().playing ? undefined : usePlayer.getState().toggle();
    case "seek":
      return player.seek(order.positionMs / 1000);
    case "volume":
      return player.setVolume(order.volume);
    case "repeat":
      return player.setRepeat(order.repeat);
    case "jump":
      // Counted in the queue as it was reported, which for a very long one is only part of it.
      return player.goTo(order.index + reportedQueue(player.queue.length, player.index).from, order.positionMs / 1000, order.playing);
    case "load":
      return order.tracks.length ? player.takeOn(server, order.tracks, order.index, order.positionMs / 1000, order.playing) : undefined;
    case "queue":
      return order.tracks.length ? player.arrange(order.tracks, order.index) : player.stop();
    case "clear":
      return player.stop();
  }
}

const nothing: { id: number }[] = [];
/** What a phone with nothing on says. */
const emptyState = { index: 0, positionMs: 0, durationMs: 0, playing: false, loading: false, repeat: "off", volume: 1, canSkip: false, blocked: false, used: true, browser: null } as const;
/** The same from one that is leaving. `done` is past anything it was asked, none of which it will do. */
const empty = { ...emptyState, done: Number.MAX_SAFE_INTEGER, trackIds: [] };

/** The device this phone is linked to, being followed: what is done here is done there. The latest of the rack is kept for it. */
let following: Following | null = null;
let latest: RackNews | null = null;

/** Follows the deck the phone is linked to, or none. The player then shows what that device has on. */
function follow() {
  following?.stop();
  following = null;
  const { link, queue } = usePlayer.getState();
  const server = useServers.getState().servers.find((candidate) => candidate.id === link?.serverId);
  if (!link || !server) return;
  following = followDeck({
    id: link.id,
    bring: queue.length > 0,
    send: (input) => clientFor(server).decks.send.mutate(input),
    queue: (input) => clientFor(server).decks.queue.query(input),
    read: () => {
      const { queue, index, chosen, playing, volume, repeat } = usePlayer.getState();
      return { queue, index, turn: chosen, playing, volume, repeat };
    },
    startMs: () => usePlayer.getState().position * 1000,
    draw: ({ queue, ...now }) => {
      const track = (queue ?? usePlayer.getState().queue)[now.index];
      usePlayer.setState({ ...now, ...(queue && { queue, from: null, unshuffled: null }), position: following?.position() ?? 0, duration: track?.duration ?? 0 });
    },
    lost: () => {
      usePlayer.getState().unlink();
      Alert.alert(`The link to ${link.name} ended`, `This ${device} plays its own music again.`);
    },
    failed: (message) => Alert.alert("That didn't work", message),
  });
  if (latest) following.hear(latest);
}

/** Puts this phone on a server's rack and keeps `useRack` up to date with the rest of it. */
const linkTo = (server: Server) =>
  linkDeck({
    id: deckIdOf(server),
    report: (input) => clientFor(server).decks.report.mutate(input),
    listen: (input, signal) => clientFor(server).decks.listen.mutate(input, { signal }),
    act: (order) => act(server, order),
    read: () => {
      const player = usePlayer.getState();
      // Linked, it has nothing on itself: it all plays on the other device.
      if (player.link) return { queue: nothing, state: { ...emptyState, linkedTo: player.link.id } };
      // A queue from another server is none of this one's.
      const queue = player.serverId === server.id ? player.queue : nothing;
      const { index, playing, loading, duration, volume, repeat } = player;
      const isOn = queue.length > 0;
      return {
        queue,
        state: {
          index: isOn ? index : 0,
          positionMs: isOn ? Math.max(0, positionNow() * 1000) : 0,
          durationMs: isOn ? duration * 1000 : 0,
          playing: isOn && playing,
          loading: isOn && playing && loading,
          volume,
          repeat,
          canSkip: index < queue.length - 1 || (repeat === "all" && queue.length > 1),
          blocked: false,
          used: true,
          browser: null,
          linkedTo: null,
        },
      };
    },
    onRack: (news) => {
      latest = news;
      if (news) following?.hear(news);
      useRack.setState(news ? { decks: news.rack, at: news.at } : { decks: null, at: Date.now() });
    },
  });

/**
 * Keeps the phone on the rack of the server in use while the app is open or
 * playing, here or on the device it is linked to. Otherwise iOS stops the
 * app's code, so it leaves: its deck then shows as asleep on the others, which
 * can pick up from it but not control it. With sharing turned off in Settings
 * it isn't there at all, nor linked to another device.
 */
export function watchDecks() {
  let on: { server: Server; link: ReturnType<typeof linkDeck> } | null = null;
  const settle = () => {
    const server = activeServer();
    const isHere = AppState.currentState === "active" || (usePlayer.getState().playing && !usePlayer.getState().link) || isHoldingLockScreen();
    const shares = useSettings.getState().syncQueue;
    if (!shares) usePlayer.getState().unlink();
    const wanted = server && isHere && shares ? server : null;
    if (on?.server === wanted || (!on && !wanted)) return;
    on?.link.stop();
    // With nothing on it the server lets go of the deck, rather than keeping it as asleep.
    if (on && !shares) void clientFor(on.server).decks.report.mutate({ ...empty, id: deckIdOf(on.server) }).catch(() => undefined);
    if (on && on.server.id !== wanted?.id) useRack.setState({ decks: null, at: 0 });
    on = wanted && { server: wanted, link: linkTo(wanted) };
  };
  settle();
  follow();
  watchLockScreen(settle);
  // A linked deck's clock runs on that device, and is read off it here.
  setInterval(() => {
    const { link, playing, loading } = usePlayer.getState();
    if (following && link && playing && !loading) usePlayer.setState({ position: following.position() });
  }, 500);
  AppState.addEventListener("change", settle);
  useServers.subscribe(settle);
  useSettings.subscribe((now, was) => {
    if (now.syncQueue !== was.syncQueue) settle();
  });
  usePlayer.subscribe((now, was) => {
    if (now.link?.id !== was.link?.id) follow();
    else if (now.sought !== was.sought) following?.seek(now.position);
    following?.changed();
    if (now.playing !== was.playing || now.link !== was.link) settle();
    // Linked, all of it is another deck's.
    if (now.link && now.link === was.link) return;
    const isSame = now.queue === was.queue && now.index === was.index && now.playing === was.playing && now.loading === was.loading && now.volume === was.volume && now.repeat === was.repeat && now.link === was.link;
    // A jump in time is a seek, or the same track started over.
    if (!isSame || Math.abs(now.position - was.position) > 1.5) on?.link.changed();
  });
}

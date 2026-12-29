import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import { Directory, File, Paths } from "expo-file-system";
import { Platform } from "react-native";
import { create } from "zustand";

import type { NoMix } from "~/lib/automix/desk";
import { isNextOnAlbum, planMix } from "~/lib/automix/plan";
import { levelFor } from "~/lib/replay-gain";
import { shuffled } from "~/lib/shuffle";
import { clientFor, type Track } from "./api";
import { downloadOf, latestOf, useDownloads } from "./downloads";
import { toBase64 } from "./format";
import { coverSource, rankOf, sentAs, streamUrl } from "./media";
import { armMix, canMix, dropMix, emptyMixer, endTail, heardNow, hurryMix, listen, mixerDecks, mixTrack, onMix, useMix, type Deck, type DeckStatus, type MixEvent } from "./mixer";
import { answers, useNetwork } from "./network";
import { fetchRecent, forgetTrack, recentOf, touchRecent, trimRecent } from "./recent";
import { awake, setRemoteEnabled } from "./remote";
import { openSealed } from "./sealed";
import { authHeaders, useServers, type Server } from "./servers";
import { useSettings } from "./settings";

export type Repeat = "off" | "all" | "one";
/** A queue saved from another of the person's devices, to carry on from. */
export type Offer = { serverId: string; tracks: Track[]; index: number; position: number; device: string | null; changedAt: string };

/** What the phone had on when it was linked to another device, to put back afterwards. */
type Own = Pick<Player, "queue" | "index" | "serverId" | "from" | "repeat" | "unshuffled" | "position" | "volume">;
/** Another device's deck, on one of the person's servers. */
type Linked = { id: string; name: string; serverId: string };

type Player = {
  /**
   * The device this phone is linked to (`decks.ts`), and what was on here
   * before. All the rest is then what that device has on: changing it here
   * changes it there, and the phone makes no sound. Null when it plays itself.
   */
  link: (Linked & { own: Own }) | null;
  /** Counts the times a track was chosen, and a point moved to in one, while linked: what the other device is told of. */
  chosen: number;
  sought: number;
  /** What plays, in order, and the server it is from. */
  queue: Track[];
  index: number;
  serverId: string | null;
  /** Where the queue was played from ("album:12"), so that page's Play key knows it is the one playing. */
  from: string | null;
  repeat: Repeat;
  /** The queue as it was before it was shuffled, to put back. Null when it isn't shuffled. */
  unshuffled: Track[] | null;
  playing: boolean;
  /** A track has been asked for and its sound hasn't started: arriving, being opened, or buffering. */
  loading: boolean;
  /** Seconds. */
  position: number;
  duration: number;
  /** 0 to 1, on top of the phone's own volume. Only another device turns it down (`decks.ts`), and it is full again when the app next opens. */
  volume: number;
  offer: Offer | null;
  play: (server: Server, tracks: Track[], startAt?: number, from?: string) => void;
  toggle: () => void;
  /** On to the next track. With Automix on it is mixed in at the first good place, within seconds; pressed again meanwhile, it is on at once. */
  next: () => void;
  previous: () => void;
  jump: (index: number) => void;
  seek: (seconds: number) => void;
  /** Puts tracks into the queue before the one at `at`, which is after the one playing. With nothing playing, or a queue from another server, it plays them. */
  insert: (server: Server, tracks: Track[], at: number) => void;
  /** The same, straight after the one playing. */
  playNext: (server: Server, tracks: Track[]) => void;
  /** The same, at the end of the queue. */
  enqueue: (server: Server, tracks: Track[]) => void;
  /** Moves a track that is still to come to another place in the queue, as it is once the track is out of it. */
  move: (from: number, to: number) => void;
  removeAt: (index: number) => void;
  /** Takes on a queue as another device left it, `at` seconds in, playing or waiting for Play. */
  takeOn: (server: Server, tracks: Track[], index: number, at: number, playing: boolean) => void;
  /** Goes to a place in the queue, `at` seconds in, playing or waiting for Play. */
  goTo: (index: number, at: number, playing: boolean) => void;
  /** Changes what is queued around the current track, which plays on. If it isn't among `tracks`, the one at `index` takes its place. */
  arrange: (tracks: Track[], index: number) => void;
  setVolume: (volume: number) => void;
  setRepeat: (repeat: Repeat) => void;
  toggleShuffle: () => void;
  /** Brings back the queue the app had when it was last open, paused where it was. */
  restore: () => void;
  /** Asks the server whether another device has saved a queue since this one did, and offers it if so. */
  checkOffer: () => Promise<void>;
  acceptOffer: () => void;
  dismissOffer: () => void;
  /** Links the phone to another device's deck. With `bring` what is on here goes along; otherwise what is on there is taken up. */
  linkTo: (to: Linked, bring?: boolean) => void;
  /** Plays on the phone again: what was on it before is back, paused where it was. The other device carries on by itself. */
  unlink: () => void;
  /** Stops and empties the queue, for when the phone leaves the server it came from. */
  stop: () => void;
  /** Calls off the mix into the next track, which then follows on by itself. `false` takes that back. */
  callOffMix: (off: boolean) => void;
};

/** A play counts once the listener is this far in: half the track, or four minutes. */
const playedAfter = (duration: number) => Math.min(duration / 2, 240);
/** Previous goes back a track only this early in one. Later than that it starts the track over. */
const restartAfter = 3;
/** With no crossfade, the next track is started this long before the last one ends: about what starting it takes. */
const gaplessLead = 0.085;
/** The same for the mixer's decks, which are quicker off the mark. */
const mixerLead = 0.02;
/** The soonest a mix is planned for, in seconds from now, and one that was asked for by skipping. */
const planAhead = 3;
const skipAhead = 2;
/** Where a track is in a list: that very one, as a queue may have a track twice, or in a queue brought back at launch, whose lists were saved apart, the first like it. */
const placeOf = (tracks: Track[], track: Track) => {
  const at = tracks.indexOf(track);
  return at < 0 ? tracks.findIndex(({ id }) => id === track.id) : at;
};
/** How long the old decks are given to let go of the sound before the mixer takes it. expo-audio gives up the phone's sound 100 ms after its last pause, whoever has it by then. */
const letGoMs = 250;
/** How long before a handover the end of the track is watched closely. */
const watchFrom = 1.5;

/**
 * Two audio players, so that the next track can be loaded and waiting on the
 * one that isn't sounding. `live` is the one that is. At the end of a track
 * the other is started as the first runs out (no gap), or under it while the
 * first fades (crossfade), and they change places.
 *
 * With Automix on they are the native mixer's decks instead (`mixer.ts`),
 * which run the mixes between them by themselves and say when they are done.
 */
let decks: [Deck, Deck] | null = null;
/** expo-audio's players, once made. Kept while the mixer's decks are in use. */
let players: [AudioPlayer, AudioPlayer] | null = null;
let live: 0 | 1 = 0;
/** Counts loads and handovers, so anything slow that finishes after one knows it is stale. */
let turn = 0;
/** Whether the live deck holds the current track. False for a queue brought back at launch, until Play. */
let loaded = false;
/** The queue position the spare deck has loaded and waiting. */
let ready: { index: number; trackId: number } | null = null;
let counted = false;
/** Where to move to once a freshly loaded track can be moved in. */
let pendingSeek = 0;
/** Tracks in a row that couldn't be had, and where the first of them was, to go back to if none of the rest can be either. */
let failures = 0;
let lost: { track: Track; position: number } | null = null;
/** When the track was last moved in. The deck gives its old place for a moment after. */
let soughtAt = 0;
let watching: ReturnType<typeof setInterval> | null = null;
let fading: { timer: ReturnType<typeof setInterval>; out: Deck; into: Deck; level: number } | null = null;
let afterHandover: ReturnType<typeof setTimeout> | null = null;

/** Whether tracks play through the mixer. */
const isMixing = () => canMix && useSettings.getState().automix;

/** The quality a stream is asked for at, on the connection the phone has now. */
const streamQuality = () => (useNetwork.getState().mobileData ? useSettings.getState().streamQualityMobile : useSettings.getState().streamQuality);

/** Where tracks are opened into to be played. Emptied of everything but what is playing as the queue moves on. */
const openDirectory = () => new Directory(Paths.cache, "playing");
/** What the files a track is opened into are named from. The rest of the name is what it arrived as, and the kind of audio inside. */
const openName = (serverId: string, trackId: number) => `${serverId.replace(/\W/g, "").slice(-12)}-${trackId}-`;

/** A track as it is on the phone, sealed: downloaded, or kept from when it was played. */
type Copy = { sealed: File; sent: string; suffix: string };

/** Opens a copy to be played. An opened file only exists while it plays. */
async function opened(server: Server, track: Track, { sealed, sent, suffix }: Copy) {
  const directory = openDirectory();
  if (!directory.exists) directory.create({ intermediates: true });
  const out = new File(directory, `${openName(server.id, track.id)}${sent.replace("@", "-")}.${suffix}`);
  // Asked for again while it is still being opened (skipping to a track that was being got ready): the same work answers both.
  const underway = opening.get(out.name);
  if (underway) return underway;
  if (out.exists) return { uri: out.uri };
  const work = openSealed(sealed, out, server.sealKey)
    .then(() => ({ uri: out.uri }))
    .catch((failure: unknown) => {
      // Half a file would be taken for a whole one next time.
      if (out.exists) out.delete();
      throw failure;
    })
    .finally(() => opening.delete(out.name));
  opening.set(out.name, work);
  return work;
}
/** Tracks being opened now, by the file they end up in. */
const opening = new Map<string, Promise<{ uri: string }>>();

type Source = Parameters<Deck["replace"]>[0];
/**
 * What an audio player is given for a track. The best copy on the phone is
 * played if it is as good as what would be streamed now, or if it is a
 * download and Settings doesn't say to stream over those on Wi-Fi. Anything
 * else is fetched: sealed, kept (`recent.ts`) and opened when streams are
 * encrypted, which is the default, and whenever Automix is on, as the mixer
 * needs a whole file; otherwise it plays straight from the server as it
 * arrives. A copy that is here but not as good still plays when the server
 * doesn't answer, or hasn't sent the better one in `patience` seconds.
 * `isDownloadGood` is false once the download has turned out not to open.
 */
async function sourceFor(server: Server, track: Track, patience: number, isDownloadGood = true): Promise<Source> {
  const { sealStreams, streamOverDownloads, keepPlayed } = useSettings.getState();
  const { mobileData } = useNetwork.getState();
  const quality = streamQuality();
  const download = isDownloadGood ? downloadOf(server.id, track.id) : null;
  const recent = recentOf(server.id, track.id);
  const here = recent && (!download || rankOf(recent.sent) > rankOf(download.sent)) ? recent : download;

  const isEnough = here && (rankOf(here.sent) >= rankOf(sentAs(track, quality)) || (download && (mobileData || !streamOverDownloads)));
  if (here && (isEnough || !(await answers(server)))) {
    touchRecent(server.id, track.id);
    try {
      return await opened(server, track, here);
    } catch {
      // Damaged, cleared by iOS just now, or sealed for this phone before it was paired again: what else there is, or a new copy, does instead.
      if (here === recent) forgetTrack(server.id, track.id);
      else useDownloads.getState().renew(server.id, track.id);
      return sourceFor(server, track, patience, isDownloadGood && here === recent);
    }
  }

  if (!sealStreams && !isMixing()) {
    // A track that plays as it arrives leaves nothing behind, so the copy to keep is fetched beside it. That is twice the data: not on mobile data.
    if (keepPlayed && !mobileData) void fetchRecent(server, track, quality).then(trimRecent, () => undefined);
    return { uri: streamUrl(server, track, quality), headers: authHeaders(server) };
  }
  const fetched = fetchRecent(server, track, quality);
  const copy = here ? await Promise.race([fetched.catch(() => here), new Promise<Copy>((resolve) => setTimeout(resolve, patience * 1000, here))]) : await fetched;
  return opened(server, track, copy).finally(trimRecent);
}

/** Removes every opened file but those of the tracks given and any still being opened. A file a player still has open stays readable to it until it lets go. */
function tidy(keep: string[]) {
  const directory = openDirectory();
  if (!directory.exists) return;
  for (const item of directory.list()) {
    if (item instanceof File && !keep.some((name) => item.name.startsWith(name)) && !opening.has(item.name) && item.name !== "cover.jpg") item.delete();
  }
}

// The queue as it was when the app was last open, and what this phone knows of the queue saved on the server.
type Saved = Pick<Player, "queue" | "index" | "serverId" | "from" | "repeat" | "unshuffled" | "position"> & { syncedAt?: string; dismissedAt?: string; link?: Linked };
/** A TV app has no folder of its own that lasts: only its cache, which tvOS may clear. The server has the queue too. */
const savedFile = () => new File(Platform.isTV ? Paths.cache : Paths.document, "queue.json");
/** When the server last took this phone's queue, by the server's clock. A later time there means another device has saved since. */
let syncedAt: string | undefined;
/** An offer the person turned down, so it isn't made again. */
let dismissedAt: string | undefined;

/** How far a track of the queue is turned down: by the volume, and to even it out. */
const levelOf = (track: Track) => {
  const { serverId, volume } = usePlayer.getState();
  return levelFor(latestOf(serverId ?? "", track), useSettings.getState().normalise) * volume;
};

/** The same of the current track, for seeing past it: a picture of the sound shouldn't dim as it is turned down. */
export function levelNow() {
  const { queue, index } = usePlayer.getState();
  const track = queue[index];
  return track ? levelOf(track) : 1;
}

/**
 * The play queue and what is sounding. It carries on with the screen locked,
 * puts the track on the lock screen, and answers Next and Previous from
 * there. The queue is saved on the phone as it changes, so the app opens
 * where it was left, and on the server, so another device can carry on.
 */
export const usePlayer = create<Player>()((set, get) => {
  const serverOf = () => useServers.getState().servers.find((server) => server.id === get().serverId) ?? null;
  const spare = () => (live === 0 ? 1 : 0);

  /** The queue position that follows the current one by itself: the next, or back to the first when repeating all. */
  const upcoming = () => {
    const { queue, index, repeat } = get();
    if (index < queue.length - 1) return index + 1;
    return repeat === "all" && queue.length > 1 ? 0 : null;
  };

  /** Another track, or the same one afresh: a skip out of the last one has been seen to. */
  const nextTurn = () => {
    if (useMix.getState().skipping) useMix.setState({ skipping: false });
    return ++turn;
  };

  const stopWatching = () => {
    if (watching) clearInterval(watching);
    watching = null;
  };
  /** Ends a crossfade where it is: the old track stops and the new one is at its full level. */
  const stopFading = () => {
    if (!fading) return;
    clearInterval(fading.timer);
    fading.out.pause();
    fading.into.volume = fading.level;
    fading = null;
  };
  const settle = () => {
    stopWatching();
    stopFading();
    dropMix(false);
    if (afterHandover) clearTimeout(afterHandover);
    afterHandover = null;
  };

  // --- Saving the queue: on the phone, and on the server for other devices. ---

  let saveSoon: ReturnType<typeof setTimeout> | null = null;
  let pushSoon: ReturnType<typeof setTimeout> | null = null;
  let lastSaved = 0;
  const saveHere = () => {
    lastSaved = Date.now();
    const { link } = get();
    // While linked, what is on is the other device's. The phone keeps its own.
    const { queue, index, serverId, from, repeat, unshuffled, position } = link?.own ?? get();
    const file = savedFile();
    if (!file.exists) file.create();
    file.write(JSON.stringify({ queue, index, serverId, from, repeat, unshuffled, position, syncedAt, dismissedAt, ...(link && { link: { id: link.id, name: link.name, serverId: link.serverId } }) } satisfies Saved));
  };
  const push = () => {
    const server = serverOf();
    const { link, queue, index, position } = get();
    if (!server || link || !queue.length || !useSettings.getState().syncQueue) return;
    void clientFor(server)
      .queue.save.mutate({ trackIds: queue.map((track) => track.id), currentId: queue[index]?.id ?? null, positionMs: Math.round(position * 1000) })
      .then((saved) => {
        syncedAt = saved.changedAt.toISOString();
        saveHere();
      })
      .catch(() => undefined);
  };
  /** The queue, or what is playing in it, changed: both copies follow shortly, and the lock screen's buttons are set to match. */
  const changed = () => {
    if (saveSoon) clearTimeout(saveSoon);
    saveSoon = setTimeout(saveHere, 800);
    if (pushSoon) clearTimeout(pushSoon);
    pushSoon = setTimeout(push, 3000);
    setRemoteEnabled(upcoming() !== null, get().queue.length > 0);
  };

  // --- The decks. ---

  /** Puts a track on the lock screen, with its cover once that has been fetched. */
  const announce = (deck: Deck, track: Track) => {
    const about = { title: track.title, artist: track.artistName, albumTitle: track.albumName };
    // Said outright: left out, expo-audio decides from the deck, whose track has no length until it has loaded, and calls it a live stream for the rest of the track. A car then shows "Live" with no time or seeking.
    deck.setActiveForLockScreen(true, about, { isLiveStream: false });
    const server = serverOf();
    if (!server) return;
    // The lock screen can't send the phone's token, so the cover is fetched to a file first.
    const cover = coverSource(server, "album", track.albumId, 600);
    const file = new File(openDirectory(), "cover.jpg");
    const marker = turn;
    // Written over: the last track's may still be landing there.
    void File.downloadFileAsync(cover.uri, file, { headers: cover.headers, idempotent: true })
      .then(() => marker === turn && deck.updateLockScreenMetadata({ ...about, artworkUrl: file.uri }))
      .catch(() => undefined);
  };

  /** Starts a deck. iOS doesn't let it have the sound during a call: then it waits for Play again. */
  const start = (deck: Deck) => {
    try {
      deck.play();
      return true;
    } catch {
      set({ playing: false, loading: false });
      return false;
    }
  };

  /** The current track can't be had. One that can't shouldn't stop the music: on to the next. But not round and round a queue none of which can be had, and not for a listener who has paused meanwhile. */
  const passOver = () => {
    const { queue, index, position, playing } = get();
    const track = queue[index];
    if (!failures && track) lost = { track, position };
    failures++;
    const to = upcoming();
    if (playing && to !== null && failures < queue.length) {
      set({ index: to });
      return void load();
    }
    settle();
    loaded = false;
    // Out of tracks, most likely with no connection: back to where the listener was, for when there is one.
    const back = playing && lost ? queue.indexOf(lost.track) : -1;
    set({ loading: false, playing: false, ...(lost && back >= 0 && { index: back, position: lost.position, duration: lost.track.duration }) });
    failures = 0;
    changed();
  };

  /** The live deck said something: where it is, whether it is sounding, that it finished. */
  const heard = (status: DeckStatus) => {
    const { queue, index } = get();
    const track = queue[index];
    const deck = decks?.[live];
    if (!track || !deck || !loaded) return;
    // It arrived and can't be played, or a stream of it broke off.
    if (status.error) return passOver();
    // Paused from the lock screen, which knows of one deck, in the middle of a crossfade: the other stops too.
    if (fading && !status.playing && status.currentTime > 0) stopFading();
    if (pendingSeek && status.isLoaded) {
      void deck.seekTo(pendingSeek);
      pendingSeek = 0;
      return;
    }
    const duration = status.duration || track.duration;
    // While a track is on its way the deck isn't sounding yet, which says nothing about whether the listener wants it to, nor where in it.
    set({ ...(pendingSeek || !status.isLoaded ? {} : { position: status.currentTime }), duration, playing: get().loading ? get().playing : status.playing, ...(status.playing ? { loading: false } : {}) });
    if (status.playing) failures = 0;

    const server = serverOf();
    if (server && !counted && status.currentTime > 0 && status.currentTime >= playedAfter(track.duration)) {
      counted = true;
      void clientFor(server).library.recordPlay.mutate({ trackId: track.id }).catch(() => undefined);
    }
    if (status.playing && Date.now() - lastSaved > 15_000) {
      saveHere();
      push();
    }
    if (status.didJustFinish) return ended();

    // Near the end, with the next track waiting: watch closely, and hand over at the right moment.
    const to = upcoming();
    // The mixer does this by itself when there is a mix to make.
    if (useMix.getState().mix) return;
    if (!status.playing || watching || fading || get().repeat === "one" || to === null || ready?.index !== to) return;
    const next = queue[to];
    const crossfade = useSettings.getState().crossfade;
    // A fade needs room in both tracks; a short one is handed over without.
    const straightOn = isMixing() ? mixerLead : gaplessLead;
    const lead = next && crossfade && duration > crossfade * 2 && next.duration > crossfade * 2 ? crossfade : straightOn;
    if (duration - status.currentTime > lead + watchFrom) return;
    watching = setInterval(() => {
      const left = deck.duration - deck.currentTime;
      if (!deck.playing) return stopWatching();
      if (left > lead) return;
      stopWatching();
      handover(lead === straightOn ? 0 : Math.max(left, 0.2));
    }, 16);
  };

  const ensureDecks = () => {
    if (decks) return decks;
    if (isMixing()) return (decks = mixerDecks((slot, status) => slot === live && decks !== players && heard(status)));
    if (players) return (decks = players);
    void setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: "doNotMix" });
    const make = (slot: 0 | 1) => {
      const deck = createAudioPlayer(null, { updateInterval: 500 });
      deck.addListener("playbackStatusUpdate", (status) => {
        if (slot === live && decks === players) heard(status);
      });
      return deck;
    };
    players = [make(0), make(1)];
    return (decks = players);
  };

  /** Automix was turned on or off: the current track moves to the other kind of deck, where it was. */
  const changeDecks = () => {
    if (!decks || (decks !== players) === isMixing()) return;
    const { playing, loading, link } = get();
    const wasLoaded = loaded || loading;
    const at = positionNow();
    silence();
    decks[live].clearLockScreenControls();
    if (decks !== players) emptyMixer();
    decks = null;
    if (link || !wasLoaded) return;
    // Not loaded now, so Play loads it from there.
    if (!playing) return set({ position: at, loading: false });
    const marker = turn;
    set({ position: at, loading: true });
    setTimeout(() => marker === turn && void load(at), letGoMs);
  };

  /**
   * Plans the mix from the current track into the one that is waiting, if
   * there is one to make, and leaves it with the mixer. Asked for again
   * whenever either track changes, or the place in the current one. For a
   * listener who has skipped it is the first there is time for, and with none
   * the queue just moves on.
   */
  const plan = async () => {
    const server = serverOf();
    const { queue, index, repeat } = get();
    const from = queue[index];
    const waiting = ready;
    const to = waiting && queue[waiting.index];
    if (!isMixing() || !server || !from || !to || repeat === "one") return;
    const { dropped, skipping } = useMix.getState();
    const without = (why: NoMix) => useMix.setState({ mix: null, without: why });
    if (!skipping) {
      if (dropped?.turn === turn && dropped.trackId === to.id) return;
      if (isNextOnAlbum(from, to)) return without("album");
    }
    without("loading");
    const marker = turn;
    const asked = Promise.all([mixTrack(server, from), mixTrack(server, to)]).catch(() => null);
    const tracks = await (skipping ? Promise.race([asked, new Promise<null>((resolve) => setTimeout(resolve, skipAhead * 1000, null))]) : asked);
    if (marker !== turn || ready !== waiting || useMix.getState().mix) return;
    // Next may have been pressed while the answer was on its way.
    const soon = useMix.getState().skipping;
    const mix = tracks?.[0] && tracks[1] ? planMix(tracks[0], tracks[1], { after: positionNow() + (soon ? skipAhead : planAhead), soon }) : null;
    if (mix) armMix(mix, from, to, live);
    else if (soon) moveOn();
    else without(tracks?.[0] && tracks[1] ? "room" : "unheard");
  };

  /** Next was pressed with Automix on: has the current track mixed into the next as soon as that sounds right. False when the queue should just move on: it was pressed before, the mix can be heard already, or the next track isn't here yet. */
  const mixOn = () => {
    const { link, playing, loading, repeat } = get();
    const { mix, skipping } = useMix.getState();
    if (link || !isMixing() || !playing || loading || repeat === "one" || upcoming() === null || skipping) return false;
    if (mix?.swapped) {
      // The track before this one is still going out. The next is put on its deck once it has, and mixed in then.
      useMix.setState({ skipping: true });
      endTail();
      return true;
    }
    if (mix?.started || !ready) return false;
    useMix.setState({ skipping: true });
    dropMix(true);
    void plan();
    return true;
  };

  /** Goes on to the next track, this moment. */
  const moveOn = () => {
    const { queue, index } = get();
    const to = upcoming() ?? (index < queue.length - 1 ? index + 1 : null);
    if (to === null) return;
    // Paused in the middle of a mix, both decks are to be going again for the next to take over.
    const { mix } = useMix.getState();
    if (loaded && mix?.started && !mix.swapped && !get().playing) decks?.[live].play();
    // Already loaded and waiting: it starts at once.
    if (loaded && (hurryMix() || handover(0, true))) return;
    set({ index: to });
    void load();
  };

  /** The mixer said something of the mix it is making. */
  const mixed = ({ state, position }: MixEvent) => {
    const { mix } = useMix.getState();
    if (state === "started" && mix) useMix.setState({ mix: { ...mix, started: true } });
    if (state === "swapped" && mix && ready && decks) {
      const to = ready.index;
      const next = get().queue[to];
      if (!next) return;
      stopWatching();
      live = spare();
      nextTurn();
      ready = null;
      counted = false;
      useMix.setState({ live, mix: { ...mix, swapped: true }, without: null });
      set({ index: to, position, duration: next.duration, playing: true, loading: false });
      announce(decks[live], next);
      changed();
    }
    if (state === "done") {
      useMix.setState({ mix: null });
      void prepare();
    }
    if (state === "sought") {
      useMix.setState({ mix: null, skipping: false });
      set({ position });
      if (ready) void plan();
      else void prepare();
    }
  };
  onMix(mixed);

  /** Loads what follows onto the spare deck, so it can start the instant it is wanted. */
  const prepare = async () => {
    const server = serverOf();
    const { queue, index, repeat } = get();
    const current = queue[index];
    const to = upcoming();
    const next = to === null ? undefined : queue[to];
    if (!server || !decks || !current) return;
    // The last track is still on the other deck, on its way out, by a crossfade or a mix. Asked for again once it has gone.
    if (fading || useMix.getState().mix?.swapped) return;
    tidy([openName(server.id, current.id), ...(next ? [openName(server.id, next.id)] : [])]);
    if (to === null || !next || repeat === "one") return void (ready = null);
    if (ready?.index === to && ready.trackId === next.id) return;
    ready = null;
    const marker = turn;
    try {
      const source = await sourceFor(server, next, 30);
      // Something else was chosen, or the queue or the repeat changed, while it was on its way.
      if (marker !== turn || upcoming() !== to || get().queue[to]?.id !== next.id || get().repeat === "one") return;
      const deck = decks[spare()];
      deck.pause();
      deck.replace(source);
      deck.volume = levelOf(next);
      ready = { index: to, trackId: next.id };
      void plan();
    } catch {
      // It is asked for again, and reported, when its turn comes: now, if that is what a skip waits for.
      if (marker === turn && useMix.getState().skipping) moveOn();
    }
  };

  /**
   * Starts the waiting track and makes it the one that is playing. With
   * `fadeFor` seconds the two overlap, one fading out under the other; with
   * none the old track is left to run out, which it is about to (or is
   * stopped, when the person skipped: `cut`).
   */
  const handover = (fadeFor: number, cut = false) => {
    const to = upcoming();
    const next = to === null ? undefined : get().queue[to];
    if (!decks || to === null || !next || ready?.index !== to) return false;
    // The waiting track may still be buffering (a plain stream on a slow line): the old one plays out and the load takes over. And one track on repeat hands over to nothing.
    if (!decks[spare()].isLoaded || (!cut && get().repeat === "one")) return false;
    settle();
    const out = decks[live];
    live = spare();
    useMix.setState({ live, without: null });
    const into = decks[live];
    const level = levelOf(next);
    nextTurn();
    ready = null;
    counted = false;
    into.volume = fadeFor ? 0 : level;
    const playing = start(into);
    if (cut) out.pause();
    set({ index: to, position: 0, duration: next.duration, playing, loading: false });
    announce(into, next);
    changed();

    if (fadeFor) {
      const from = out.volume;
      const started = Date.now();
      const timer = setInterval(() => {
        const share = Math.min(1, (Date.now() - started) / (fadeFor * 1000));
        out.volume = from * (1 - share);
        into.volume = level * share;
        if (share >= 1) stopFading();
      }, 50);
      fading = { timer, out, into, level };
    }
    // The deck that just finished is the spare now; it is given the following track once it has gone quiet.
    afterHandover = setTimeout(() => {
      stopFading();
      void prepare();
    }, fadeFor * 1000 + 400);
    return true;
  };

  /** Loads the current track onto the live deck and starts it, `at` seconds in. Linked, the other device is asked to instead. */
  const load = async (at = 0) => {
    const { link, queue, index, chosen } = get();
    const track = queue[index];
    const server = serverOf();
    if (!track || !server) return;
    if (link) return set({ loading: true, playing: true, position: at, duration: track.duration, chosen: chosen + 1 });
    const [first, second] = ensureDecks();
    settle();
    const marker = nextTurn();
    // Carried on from past where it counts, it has been counted: here before, or on the device it is from.
    counted = at > 0 && at >= playedAfter(track.duration);
    ready = null;
    loaded = false;
    first.pause();
    second.pause();
    set({ loading: true, playing: true, position: at, duration: track.duration });
    changed();
    try {
      const source = await awake(sourceFor(server, track, 8));
      if (marker !== turn) return;
      const deck = [first, second][live]!;
      deck.replace(source);
      deck.volume = levelOf(track);
      // Where it was asked for, unless it has been moved in since.
      pendingSeek = get().position;
      loaded = true;
      // Paused while it was on its way: it is ready, and stays quiet.
      if (get().playing) start(deck);
      else set({ loading: false });
      announce(deck, track);
      void prepare();
    } catch {
      if (marker === turn) passOver();
    }
  };

  /** The live deck reached the end of its track with nothing waiting to take over. */
  const ended = () => {
    const { repeat, queue } = get();
    const deck = decks?.[live];
    const to = upcoming();
    if (deck && (repeat === "one" || (repeat === "all" && queue.length === 1))) {
      counted = false;
      // Play only once it is back at the start: asked for at the end of a track, it does nothing.
      return void deck.seekTo(0).then(() => start(deck));
    }
    if (to === null) {
      // Back at the start of the last track, so Play has something to play.
      const marker = turn;
      void deck?.seekTo(0).then(() => marker === turn && (counted = false));
      return set({ playing: false, loading: false, position: 0 });
    }
    set({ index: to });
    void load();
  };

  /** Starts a queue: `tracks` from `startAt`, `at` seconds in. */
  const begin = (server: Server, tracks: Track[], startAt: number, from: string | null, at = 0) => {
    set({ queue: tracks, index: startAt, serverId: server.id, from, unshuffled: null, offer: null });
    failures = 0;
    void load(at);
  };

  /** Stops the sound and lets go of what was loaded. */
  const silence = () => {
    settle();
    nextTurn();
    loaded = false;
    ready = null;
    decks?.[0].pause();
    decks?.[1].pause();
  };

  /** Stops the sound and leaves the queue waiting for Play where it stands, like one brought back at launch. */
  const lay = () => {
    if (get().link) return set({ loading: false, playing: false, chosen: get().chosen + 1 });
    silence();
    set({ loading: false, playing: false });
    changed();
  };

  /** After the queue was edited around the current track: what follows may be different now. */
  const edited = () => {
    if (get().link) return;
    stopWatching();
    const { queue, repeat } = get();
    const to = upcoming();
    // The same track still comes next: only its place in the queue may have changed.
    if (ready && to !== null && queue[to]?.id === ready.trackId && repeat !== "one") {
      ready = { ...ready, index: to };
      return changed();
    }
    // The next track, if it can be heard already, is given time to fade out before its deck is taken for another.
    const isFading = useMix.getState().mix?.started && !useMix.getState().mix?.swapped;
    dropMix(true);
    useMix.setState({ without: null });
    ready = null;
    changed();
    if (!loaded) return;
    if (isFading) setTimeout(() => void prepare(), 700);
    else void prepare();
  };

  /** Puts both decks at the level their tracks should have now: the volume was moved, or how loudness is evened out was changed. */
  const relevel = () => {
    stopFading();
    const { queue, index } = get();
    const current = queue[index];
    const next = ready ? queue[ready.index] : undefined;
    if (decks && current) decks[live].volume = levelOf(current);
    const { mix } = useMix.getState();
    if (decks && next) decks[spare()].volume = levelOf(next);
    // The last track of a mix, on its way out.
    else if (decks && mix?.swapped) decks[spare()].volume = levelOf(mix.from);
  };

  /** Nothing on. */
  const bare = { queue: [], index: 0, from: null, unshuffled: null, playing: false, loading: false, position: 0, duration: 0, offer: null };

  useSettings.subscribe((now, was) => {
    if (now.automix !== was.automix) changeDecks();
    if (now.normalise !== was.normalise) relevel();
  });

  return {
    link: null,
    chosen: 0,
    sought: 0,
    queue: [],
    index: 0,
    serverId: null,
    from: null,
    repeat: "off",
    unshuffled: null,
    playing: false,
    loading: false,
    position: 0,
    duration: 0,
    volume: 1,
    offer: null,
    play: (server, tracks, startAt = 0, from) => {
      if (tracks.length) begin(server, tracks, startAt, from ?? null);
    },
    toggle: () => {
      const { link, queue, playing, position } = get();
      if (!queue.length) return;
      if (link) return set({ playing: !playing, loading: false });
      // Still on its way: what is wanted changes, and the load goes by it when it lands. If it has landed and the deck just hasn't said it is sounding yet, the deck is told too.
      if (get().loading) {
        const deck = loaded ? decks?.[live] : undefined;
        set({ playing: !playing, ...(deck ? { loading: false } : {}) });
        if (deck && playing) deck.pause();
        else if (deck) start(deck);
        return;
      }
      // A queue brought back at launch hasn't been loaded yet.
      if (!loaded) return void load(position);
      const deck = decks?.[live];
      if (!deck) return;
      set({ playing: !playing });
      if (!playing) return void start(deck);
      stopFading();
      deck.pause();
      saveHere();
      push();
    },
    next: () => {
      if (!mixOn()) moveOn();
    },
    previous: () => {
      const { index, position } = get();
      if (index > 0 && position <= restartAfter) {
        set({ index: index - 1 });
        return void load();
      }
      get().seek(0);
    },
    jump: (index) => {
      if (!get().queue[index]) return;
      set({ index });
      void load();
    },
    seek: (seconds) => {
      if (get().link) return set({ position: seconds, sought: get().sought + 1 });
      stopWatching();
      soughtAt = Date.now();
      useMix.setState({ skipping: false });
      dropMix(false);
      const deck = loaded ? decks?.[live] : undefined;
      // Not able to be moved in yet, it is once it can be.
      if (deck?.isLoaded && !pendingSeek) void deck.seekTo(seconds);
      else pendingSeek = seconds;
      set({ position: seconds });
      if (ready) void plan();
    },
    insert: (server, tracks, at) => {
      const { queue, index, serverId, unshuffled } = get();
      if (!tracks.length) return;
      if (!queue.length || serverId !== server.id) return begin(server, tracks, 0, null);
      const to = Math.max(at, index + 1);
      set({ queue: [...queue.slice(0, to), ...tracks, ...queue.slice(to)], unshuffled: unshuffled && [...unshuffled, ...tracks] });
      edited();
    },
    playNext: (server, tracks) => get().insert(server, tracks, get().index + 1),
    enqueue: (server, tracks) => get().insert(server, tracks, get().queue.length),
    move: (from, to) => {
      const { queue, index } = get();
      const moved = queue[from];
      if (!moved || from <= index || to <= index || from === to) return;
      const rest = queue.filter((_, position) => position !== from);
      set({ queue: [...rest.slice(0, to), moved, ...rest.slice(to)] });
      edited();
    },
    removeAt: (at) => {
      const { link, queue, index, unshuffled } = get();
      const gone = queue[at];
      if (!gone) return;
      if (queue.length === 1) return link ? set(bare) : get().stop();
      const rest = queue.filter((_, position) => position !== at);
      const without = unshuffled && unshuffled.filter((_, position) => position !== placeOf(unshuffled, gone));
      if (at !== index) {
        set({ queue: rest, index: at < index ? index - 1 : index, unshuffled: without });
        return edited();
      }
      // The one playing: what was after it takes its place (or the new last track, if it was the last), from its start.
      const now = Math.min(index, rest.length - 1);
      set({ queue: rest, index: now, unshuffled: without, position: 0, duration: rest[now]?.duration ?? 0 });
      if (get().playing) return void load();
      lay();
    },
    takeOn: (server, tracks, index, at, playing) => {
      if (playing) return begin(server, tracks, index, null, at);
      set({ queue: tracks, index, serverId: server.id, from: null, unshuffled: null, offer: null, position: at, duration: tracks[index]?.duration ?? 0 });
      lay();
    },
    goTo: (index, at, playing) => {
      const track = get().queue[index];
      if (!track) return;
      set({ index });
      if (playing) return void load(at);
      set({ position: at, duration: track.duration });
      lay();
    },
    arrange: (tracks, index) => {
      const { queue, index: was, playing } = get();
      const current = queue[was];
      const kept = tracks[index]?.id === current?.id ? index : tracks.findIndex((track) => track.id === current?.id);
      set({ queue: tracks, unshuffled: null });
      if (kept < 0) return get().goTo(index, 0, playing);
      set({ index: kept });
      edited();
    },
    setVolume: (volume) => {
      set({ volume });
      relevel();
    },
    setRepeat: (repeat) => {
      set({ repeat });
      edited();
    },
    toggleShuffle: () => {
      const { queue, index, unshuffled } = get();
      const current = queue[index];
      if (!current) return;
      // What has been played stays where it is; only what is still to come is mixed, in an order that suits Automix while that is on.
      if (!unshuffled) set({ unshuffled: queue, queue: [...queue.slice(0, index + 1), ...shuffled(queue.slice(index + 1), isMixing() ? current : undefined)] });
      else set({ queue: unshuffled, index: Math.max(0, placeOf(unshuffled, current)), unshuffled: null });
      edited();
    },
    restore: () => {
      const file = savedFile();
      if (get().queue.length) return;
      // One still being opened as the app was closed would be taken for a whole track.
      tidy([]);
      if (!file.exists) return;
      let saved: Partial<Saved> = {};
      try {
        saved = JSON.parse(file.textSync()) as Partial<Saved>;
      } catch {
        // Cut short by the app being closed mid-write: start with nothing.
      }
      ({ syncedAt, dismissedAt } = saved);
      const current = saved.queue?.[saved.index ?? 0];
      if (saved.queue && current && useServers.getState().servers.some((server) => server.id === saved.serverId)) {
        set({
          queue: saved.queue,
          index: saved.index ?? 0,
          serverId: saved.serverId ?? null,
          from: saved.from ?? null,
          repeat: saved.repeat ?? "off",
          unshuffled: saved.unshuffled ?? null,
          position: saved.position ?? 0,
          duration: current.duration,
        });
      }
      if (saved.link && saved.link.serverId === useServers.getState().activeId) get().linkTo(saved.link);
    },
    checkOffer: async () => {
      const server = useServers.getState().servers.find((candidate) => candidate.id === useServers.getState().activeId);
      if (!server || get().link || get().playing || !useSettings.getState().syncQueue) return;
      const saved = await clientFor(server)
        .queue.get.query()
        .catch(() => null);
      // Nothing saved, or the phone moved on while the server was answering: to playing, or to another server.
      if (!saved || get().link || get().playing || useServers.getState().activeId !== server.id) return;
      // A queue brought back from last time has its tracks as they were then: the server may have measured their gain or key since.
      const latest = new Map(saved.tracks.map((track) => [track.id, track]));
      const renewed = (tracks: Track[]) => tracks.map((track) => latest.get(track.id) ?? track);
      if (get().serverId === server.id) set(({ queue, unshuffled }) => ({ queue: renewed(queue), unshuffled: unshuffled && renewed(unshuffled) }));
      const changedAt = saved.changedAt.toISOString();
      // This phone's own last save, or an offer already turned down.
      if (changedAt === syncedAt || changedAt === dismissedAt) return set({ offer: null });
      set({ offer: { serverId: server.id, tracks: saved.tracks, index: Math.max(0, saved.tracks.findIndex((track) => track.id === saved.currentId)), position: saved.positionMs / 1000, device: saved.changedBy, changedAt } });
    },
    acceptOffer: () => {
      const { offer } = get();
      const server = useServers.getState().servers.find((candidate) => candidate.id === offer?.serverId);
      if (!offer || !server) return set({ offer: null });
      syncedAt = offer.changedAt;
      begin(server, offer.tracks, offer.index, null, offer.position);
    },
    dismissOffer: () => {
      dismissedAt = get().offer?.changedAt;
      set({ offer: null });
      saveHere();
    },
    linkTo: (to, bring = false) => {
      const { link, queue, index, serverId, from, repeat, unshuffled, volume, chosen } = get();
      const position = positionNow();
      silence();
      decks?.[live].clearLockScreenControls();
      set({
        // Going straight from one device to another keeps what was put aside first.
        link: { id: to.id, name: to.name, serverId: to.serverId, own: link?.own ?? { queue, index, serverId, from, repeat, unshuffled, position, volume } },
        chosen: chosen + 1,
        serverId: to.serverId,
        ...(bring ? { position, offer: null } : bare),
      });
      saveHere();
    },
    unlink: () => {
      const { link, chosen } = get();
      if (!link) return;
      const { own } = link;
      set({ ...own, link: null, chosen: chosen + 1, duration: own.queue[own.index]?.duration ?? 0, playing: false, loading: false });
      saveHere();
      // What the other device plays can be carried on with here.
      void get().checkOffer();
    },
    stop: () => {
      silence();
      decks?.[live].clearLockScreenControls();
      tidy([]);
      set({ ...bare, link: null, serverId: null });
      if (saveSoon) clearTimeout(saveSoon);
      if (pushSoon) clearTimeout(pushSoon);
      saveHere();
    },
    callOffMix: (off) => {
      if (!off) {
        useMix.setState({ dropped: null });
        return void plan();
      }
      const { mix } = useMix.getState();
      if (!mix || mix.swapped) return;
      useMix.setState({ dropped: { turn, trackId: mix.to.id }, skipping: false });
      dropMix(true);
    },
  };
});

/** Where the track is this moment, in seconds, as near as is known. The store's own `position` is up to half a second behind. */
export function positionNow() {
  const { position, playing, loading } = usePlayer.getState();
  const isExact = decks && loaded && playing && !loading && !pendingSeek && Date.now() - soughtAt > 700;
  return isExact ? decks![live].currentTime : position;
}

/**
 * Gives `hear` the sound of whatever is playing, as it plays: 16-bit samples
 * in base64, and how many go in a second. Returns what stops it. For the
 * visualisers; nothing listens otherwise.
 */
export function hearDecks(hear: (samples: string, rate: number) => void) {
  if (isMixing()) {
    listen(true);
    const timer = setInterval(() => {
      const heard = heardNow();
      if (heard?.samples) hear(heard.samples, heard.rate);
    }, 33);
    return () => {
      clearInterval(timer);
      listen(false);
    };
  }
  const heard = (slot: 0 | 1) =>
    players?.[slot].addListener("audioSampleUpdate", ({ channels }) => {
      const [left, right = left] = channels;
      if (slot !== live || !left || !right) return;
      const samples = Int16Array.from(left.frames, (value, i) => Math.max(-1, Math.min(1, (value + (right.frames[i] ?? 0)) / 2)) * 32767);
      hear(toBase64(new Uint8Array(samples.buffer)), 44100);
    });
  const listeners = [heard(0), heard(1)];
  players?.forEach((player) => player.setAudioSamplingEnabled(true));
  return () => {
    listeners.forEach((listener) => listener?.remove());
    players?.forEach((player) => player.setAudioSamplingEnabled(false));
  };
}

export const useCurrentTrack = () => usePlayer((state) => state.queue[state.index]);

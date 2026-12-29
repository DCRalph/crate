import { Directory, File, Paths } from "expo-file-system";
import { create } from "zustand";

import { analysisFiles, askAgain, gatherAnalysis, readAnalysis, readBandsFile, renewAnalysis } from "./analysis";
import { clientFor, type Track } from "./api";
import { arrivesAs, fetchSealed, sentAs, sizeAt } from "./media";
import { useNetwork } from "./network";
import { useServers, type Server } from "./servers";
import { useSettings, type Quality } from "./settings";

// Playlists downloaded to the phone. Every track arrives sealed for this
// device (`sealed.ts`) and is stored exactly as it arrived, so what is on the
// phone's disk is never playable audio. It is opened only while it plays.
//
// Several tracks arrive at once (Settings says how many), through the
// system's background transfers, so they carry on while the app is behind
// another or the screen is locked.
//
// A track keeps what it arrived as (`sent`). `refresh` fetches tracks again:
// the ones that would come out different after the quality in Settings
// changed, the ones that failed, or all of them. Each one here plays until its
// new copy has arrived and taken its place.
//
// Everything waiting or on its way, and what has arrived since the last time
// nothing was, is one run (`runOf`), which the Downloads page shows.
//
// What the server's analysis knows of each track always comes too
// (`analysis.ts`), so that Automix mixes them and Mix draws them with no connection.

type Download = {
  track: Track;
  /** The kind of audio inside, for naming the file it is opened into. */
  suffix: string;
  state: "waiting" | "arriving" | "downloaded" | "failed";
  bytes: number;
  /** What it arrived as (`sentAs`). Missing on a track downloaded before this was kept. */
  sent?: string;
  /** A new copy, at the quality now chosen, is waiting or on its way to take this one's place, or couldn't be fetched. */
  replacing?: "waiting" | "arriving" | "failed";
  /** It arrived in the run of downloads still under way. */
  fresh?: boolean;
};
export type DownloadedPlaylist = { id: number; name: string; coverKey: string; trackIds: number[] };
type Shelf = { tracks: Record<number, Download>; playlists: Record<number, DownloadedPlaylist> };

type Downloads = {
  /** What is downloaded, by server. */
  shelves: Record<string, Shelf>;
  ready: boolean;
  /** Downloads are waiting for Wi-Fi, because Settings says to use nothing else. */
  held: boolean;
  load: () => void;
  /**
   * Downloads a playlist: its tracks are fetched, sealed, a couple at a time.
   * Given a playlist that is already here, it makes the copy match: tracks
   * added since arrive, ones taken out go, and the rest take the server's
   * latest details, such as a key it has worked out since.
   */
  download: (server: Server, playlist: { id: number; name: string; coverKey: string; tracks: Track[] }) => void;
  /** Removes a playlist from the phone, and every track no other downloaded playlist has. */
  remove: (server: Server, playlistId: number) => void;
  /** Removes everything downloaded from a server, for when the phone is signed out of it. */
  removeAll: (serverId: string) => void;
  /** Brings every downloaded playlist up to date with its server, when Settings asks for that and the connection is one downloads may use. */
  sync: () => Promise<void>;
  /** Downloads again, at the quality now chosen, tracks from a server: those that would come out `different`, those that `failed`, or `all`. */
  refresh: (serverId: string, which: "different" | "failed" | "all") => void;
  /** Fetches one track again, whose copy here doesn't open: it is damaged, or was sealed for the phone as it was before it was paired again. */
  renew: (serverId: string, trackId: number) => void;
};

/** A folder name for a server, from its id. Not a secret, only something safe to name a folder with. */
export const folderOf = (serverId: string) => {
  let hash = 5381;
  for (const char of serverId) hash = ((hash << 5) + hash + char.charCodeAt(0)) >>> 0;
  return hash.toString(16);
};
const sealedDirectory = () => new Directory(Paths.document, "sealed");
const shelfDirectory = (serverId: string) => new Directory(sealedDirectory(), folderOf(serverId));
/** The sealed file for a track, whether or not it has arrived. */
const sealedFile = (serverId: string, trackId: number) => new File(shelfDirectory(serverId), `${trackId}.crt`);
/** Where a track's new copy arrives, beside the one it replaces. */
const replacementFile = (serverId: string, trackId: number) => new File(shelfDirectory(serverId), `${trackId}.crt.arriving`);

/** What a downloaded track arrived as. For one from before that was kept: the file as it is, or something unknown. */
const arrivedAs = (entry: Download) => entry.sent ?? (entry.suffix === entry.track.suffix.toLowerCase() ? "original" : "unknown");

/** Whether a downloaded track would come out different at `quality`. */
export const outdated = (entry: Download, quality: Quality) => entry.state === "downloaded" && arrivedAs(entry) !== sentAs(entry.track, quality);

/** Whether a track, or a new copy of it, is waiting or on its way. */
export const isPending = ({ state, replacing }: Download) => state === "waiting" || state === "arriving" || replacing === "waiting" || replacing === "arriving";
const isArriving = ({ state, replacing }: Download) => state === "arriving" || replacing === "arriving";
const hasFailed = ({ state, replacing }: Download) => state === "failed" || replacing === "failed";

/** The copy of a track on the phone, once it has been downloaded. */
export function downloadOf(serverId: string, trackId: number) {
  const entry = useDownloads.getState().shelves[serverId]?.tracks[trackId];
  return entry?.state === "downloaded" ? { sealed: sealedFile(serverId, trackId), sent: arrivedAs(entry), suffix: entry.suffix } : null;
}

/** A downloaded track's details as the server last gave them: its gain and key may have been worked out since it was queued. */
export const latestOf = (serverId: string, track: Track) => useDownloads.getState().shelves[serverId]?.tracks[track.id]?.track ?? track;

/** What a mix of a downloaded track is planned from, and its bass, mids and highs. Null when they aren't on the phone. */
export const analysisOf = (serverId: string, trackId: number) => readAnalysis(shelfDirectory(serverId), trackId);
export const bandsOf = (serverId: string, trackId: number) => readBandsFile(shelfDirectory(serverId), trackId);

const index = () => new File(Paths.document, "downloads.json");
/** Where the index is written before it takes the last one's place, so being closed halfway, or running out of room, never leaves half of one. */
const nextIndex = () => new File(Paths.document, "downloads.json.new");
const write = (shelves: Downloads["shelves"]) => {
  try {
    const file = nextIndex();
    if (!file.exists) file.create();
    file.write(JSON.stringify(shelves));
    file.moveSync(index(), { overwrite: true });
  } catch {
    // No room left on the phone. The last one saved stands, and what has changed since is saved with the next change.
  }
};
/** The index as it was last saved. The new one is whole if the app was closed after the old one went and before it took its place. */
function readIndex(): Downloads["shelves"] {
  for (const file of [index(), nextIndex()]) {
    try {
      if (file.exists) return JSON.parse(file.textSync()) as Downloads["shelves"];
    } catch {
      // Cut short, by a version that wrote over it.
    }
  }
  return {};
}

/** Removes every sealed file the index doesn't know: what a version before this one left, or a server that is gone. */
function sweep(shelves: Downloads["shelves"]) {
  const root = sealedDirectory();
  if (!root.exists) return;
  const folders = new Map(Object.entries(shelves).map(([serverId, shelf]) => [folderOf(serverId), shelf]));
  for (const folder of root.list()) {
    const shelf = folders.get(folder.name);
    if (!(folder instanceof Directory) || !shelf) folder.delete();
    else for (const file of folder.list()) if (!shelf.tracks[Number.parseInt(file.name, 10)]) file.delete();
  }
}

/** The tracks some playlist in `playlists` still has. The files of the rest are deleted. */
function wanted(serverId: string, tracks: Shelf["tracks"], playlists: Shelf["playlists"]) {
  const ids = new Set(Object.values(playlists).flatMap((playlist) => playlist.trackIds));
  const kept: Shelf["tracks"] = {};
  for (const entry of Object.values(tracks)) {
    if (ids.has(entry.track.id)) kept[entry.track.id] = entry;
    else {
      transfers.get(sealedFile(serverId, entry.track.id).uri)?.stop.abort();
      for (const file of [sealedFile(serverId, entry.track.id), replacementFile(serverId, entry.track.id), ...analysisFiles(shelfDirectory(serverId), entry.track.id)]) if (file.exists) file.delete();
    }
  }
  return kept;
}

/** The tracks on their way, by the address of their file. A server's own count against how many it may send at once, so one that can't be reached holds up no other. */
const transfers = new Map<string, { serverId: string; stop: AbortController }>();
/** How much of each track on its way is here, by the address of its file. It changes many times a second, so it is read when wanted (`runOf`) and tells no one. */
const arrivedSoFar = new Map<string, number>();
let gathering = false;
const allowed = () => useSettings.getState().downloadOver === "any" || !useNetwork.getState().mobileData;

export const useDownloads = create<Downloads>()((set, get) => {
  /** Saves a server's shelf and tells the screens. With nothing left on its way the run is over, and the next one counts from nothing. */
  const keep = (serverId: string, { tracks, playlists }: Shelf) => {
    const entries = Object.entries(tracks);
    const isOver = !entries.some(([, entry]) => isPending(entry)) && entries.some(([, entry]) => entry.fresh);
    const shelves = { ...get().shelves, [serverId]: { tracks: isOver ? Object.fromEntries(entries.map(([id, entry]) => [id, { ...entry, fresh: undefined }])) : tracks, playlists } };
    set({ shelves });
    write(shelves);
  };

  /** Changes one track's entry. */
  const mark = (serverId: string, trackId: number, change: Partial<Download>) => {
    const shelf = get().shelves[serverId];
    const entry = shelf?.tracks[trackId];
    if (!shelf || !entry) return;
    keep(serverId, { ...shelf, tracks: { ...shelf.tracks, [trackId]: { ...entry, ...change } } });
  };

  /** Fetches the analysis of every track that is here or on its way and hasn't got it, until a round of the servers brings nothing new. */
  const gather = async () => {
    if (gathering) return;
    gathering = true;
    try {
      for (let hasNew = true; hasNew; ) {
        hasNew = false;
        for (const server of useServers.getState().servers) {
          const wanted = () => Object.values(get().shelves[server.id]?.tracks ?? {}).map((entry) => entry.track.id);
          if (wanted().length && (await gatherAnalysis(server, shelfDirectory(server.id), wanted, allowed))) hasNew = true;
        }
      }
    } finally {
      gathering = false;
    }
  };

  /** Starts as many waiting tracks as there is room for, on a connection downloads may use. Runs again each time one finishes. */
  const pump = () => {
    set({ held: !allowed() });
    // Tracks on their way when the phone leaves Wi-Fi stop too, and wait for it.
    if (!allowed()) return transfers.forEach(({ stop }) => stop.abort());
    void gather();
    const quality = useSettings.getState().downloadQuality;
    for (const server of useServers.getState().servers) {
      for (const entry of Object.values(get().shelves[server.id]?.tracks ?? {})) {
        if ([...transfers.values()].filter(({ serverId }) => serverId === server.id).length >= useSettings.getState().downloadsAtOnce) break;
        const replacing = entry.state === "downloaded" && entry.replacing === "waiting";
        if (entry.state !== "waiting" && !replacing) continue;
        const file = sealedFile(server.id, entry.track.id);
        // One that was called off a moment ago is still letting go of its file. This runs again once it has.
        if (transfers.has(file.uri)) continue;
        const transfer = { serverId: server.id, stop: new AbortController() };
        const { signal } = transfer.stop;
        transfers.set(file.uri, transfer);
        // A new copy arrives beside the one it replaces, which plays until then.
        const into = replacing ? replacementFile(server.id, entry.track.id) : file;
        if (into.exists) into.delete();
        mark(server.id, entry.track.id, replacing ? { replacing: "arriving" } : { state: "arriving" });
        const wifiOnly = useSettings.getState().downloadOver === "wifi";
        void fetchSealed(server, entry.track, quality, into, { background: true, wifiOnly, signal, onBytes: (bytes) => arrivedSoFar.set(file.uri, bytes) })
          .then(async (arrived) => {
            // A new copy brings the server's latest analysis. A new track's is gathered as any missing one is.
            if (replacing) await renewAnalysis(server, shelfDirectory(server.id), entry.track.id);
            // Removed from the phone just as it arrived.
            if (signal.aborted) throw new Error("Called off.");
            if (replacing) into.moveSync(file, { overwrite: true });
            mark(server.id, entry.track.id, { ...arrived, state: "downloaded", bytes: file.size, replacing: undefined, fresh: true });
          })
          .catch(() => {
            // Called off, it wasn't at fault: it waits its turn again, if it is still wanted.
            const outcome = signal.aborted ? "waiting" : "failed";
            if (into.exists) into.delete();
            // The copy a new one was to replace stays, unless the move took it with it: then it is fetched again.
            if (replacing && file.exists) mark(server.id, entry.track.id, { replacing: outcome });
            else mark(server.id, entry.track.id, { state: replacing ? "waiting" : outcome, replacing: undefined });
          })
          .finally(() => {
            transfers.delete(file.uri);
            arrivedSoFar.delete(file.uri);
            pump();
          });
      }
    }
  };

  return {
    shelves: {},
    ready: false,
    held: false,
    load: () => {
      const shelves = readIndex();
      // Anything that was on its way when the app closed starts again.
      for (const shelf of Object.values(shelves)) {
        for (const entry of Object.values(shelf.tracks)) {
          if (entry.state === "arriving" || entry.state === "failed") entry.state = "waiting";
          if (entry.replacing) entry.replacing = "waiting";
        }
      }
      sweep(shelves);
      set({ shelves, ready: true });
      // The connection, and the rules in Settings about which to use and how many at once, decide whether more may start.
      useNetwork.subscribe(pump);
      useSettings.subscribe((now, before) => {
        if (now.downloadOver !== before.downloadOver || now.downloadsAtOnce !== before.downloadsAtOnce) pump();
      });
      // The servers are read from the keychain a moment after this; what was waiting starts once they are known.
      useServers.subscribe((now, before) => {
        if (now.servers !== before.servers) pump();
      });
      pump();
    },
    download: (server, playlist) => {
      const shelf = get().shelves[server.id] ?? { tracks: {}, playlists: {} };
      const directory = shelfDirectory(server.id);
      if (!directory.exists) directory.create({ intermediates: true });
      const tracks = { ...shelf.tracks };
      const quality = useSettings.getState().downloadQuality;
      for (const track of playlist.tracks) tracks[track.id] = { ...(tracks[track.id] ?? { suffix: arrivesAs(track, quality), state: "waiting", bytes: 0 }), track };
      const playlists = { ...shelf.playlists, [playlist.id]: { id: playlist.id, name: playlist.name, coverKey: playlist.coverKey, trackIds: playlist.tracks.map((track) => track.id) } };
      keep(server.id, { tracks: wanted(server.id, tracks, playlists), playlists });
      pump();
    },
    remove: (server, playlistId) => {
      const shelf = get().shelves[server.id];
      if (!shelf) return;
      const { [playlistId]: _gone, ...playlists } = shelf.playlists;
      keep(server.id, { tracks: wanted(server.id, shelf.tracks, playlists), playlists });
    },
    removeAll: (serverId) => {
      transfers.forEach((transfer) => transfer.serverId === serverId && transfer.stop.abort());
      const directory = shelfDirectory(serverId);
      if (directory.exists) directory.delete();
      const { [serverId]: _gone, ...shelves } = get().shelves;
      set({ shelves });
      write(shelves);
    },
    sync: async () => {
      askAgain();
      pump();
      if (!useSettings.getState().syncDownloads || !allowed()) return;
      for (const server of useServers.getState().servers) {
        for (const { id } of Object.values(get().shelves[server.id]?.playlists ?? {})) {
          const fresh = await clientFor(server)
            .playlists.byId.query({ id })
            .catch(() => null);
          // Unreachable, or gone from the server: the copy here stays as it is. So does one removed here while the server was answering.
          if (fresh && get().shelves[server.id]?.playlists[id]) get().download(server, { id, name: fresh.name, coverKey: fresh.coverKey, tracks: fresh.tracks });
        }
      }
    },
    refresh: (serverId, which) => {
      const shelf = get().shelves[serverId];
      if (!shelf) return;
      const quality = useSettings.getState().downloadQuality;
      const isChosen = { different: (entry: Download) => outdated(entry, quality), failed: hasFailed, all: () => true }[which];
      const again = (entry: Download): Download => (entry.state === "downloaded" ? { ...entry, replacing: "waiting" } : { ...entry, state: "waiting" });
      const tracks = Object.fromEntries(Object.entries(shelf.tracks).map(([id, entry]) => [id, isChosen(entry) && !isPending(entry) ? again(entry) : entry]));
      keep(serverId, { ...shelf, tracks });
      pump();
    },
    renew: (serverId, trackId) => {
      const entry = get().shelves[serverId]?.tracks[trackId];
      if (!entry || isPending(entry)) return;
      mark(serverId, trackId, { replacing: "waiting" });
      pump();
    },
  };
});

/** How a downloaded playlist is getting on: how many of its tracks are on the phone, out of how many, and how big they are. */
export function progressOf(shelf: Shelf | undefined, playlistId: number) {
  const playlist = shelf?.playlists[playlistId];
  if (!shelf || !playlist) return null;
  const entries = playlist.trackIds.map((id) => shelf.tracks[id]).filter((entry) => entry !== undefined);
  return {
    total: playlist.trackIds.length,
    done: entries.filter((entry) => entry.state === "downloaded").length,
    failed: entries.filter((entry) => entry.state === "failed").length,
    bytes: entries.reduce((sum, entry) => sum + entry.bytes, 0),
  };
}

/**
 * The run of downloads under way on a server's shelf, or among one playlist's
 * tracks: how many tracks have arrived out of how many, about how many bytes
 * that is, and what is on its way now. `isAgain` is a run of new copies only,
 * of tracks that are already here. A playlist arriving for the first time counts
 * every track of it that is here, whenever it came. Null when nothing is
 * waiting or on its way.
 */
export function runOf(serverId: string, shelf: Shelf | undefined, playlistId?: number) {
  const tracks = playlistId === undefined ? Object.values(shelf?.tracks ?? {}) : (shelf?.playlists[playlistId]?.trackIds ?? []).flatMap((id) => shelf?.tracks[id] ?? []);
  const pending = tracks.filter(isPending);
  if (!pending.length) return null;
  const quality = useSettings.getState().downloadQuality;
  const isAgain = pending.every((entry) => entry.state === "downloaded");
  const isHere = (entry: Download) => !isPending(entry) && (playlistId === undefined || isAgain ? !!entry.fresh : entry.state === "downloaded");
  const here = tracks.filter(isHere);
  const bytesHere = here.reduce((sum, entry) => sum + entry.bytes, 0);
  const coming = pending.map((entry) => {
    const bytes = arrivedSoFar.get(sealedFile(serverId, entry.track.id).uri) ?? 0;
    // A copy that will come out as the one here did is the size of the one here.
    const size = entry.state === "downloaded" && !outdated(entry, quality) ? entry.bytes : sizeAt(entry.track, quality);
    return { track: entry.track, isArriving: isArriving(entry), bytes, size: Math.max(size, bytes) };
  });
  return {
    total: tracks.filter((entry) => isHere(entry) || isPending(entry) || hasFailed(entry)).length,
    done: here.length,
    bytes: coming.reduce((sum, { bytes }) => sum + bytes, bytesHere),
    size: coming.reduce((sum, { size }) => sum + size, bytesHere),
    arriving: coming.filter((entry) => entry.isArriving),
    isAgain,
  };
}

/** How many tracks on a shelf couldn't be fetched, or fetched again. */
export const failedOn = (shelf: Shelf | undefined) => Object.values(shelf?.tracks ?? {}).filter(hasFailed).length;

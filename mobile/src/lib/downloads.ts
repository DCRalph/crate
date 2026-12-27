import { Directory, File, Paths } from "expo-file-system";
import { create } from "zustand";

import { analysisFiles, askAgain, gatherAnalysis, readAnalysis, readBandsFile } from "./analysis";
import { clientFor, type Track } from "./api";
import { arrivesAs, fetchSealed, sentAs } from "./media";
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
// A track keeps what it arrived as (`sent`). When the quality in Settings
// changes, `refresh` fetches every track that would come out different now;
// each one here plays until its new copy has arrived and taken its place.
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
  /** A copy at the quality now chosen is waiting or on its way, to take this one's place. */
  replacing?: "waiting" | "arriving";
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
  /** Downloads again, at the quality now chosen, every track from a server that would come out different. */
  refresh: (serverId: string) => void;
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
const write = (shelves: Downloads["shelves"]) => {
  const file = index();
  if (!file.exists) file.create();
  file.write(JSON.stringify(shelves));
};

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
    else for (const file of [sealedFile(serverId, entry.track.id), replacementFile(serverId, entry.track.id), ...analysisFiles(shelfDirectory(serverId), entry.track.id)]) if (file.exists) file.delete();
  }
  return kept;
}

let arriving = 0;
let gathering = false;
const allowed = () => useSettings.getState().downloadOver === "any" || !useNetwork.getState().mobileData;

export const useDownloads = create<Downloads>()((set, get) => {
  /** Changes one track's entry, saves, and tells the screens. */
  const mark = (serverId: string, trackId: number, change: Partial<Download>) => {
    const shelf = get().shelves[serverId];
    const entry = shelf?.tracks[trackId];
    if (!shelf || !entry) return;
    const shelves = { ...get().shelves, [serverId]: { ...shelf, tracks: { ...shelf.tracks, [trackId]: { ...entry, ...change } } } };
    set({ shelves });
    write(shelves);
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
    if (!allowed()) return;
    void gather();
    const quality = useSettings.getState().downloadQuality;
    for (const server of useServers.getState().servers) {
      for (const entry of Object.values(get().shelves[server.id]?.tracks ?? {})) {
        if (arriving >= useSettings.getState().downloadsAtOnce) return;
        const replacing = entry.state === "downloaded" && entry.replacing === "waiting";
        if (entry.state !== "waiting" && !replacing) continue;
        arriving++;
        const file = sealedFile(server.id, entry.track.id);
        // A new copy arrives beside the one it replaces, which plays until then.
        const into = replacing ? replacementFile(server.id, entry.track.id) : file;
        if (into.exists) into.delete();
        mark(server.id, entry.track.id, replacing ? { replacing: "arriving" } : { state: "arriving" });
        void fetchSealed(server, entry.track, quality, into, { background: true })
          .then((arrived) => {
            if (replacing) into.moveSync(file, { overwrite: true });
            mark(server.id, entry.track.id, { ...arrived, state: "downloaded", bytes: file.size, replacing: undefined });
          })
          .catch(() => {
            if (!replacing) return mark(server.id, entry.track.id, { state: "failed" });
            // The copy already here stays, unless the move took it with it: then it is fetched again.
            if (into.exists) into.delete();
            mark(server.id, entry.track.id, file.exists ? { replacing: undefined } : { state: "waiting", replacing: undefined });
          })
          .finally(() => {
            arriving--;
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
      const file = index();
      const shelves = file.exists ? (JSON.parse(file.textSync()) as Downloads["shelves"]) : {};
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
      const shelves = { ...get().shelves, [server.id]: { tracks: wanted(server.id, tracks, playlists), playlists } };
      set({ shelves });
      write(shelves);
      pump();
    },
    remove: (server, playlistId) => {
      const shelf = get().shelves[server.id];
      if (!shelf) return;
      const { [playlistId]: _gone, ...playlists } = shelf.playlists;
      const shelves = { ...get().shelves, [server.id]: { tracks: wanted(server.id, shelf.tracks, playlists), playlists } };
      set({ shelves });
      write(shelves);
    },
    removeAll: (serverId) => {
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
    refresh: (serverId) => {
      const quality = useSettings.getState().downloadQuality;
      const shelf = get().shelves[serverId];
      if (!shelf) return;
      const tracks = Object.fromEntries(Object.entries(shelf.tracks).map(([id, entry]) => [id, outdated(entry, quality) ? { ...entry, replacing: entry.replacing ?? "waiting" } : entry]));
      const shelves = { ...get().shelves, [serverId]: { ...shelf, tracks } };
      set({ shelves });
      write(shelves);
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

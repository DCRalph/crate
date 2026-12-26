import { TRPCClientError } from "@trpc/client";
import { Directory, File, Paths } from "expo-file-system";
import { create } from "zustand";

import { analysisFile, saveAnalysis } from "./analysis";
import { clientFor, type Track } from "./api";
import { arrivesAs, fetchSealed, sentAs } from "./media";
import { useNetwork } from "./network";
import { useServers, type Server } from "./servers";
import { useSettings, type Quality } from "./settings";
import { folderOf, sealedDirectory, shelfDirectory } from "./shelf";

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
// What the server's analysis found in a track is kept beside it (`analysis.ts`),
// so that Automix mixes with no connection too.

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
  /** All of its analysis is here. Missing until then, and on a track downloaded before that was kept. */
  analysed?: true;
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
  /** Carries on with what is still to come, and brings every downloaded playlist up to date with its server, when Settings asks for that and the connection is one downloads may use. */
  sync: () => Promise<void>;
  /** Downloads again, at the quality now chosen, every track from a server that would come out different. */
  refresh: (serverId: string) => void;
};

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
    else for (const file of [sealedFile, replacementFile, analysisFile].map((of) => of(serverId, entry.track.id))) if (file.exists) file.delete();
  }
  return kept;
}

/** Keeps what the server's analysis found in a track, and says whether that is all of it. What is here already isn't fetched again: the client answers for it. */
async function keepAnalysis(server: Server, trackId: number) {
  const { library } = clientFor(server);
  const input = { trackId };
  const [structure, waveform, waveformDetail] = await Promise.all([library.structure.query(input), library.waveform.query(input), library.waveformDetail.query(input)]);
  saveAnalysis(server.id, trackId, { structure, waveform, waveformDetail });
  // The fine waveform is null for a long set, and stays so.
  return structure !== null && waveform !== null;
}

/** Tracks whose analysis is asked for together, in one request. The server decodes each for its fine waveform. */
const analysesAtOnce = 4;
/** How long a track the server hadn't analysed yet is left before it is asked about again. */
const askAgainMs = 60 * 60 * 1000;

let arriving = 0;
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

  /** The servers whose tracks' analysis is being fetched, and when each track without it was last asked about. */
  const analysing = new Set<string>();
  const askedAt = new Map<string, number>();
  /** Fetches the analysis of every track on a server's shelf that is here without it, a few at a time, beside the audio. Stops when the server is out of reach, until `pump` next runs. */
  const analyse = async (server: Server) => {
    if (analysing.has(server.id)) return;
    analysing.add(server.id);
    const keyOf = (trackId: number) => `${server.id}:${trackId}`;
    const missing = () =>
      Object.values(get().shelves[server.id]?.tracks ?? {})
        .filter(({ track, analysed }) => !analysed && Date.now() - (askedAt.get(keyOf(track.id)) ?? 0) > askAgainMs)
        .slice(0, analysesAtOnce);
    let isReached = true;
    for (let next = missing(); next.length && isReached && allowed(); next = missing()) {
      await Promise.all(
        next.map(async ({ track }) => {
          askedAt.set(keyOf(track.id), Date.now());
          try {
            if (await keepAnalysis(server, track.id)) mark(server.id, track.id, { analysed: true });
          } catch (failure) {
            // Refused, as for a track that is gone, it is left a while like any other. With no answer at all it wasn't asked.
            if (failure instanceof TRPCClientError && failure.data) return;
            askedAt.delete(keyOf(track.id));
            isReached = false;
          }
        }),
      );
    }
    analysing.delete(server.id);
  };

  /** Starts as many waiting tracks as there is room for, on a connection downloads may use. Runs again each time one finishes. */
  const pump = () => {
    set({ held: !allowed() });
    if (!allowed()) return;
    for (const server of useServers.getState().servers) void analyse(server);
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

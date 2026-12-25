import { clientFor, type Album, type Playlist, type Track } from "./api";
import { usePlayer } from "./player";
import type { Server } from "./servers";

/** Something that can be picked up and dropped: a track, an album or a playlist to be put somewhere, or a row of the queue itself. */
export type Cargo =
  | { kind: "track"; track: Track }
  | { kind: "album"; album: Pick<Album, "id" | "name" | "artistName"> }
  | { kind: "playlist"; playlist: Pick<Playlist, "id" | "name" | "coverKey"> }
  | { kind: "row"; track: Track; position: number };

export const cargoName = (cargo: Cargo) => (cargo.kind === "album" ? cargo.album.name : cargo.kind === "playlist" ? cargo.playlist.name : cargo.track.title);

/** The tracks in it. An album's and a playlist's are asked for from the server. */
export async function tracksOf(server: Server, cargo: Cargo): Promise<Track[]> {
  const { library, playlists } = clientFor(server);
  switch (cargo.kind) {
    case "album":
      return (await library.album.query({ id: cargo.album.id })).tracks;
    case "playlist":
      return (await playlists.byId.query({ id: cargo.playlist.id })).tracks;
    default:
      return [cargo.track];
  }
}

/** Plays an album or a playlist from its start. */
export const playAll = (server: Server, cargo: Extract<Cargo, { kind: "album" | "playlist" }>) =>
  tracksOf(server, cargo)
    .then((tracks) => usePlayer.getState().play(server, tracks, 0, cargo.kind === "album" ? `album:${cargo.album.id}` : `playlist:${cargo.playlist.id}`))
    .catch(() => undefined);

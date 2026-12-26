import { Directory, File, Paths } from "expo-file-system";
import { create } from "zustand";

import type { Track } from "./api";
import { folderOf } from "./downloads";
import { fetchSealed, sentAs } from "./media";
import type { Server } from "./servers";
import { useSettings, type Quality } from "./settings";

// The tracks played last, kept for a while so they play again at once and with
// no connection. Each is sealed for this device, as a download is, and only the
// last few are kept (Settings says how many). They are in the system's cache
// folder, so iOS may clear them when the phone runs short of room.

type Kept = {
  serverId: string;
  trackId: number;
  /** What it arrived as (`sentAs`), and the kind of audio inside. */
  sent: string;
  suffix: string;
  bytes: number;
};

const directory = () => new Directory(Paths.cache, "played");
const index = () => new File(directory(), "index.json");
const nameOf = (serverId: string, trackId: number) => `${folderOf(serverId)}-${trackId}.crt`;
const fileOf = (entry: Kept) => new File(directory(), nameOf(entry.serverId, entry.trackId));

/** The tracks kept, the last played first. One copy of each. */
export const useRecent = create<{ kept: Kept[] }>()(() => ({ kept: [] }));

function save(kept: Kept[]) {
  useRecent.setState({ kept });
  if (!directory().exists) directory().create({ intermediates: true });
  const file = index();
  if (!file.exists) file.create();
  file.write(JSON.stringify(kept));
}

/** Keeps the entries that pass and deletes the rest, files and all. */
function keepOnly(wanted: (entry: Kept, position: number) => boolean) {
  const { kept } = useRecent.getState();
  const staying = kept.filter(wanted);
  if (staying.length === kept.length) return;
  for (const entry of kept) {
    const file = fileOf(entry);
    if (!staying.includes(entry) && file.exists) file.delete();
  }
  save(staying);
}

/** Lets go of the oldest, down to as many as Settings keeps. Called once a track that arrived has been opened, as with none kept it goes too. */
export const trimRecent = () => keepOnly((_, position) => position < useSettings.getState().keepPlayed);
/** Forgets what was kept from one server, or from all of them. */
export const forgetRecent = (serverId?: string) => keepOnly((entry) => serverId !== undefined && entry.serverId !== serverId);
/** Forgets one track, whose copy turned out not to open. */
export const forgetTrack = (serverId: string, trackId: number) => keepOnly((entry) => entry.serverId !== serverId || entry.trackId !== trackId);

/** Reads back what was kept when the app was last open, once, at launch. */
export function loadRecent() {
  if (!directory().exists) return;
  let kept: Kept[] = [];
  try {
    if (index().exists) kept = JSON.parse(index().textSync()) as Kept[];
  } catch {
    // Cut short as the app closed. The files go below, and the tracks are fetched again.
  }
  const names = new Set([index().name, ...kept.map((entry) => fileOf(entry).name)]);
  for (const item of directory().list()) if (!names.has(item.name)) item.delete();
  useRecent.setState({ kept: kept.filter((entry) => fileOf(entry).exists) });
  trimRecent();
  useSettings.subscribe((now, before) => {
    if (now.keepPlayed !== before.keepPlayed) trimRecent();
  });
}

/** The copy kept of a track, if there is one and iOS hasn't cleared it. */
export function recentOf(serverId: string, trackId: number) {
  const entry = useRecent.getState().kept.find((entry) => entry.serverId === serverId && entry.trackId === trackId);
  if (!entry) return null;
  const sealed = fileOf(entry);
  return sealed.exists ? { sealed, sent: entry.sent, suffix: entry.suffix } : null;
}

/** Puts a track that is played again at the front, so it is the last to go. */
export function touchRecent(serverId: string, trackId: number) {
  const { kept } = useRecent.getState();
  const entry = kept.find((entry) => entry.serverId === serverId && entry.trackId === trackId);
  if (entry && entry !== kept[0]) save([entry, ...kept.filter((other) => other !== entry)]);
}

/** Tracks on their way, by the file each arrives in, so one asked for twice is fetched once. */
const arriving = new Map<string, ReturnType<typeof fetchNow>>();

/** Fetches a track at `quality` and keeps it, in place of any copy kept before. */
export function fetchRecent(server: Server, track: Track, quality: Quality) {
  const name = `${nameOf(server.id, track.id)}.${sentAs(track, quality).replace("@", "-")}`;
  const underway = arriving.get(name);
  if (underway) return underway;
  const work = fetchNow(server, track, quality, name).finally(() => arriving.delete(name));
  arriving.set(name, work);
  return work;
}

async function fetchNow(server: Server, track: Track, quality: Quality, name: string) {
  if (!directory().exists) directory().create({ intermediates: true });
  const into = new File(directory(), name);
  if (into.exists) into.delete();
  try {
    const { suffix, sent } = await fetchSealed(server, track, quality, into);
    const entry: Kept = { serverId: server.id, trackId: track.id, sent, suffix, bytes: into.size };
    const sealed = fileOf(entry);
    into.moveSync(sealed, { overwrite: true });
    save([entry, ...useRecent.getState().kept.filter((other) => other.serverId !== server.id || other.trackId !== track.id)]);
    return { sealed, sent, suffix };
  } catch (failure) {
    const left = new File(directory(), name);
    if (left.exists) left.delete();
    throw failure;
  }
}

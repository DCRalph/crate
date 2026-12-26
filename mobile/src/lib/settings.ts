import { File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { create } from "zustand";

import type { Normalise } from "~/lib/replay-gain";
import { onCloudChange, readCloud, writeCloud } from "./cloud";

/**
 * The most a track is asked for at, in kbps, best first. `null` is the file
 * as it is on the server. Anything above is converted to AAC by the server.
 */
export const qualities = [null, 320, 256, 192, 128, 96] as const;
export type Quality = (typeof qualities)[number];
/** The qualities a track is converted for. */
export const bitrates = qualities.filter((quality) => quality !== null);
const qualityNames = {
  original: "Original",
  320: "Very high",
  256: "High",
  192: "Normal",
  128: "Low",
  96: "Data saver",
} satisfies Record<Exclude<Quality, null> | "original", string>;
export const qualityName = (quality: Quality) => (quality === null ? qualityNames.original : qualityNames[quality]);
/** "256 kbps, about 115 MB an hour", or what Original means. */
export const qualityDetail = (quality: Quality) =>
  quality === null ? "The file as it is on the server" : `${quality} kbps, about ${Math.round((quality * 3600) / 8 / 1000)} MB an hour`;

/** Seconds one track fades into the next. 0 is none: the next starts as the last one ends. */
export const crossfades = [0, 3, 6, 9] as const;
/** How many of the tracks played last are kept on the phone. 0 is none. */
export const keptCounts = [0, 10, 25, 50, 100, 250] as const;
/** Tracks downloaded at the same time. */
export const downloadCounts = [2, 4, 6] as const;
export const appearances = ["auto", "day", "night"] as const;
/** How Now playing is laid out: everything (with the queue), the cover, the name and the keys alone, a visualiser, or both decks and the mixer. */
export const nowPlayingModes = ["detailed", "minimal", "visual", "mix"] as const;
/** What an iPad has beside the page: the queue, the track that is playing, the mix, or nothing. */
export const sides = ["queue", "playing", "mix", "none"] as const;
/** The colour of the band: title strips, the Play key, switches. Each is light enough to carry ink. */
export const accents = {
  coral: { band: "#ef5b34", bandDown: "#c94522" },
  amber: { band: "#f2a630", bandDown: "#c9841c" },
  mint: { band: "#5fc9a3", bandDown: "#3f9f7c" },
  sky: { band: "#63b5e8", bandDown: "#3f8ebf" },
  rose: { band: "#f17c9c", bandDown: "#c95776" },
} as const;
export type Accent = keyof typeof accents;

/** How the person wants the app to behave. This is what iCloud carries between their devices; music and sign-ins never are. */
export type Preferences = {
  streamQuality: Quality;
  /** The same, while the phone is on mobile data. */
  streamQualityMobile: Quality;
  /** On Wi-Fi, a track downloaded at a lower quality than `streamQuality` streams at that instead. */
  streamOverDownloads: boolean;
  /** How many of the tracks played last stay on the phone for a while (`recent.ts`). */
  keepPlayed: (typeof keptCounts)[number];
  /** Evens out loudness from how loud the server measured each track to be. */
  normalise: Normalise;
  crossfade: (typeof crossfades)[number];
  /** Mixes each track into the next on the beat, the way a DJ would. Tracks are then fetched whole before they play. */
  automix: boolean;
  /** The queue is saved to the server as it changes, so another device can carry on from it. */
  syncQueue: boolean;
  /** Used for tracks downloaded from now on; what is already on the phone stays as it arrived. */
  downloadQuality: Quality;
  /** Streamed tracks arrive encrypted for this phone too. They start once they have fully arrived. */
  sealStreams: boolean;
  /** The connections downloads, and keeping them up to date, may use. */
  downloadOver: "wifi" | "any";
  /** Downloaded playlists follow the server: tracks added there arrive here, and ones taken out go. */
  syncDownloads: boolean;
  downloadsAtOnce: (typeof downloadCounts)[number];
  /** Day or night whatever the phone says, or following it. */
  appearance: (typeof appearances)[number];
  accent: Accent;
  nowPlaying: (typeof nowPlayingModes)[number];
  /** The visualiser Now playing shows, by its id. */
  visualiser: string;
  side: (typeof sides)[number];
};
// Wi-Fi gets the file as it is; mobile data and downloads are converted, to spare the data plan and the phone's room.
const defaults: Preferences = {
  streamQuality: null,
  streamQualityMobile: 192,
  streamOverDownloads: true,
  keepPlayed: 50,
  normalise: "off",
  crossfade: 0,
  automix: false,
  syncQueue: true,
  downloadQuality: 256,
  sealStreams: true,
  downloadOver: "wifi",
  syncDownloads: true,
  downloadsAtOnce: 2,
  appearance: "auto",
  accent: "coral",
  nowPlaying: "detailed",
  visualiser: "ribbons",
  side: "queue",
};

type Settings = Preferences & {
  /** Whether this phone shares its preferences through iCloud. Each phone chooses for itself. */
  cloudSync: boolean;
  load: () => void;
  change: (patch: Partial<Preferences>) => void;
  setCloudSync: (on: boolean) => void;
};

/** Whether `value` is one of `choices`, for reading a saved choice back. */
const oneOf = <const T>(choices: readonly T[], value: unknown): value is T => choices.some((choice) => choice === value);
const accentNames = Object.keys(accents) as Accent[];

/** The preferences in a saved string, leaving out anything that isn't one: it may come from a newer or older version of the app on another device. */
function parse(saved: string | null): Partial<Preferences> & { cloudSync?: boolean } {
  let found: Record<string, unknown> | null = null;
  try {
    found = saved ? (JSON.parse(saved) as Record<string, unknown> | null) : null;
  } catch {
    // Not ours, or cut short.
  }
  if (!found || typeof found !== "object") return {};
  return {
    ...(oneOf(qualities, found.streamQuality) ? { streamQuality: found.streamQuality } : {}),
    ...(oneOf(qualities, found.streamQualityMobile) ? { streamQualityMobile: found.streamQualityMobile } : {}),
    ...(typeof found.streamOverDownloads === "boolean" ? { streamOverDownloads: found.streamOverDownloads } : {}),
    ...(oneOf(keptCounts, found.keepPlayed) ? { keepPlayed: found.keepPlayed } : {}),
    ...(oneOf(["off", "track", "album"], found.normalise) ? { normalise: found.normalise } : {}),
    ...(oneOf(crossfades, found.crossfade) ? { crossfade: found.crossfade } : {}),
    ...(typeof found.automix === "boolean" ? { automix: found.automix } : {}),
    ...(typeof found.syncQueue === "boolean" ? { syncQueue: found.syncQueue } : {}),
    ...(oneOf(qualities, found.downloadQuality) ? { downloadQuality: found.downloadQuality } : {}),
    ...(oneOf(downloadCounts, found.downloadsAtOnce) ? { downloadsAtOnce: found.downloadsAtOnce } : {}),
    ...(oneOf(appearances, found.appearance) ? { appearance: found.appearance } : {}),
    ...(oneOf(accentNames, found.accent) ? { accent: found.accent } : {}),
    ...(oneOf(nowPlayingModes, found.nowPlaying) ? { nowPlaying: found.nowPlaying } : {}),
    ...(typeof found.visualiser === "string" ? { visualiser: found.visualiser } : {}),
    ...(oneOf(sides, found.side) ? { side: found.side } : {}),
    ...(typeof found.sealStreams === "boolean" ? { sealStreams: found.sealStreams } : {}),
    ...(found.downloadOver === "wifi" || found.downloadOver === "any" ? { downloadOver: found.downloadOver } : {}),
    ...(typeof found.syncDownloads === "boolean" ? { syncDownloads: found.syncDownloads } : {}),
    ...(typeof found.cloudSync === "boolean" ? { cloudSync: found.cloudSync } : {}),
  };
}

/** Only the preferences out of the store, in the order of `defaults`. */
const preferencesOf = (state: Preferences) => Object.fromEntries((Object.keys(defaults) as (keyof Preferences)[]).map((key) => [key, state[key]])) as Preferences;

const file = () => new File(Paths.document, "settings.json");
/** Where they are on a TV, which has no folder that lasts for a file to be in. */
const tvKey = "crate.settings.v1";
function readSaved() {
  if (Platform.isTV) return SecureStore.getItem(tvKey);
  const saved = file();
  return saved.exists ? saved.textSync() : null;
}
function writeSaved(text: string) {
  if (Platform.isTV) return SecureStore.setItem(tvKey, text);
  const saved = file();
  if (!saved.exists) saved.create();
  saved.write(text);
}

/**
 * The app's settings. Saved on the phone, and, when the person turns iCloud
 * on, in their iCloud too: a change here goes there, and a change made on
 * another device arrives here while the app runs.
 */
export const useSettings = create<Settings>()((set, get) => {
  const saveHere = () => writeSaved(JSON.stringify({ ...preferencesOf(get()), cloudSync: get().cloudSync }));
  /** Takes on what iCloud holds. Only preferences: whether to use iCloud at all is this phone's own choice. */
  const adopt = (fromCloud: string | null) => {
    const { cloudSync: _theirs, ...preferences } = parse(fromCloud);
    set(preferences);
    saveHere();
  };

  onCloudChange((value) => {
    if (get().cloudSync) adopt(value);
  });

  return {
    ...defaults,
    cloudSync: false,
    load: () => {
      set(parse(readSaved()));
      if (get().cloudSync) adopt(readCloud());
    },
    change: (patch) => {
      set(patch);
      saveHere();
      if (get().cloudSync) writeCloud(JSON.stringify(preferencesOf(get())));
    },
    setCloudSync: (cloudSync) => {
      set({ cloudSync });
      saveHere();
      if (!cloudSync) return;
      // What is already in iCloud wins, so turning this on on a second phone brings the first one's choices over.
      const there = readCloud();
      if (there) adopt(there);
      else writeCloud(JSON.stringify(preferencesOf(get())));
    },
  };
});

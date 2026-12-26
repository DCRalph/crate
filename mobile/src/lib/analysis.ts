import { TRPCClientError } from "@trpc/client";
import { File, type Directory } from "expo-file-system";

import type { MixTrack } from "~/lib/automix/plan";
import { clientFor } from "./api";
import type { Server } from "./servers";

// What the server's analysis knows of a downloaded track, kept beside its
// audio so that Automix, the waveforms and the visualisers need no connection:
// the beats, sections and waveform a mix is planned from in one file, and the
// waveform fine enough to see its beats, for Mix, in another. Tempo, key and
// gain come with the track itself (`downloads.ts`). About 35 KB a track.

type Library = ReturnType<typeof clientFor>["library"];
type Input = { trackId: number };
export type Analysis = Pick<MixTrack, "structure"> & { peaks: number[] };

/** The files, in the order they are fetched: what a mix can't do without goes first. The fine waveform is decoded as it is asked for, so the server is given one at a time. Null is a track the server hasn't one for. */
const kinds = [
  {
    ending: "json",
    atOnce: 10,
    ask: async (library: Library, input: Input) => {
      const [structure, peaks] = await Promise.all([library.structure.query(input), library.waveform.query(input)]);
      return structure && peaks ? JSON.stringify({ structure, peaks } satisfies Analysis) : null;
    },
  },
  { ending: "wave", atOnce: 1, ask: (library: Library, input: Input) => library.waveformDetail.query(input) },
];

export const analysisFiles = (directory: Directory, trackId: number) => kinds.map(({ ending }) => new File(directory, `${trackId}.${ending}`));

/** Files the server had nothing for, by address. They aren't asked for again until `askAgain`. */
const without = new Set<string>();
export const askAgain = () => without.clear();

/**
 * Fetches what is missing for the tracks `wanted` gives, which is asked again
 * before each few, as downloads come and go meanwhile. It stops when the
 * server can't be reached or `mayGoOn` says so, and carries on from there the
 * next time. Says whether anything arrived.
 */
export async function gatherAnalysis(server: Server, directory: Directory, wanted: () => number[], mayGoOn: () => boolean) {
  const { library } = clientFor(server);
  let hasNew = false;
  for (const { ending, atOnce, ask } of kinds) {
    while (mayGoOn() && directory.exists) {
      const here = new Set(directory.list().map((item) => item.name));
      const missing = wanted()
        .map((trackId) => ({ trackId, file: new File(directory, `${trackId}.${ending}`) }))
        .filter(({ file }) => !here.has(file.name) && !without.has(file.uri))
        .slice(0, atOnce);
      if (!missing.length) break;
      const reached = await Promise.all(
        missing.map(async ({ trackId, file }) => {
          try {
            const found = await ask(library, { trackId });
            if (found === null) without.add(file.uri);
            // Its download may have been removed while the server was answering.
            else if (directory.exists && wanted().includes(trackId)) {
              file.write(found);
              hasNew = true;
            }
            return true;
          } catch (failure) {
            // Only a refusal carries data: the track is gone from the server, say. Anything else is the connection.
            if (!(failure instanceof TRPCClientError) || !failure.data) return false;
            without.add(file.uri);
            return true;
          }
        }),
      );
      if (reached.includes(false)) return hasNew;
    }
  }
  return hasNew;
}

/** Reads back what a mix is planned from. Null when it isn't on the phone. */
export function readAnalysis(directory: Directory, trackId: number) {
  const [file] = analysisFiles(directory, trackId);
  if (!file?.exists) return null;
  try {
    return JSON.parse(file.textSync()) as Analysis;
  } catch {
    // Cut short by the app being closed as it was written. It is fetched again.
    file.delete();
    return null;
  }
}

/** Reads back the fine waveform, as the server gives it. */
export function readFineWaveform(directory: Directory, trackId: number) {
  const [, file] = analysisFiles(directory, trackId);
  return file?.exists ? file.textSync() : null;
}

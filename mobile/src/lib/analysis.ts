import type { TRPCLink } from "@trpc/client";
import type { inferRouterOutputs } from "@trpc/server";
import { observable } from "@trpc/server/observable";
import { File } from "expo-file-system";

import type { AppRouter } from "~/server/api/root";
import { shelfDirectory } from "./shelf";

// What the server's analysis found in each downloaded track, kept beside its
// audio (`downloads.ts`): the beats and sections and the waveform that Automix
// plans a mix from, and the fine waveform Mix draws. It is fetched and read
// back by the names the API has for it, so whatever asks the API for any of
// it, the player or a screen, has it from the phone with no connection.

const kinds = ["structure", "waveform", "waveformDetail"] as const;
export type Analysis = Pick<inferRouterOutputs<AppRouter>["library"], (typeof kinds)[number]>;

export const analysisFile = (serverId: string, trackId: number) => new File(shelfDirectory(serverId), `${trackId}.json`);

export function saveAnalysis(serverId: string, trackId: number, analysis: Analysis) {
  const file = analysisFile(serverId, trackId);
  if (!file.exists) file.create();
  file.write(JSON.stringify(analysis));
}

function analysisOf(serverId: string, trackId: number) {
  try {
    const file = analysisFile(serverId, trackId);
    return file.exists ? (JSON.parse(file.textSync()) as Analysis) : null;
  } catch {
    // Cut short as the app closed. The server is asked instead.
    return null;
  }
}

/** Goes before the links that reach a server, and answers from the phone what is asked of a downloaded track's analysis. What isn't here, or the server hadn't found yet, goes on to the server. */
export const analysisLink =
  (serverId: string): TRPCLink<AppRouter> =>
  () =>
  ({ op, next }) => {
    const kind = kinds.find((kind) => op.path === `library.${kind}`);
    const data = kind && analysisOf(serverId, (op.input as { trackId: number }).trackId)?.[kind];
    if (data === undefined || data === null) return next(op);
    return observable((observer) => {
      observer.next({ result: { type: "data", data } });
      observer.complete();
    });
  };

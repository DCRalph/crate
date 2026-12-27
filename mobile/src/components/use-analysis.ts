import { useQuery } from "@tanstack/react-query";

import { useTRPC } from "@/lib/api";
import { analysisOf, bandsOf } from "@/lib/downloads";
import { useActiveServer } from "@/lib/servers";

// What the server's analysis knows of a track, for drawing it. A downloaded
// track's is on the phone and is read from there; any other's is asked for.
// Null until it is known, and for a track that has none.

const input = (trackId: number | undefined) => ({ trackId: trackId ?? 0 });
const options = (trackId: number | undefined) => ({ enabled: trackId !== undefined, staleTime: Infinity });

/** Its beats and sections. */
export function useStructure(trackId: number | undefined) {
  const trpc = useTRPC();
  const server = useActiveServer();
  const initialData = () => (server && trackId !== undefined ? analysisOf(server.id, trackId)?.structure : undefined);
  return useQuery(trpc.library.structure.queryOptions(input(trackId), { ...options(trackId), initialData })).data ?? null;
}

/** Its waveform, a thousand numbers from 0 to 255. */
export function useWaveform(trackId: number | undefined) {
  const trpc = useTRPC();
  const server = useActiveServer();
  const initialData = () => (server && trackId !== undefined ? analysisOf(server.id, trackId)?.peaks : undefined);
  return useQuery(trpc.library.waveform.queryOptions(input(trackId), { ...options(trackId), retry: false, initialData })).data ?? null;
}

/** Its bass, mids and highs, fine enough to see the beats, as base64 (`readBands`). The server takes a second or two over them. */
export function useBands(trackId: number | undefined) {
  const trpc = useTRPC();
  const server = useActiveServer();
  const initialData = () => (server && trackId !== undefined ? (bandsOf(server.id, trackId) ?? undefined) : undefined);
  return useQuery(trpc.library.waveformBands.queryOptions(input(trackId), { ...options(trackId), retry: false, initialData })).data ?? null;
}

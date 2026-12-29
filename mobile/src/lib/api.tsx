import { useState, type ReactNode } from "react";
import { focusManager, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createTRPCClient, httpBatchLink, httpLink, isTRPCClientError, splitLink, type TRPCClient } from "@trpc/client";
import type { inferRouterOutputs } from "@trpc/server";
import { createTRPCContext } from "@trpc/tanstack-react-query";
import { addNetworkStateListener } from "expo-network";
import { AppState } from "react-native";
import superjson from "superjson";

import type { AppRouter } from "~/server/api/root";
import { device } from "./layout";
import { authHeaders, type Server } from "./servers";

/**
 * The server's own API, typed. `AppRouter` is imported as a type only, so
 * none of the server's code is in the app; TypeScript erases the import.
 * In a screen:
 *   const trpc = useTRPC();
 *   const album = useQuery(trpc.library.album.queryOptions({ id }));
 */
export const { TRPCProvider, useTRPC } = createTRPCContext<AppRouter>();

export type RouterOutputs = inferRouterOutputs<AppRouter>;
/** A track as lists and the player hold it. */
export type Track = RouterOutputs["library"]["album"]["tracks"][number];
export type Album = RouterOutputs["library"]["home"]["added"][number];
export type Playlist = RouterOutputs["playlists"]["tree"]["playlists"][number];

const clients = new Map<string, TRPCClient<AppRouter>>();

/**
 * The client for one server, for code that isn't a screen (the player, the
 * downloads). Screens get the same one through `ServerProvider`.
 */
export function clientFor(server: Server) {
  const key = `${server.id}:${server.token}`;
  let client = clients.get(key);
  if (!client) {
    // Not the streaming link the website uses: a phone's fetch has no readable body to stream from.
    const options = { url: `${server.url}/api/trpc`, transformer: superjson, headers: () => authHeaders(server) };
    client = createTRPCClient<AppRouter>({
      // Listening for news of the decks is a request held open, which nothing else should wait in a batch with.
      links: [splitLink({ condition: ({ path }) => path === "decks.listen", true: httpLink(options), false: httpBatchLink(options) })],
    });
    clients.set(key, client);
  }
  return client;
}

/** Why the server's answer didn't come, for the person. */
export function whyNot(error: unknown) {
  if (!isTRPCClientError<AppRouter>(error)) return "That didn't work.";
  if (error.data?.code === "UNAUTHORIZED") return `The server has signed this ${device} out. Add the server again to pair it.`;
  return error.data ? error.message : "Couldn't reach the server.";
}

// What is on screen is asked for again when the app is come back to and when the phone is back on a network, if it is older than `staleTime`. In a browser these are known without being told.
focusManager.setEventListener((setFocused) => {
  const returned = AppState.addEventListener("change", (state) => setFocused(state === "active"));
  return () => returned.remove();
});
onlineManager.setEventListener((setOnline) => {
  const changed = addNetworkStateListener((state) => setOnline(state.isConnected ?? true));
  return () => changed.remove();
});

/**
 * Everything under it talks to `server`. Give it the server's token as its key,
 * so changing server, or pairing with one again, starts with nothing remembered.
 */
export function ServerProvider({ server, children }: { server: Server; children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        // A phone changes network all the time, so what is on screen is kept and refreshed when it is back.
        // Asked even with no connection, so a page can say it couldn't reach the server instead of waiting for one.
        defaultOptions: { queries: { staleTime: 30_000, retry: 1, networkMode: "always", refetchOnReconnect: true }, mutations: { networkMode: "always" } },
      }),
  );
  return (
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={clientFor(server)} queryClient={queryClient}>
        {children}
      </TRPCProvider>
    </QueryClientProvider>
  );
}

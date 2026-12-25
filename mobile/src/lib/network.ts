import * as Network from "expo-network";
import { create } from "zustand";

import type { Server } from "./servers";

/**
 * Whether the phone is on mobile data. Anything else (Wi-Fi, a cable, not yet
 * known) counts as not. Downloads and the quality music streams at both go by
 * it. `watchNetwork` starts it, once, at launch.
 */
export const useNetwork = create<{ mobileData: boolean }>()(() => ({ mobileData: false }));

export function watchNetwork() {
  const changed = (state: Network.NetworkState) => useNetwork.setState({ mobileData: state.type === Network.NetworkStateType.CELLULAR });
  Network.addNetworkStateListener(changed);
  void Network.getNetworkStateAsync().then(changed, () => undefined);
}

/** Servers that didn't answer, and when to ask again. */
const silentUntil = new Map<string, number>();

/** Whether a server answers, quickly. One that doesn't isn't asked again for half a minute, so each track isn't held up in turn. */
export async function answers(server: Server) {
  if ((silentUntil.get(server.id) ?? 0) > Date.now()) return false;
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), 1500);
  const isThere = await fetch(`${server.url}/api/app/hello`, { signal: giveUp.signal }).then(
    (response) => response.ok,
    () => false,
  );
  clearTimeout(timer);
  if (!isThere) silentUntil.set(server.id, Date.now() + 30_000);
  return isThere;
}

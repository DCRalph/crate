import * as Device from "expo-device";
import * as SecureStore from "expo-secure-store";
import { AppState, Platform } from "react-native";
import { create } from "zustand";

import { device } from "./layout";
import { agreeKey } from "./sealed";

/** A server this phone is paired with, and whose account it is paired as. */
export type Server = {
  id: string;
  /** The address it was added by, without a trailing slash. */
  url: string;
  name: string;
  user: { id: string; name: string; username: string; isAdmin: boolean };
  /** This device's token: an app password on the server, revocable there. Sent as a bearer token. */
  token: string;
  /** This device's public key, sent with requests for sealed audio. */
  deviceKey: string;
  /** Opens audio the server sealed for this device. */
  sealKey: string;
};

type Servers = {
  servers: Server[];
  activeId: string | null;
  /** False until the saved servers have been read at launch. */
  ready: boolean;
  load: () => Promise<void>;
  add: (server: Server) => void;
  remove: (id: string) => void;
  setActive: (id: string) => void;
};

// Tokens and keys are secrets, so the whole list lives in the keychain.
const storageKey = "crate.servers.v2";
/** Where the list was kept before, in an item that can't be read while the phone is locked. How an item may be read is set as it is made, so it moved. */
const lockedKey = "crate.servers.v1";
// iOS starts the app behind a locked screen when downloads finish, so the list can be read from the first time the phone is unlocked after it was turned on.
const options: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK };
const save = (state: Pick<Servers, "servers" | "activeId">) => SecureStore.setItemAsync(storageKey, JSON.stringify({ servers: state.servers, activeId: state.activeId }), options);

/** The saved list. If the keychain is locked it is asked again once the app is in front, rather than taken for empty. */
async function readSaved() {
  for (;;) {
    try {
      const saved = await SecureStore.getItemAsync(storageKey);
      if (saved) return saved;
      const before = await SecureStore.getItemAsync(lockedKey);
      if (!before) return null;
      await SecureStore.setItemAsync(storageKey, before, options);
      await SecureStore.deleteItemAsync(lockedKey);
      return before;
    } catch {
      if (AppState.currentState === "active") return null;
      await new Promise<void>((resolve) => {
        const opened = AppState.addEventListener("change", (state) => {
          if (state !== "active") return;
          opened.remove();
          resolve();
        });
      });
    }
  }
}

/** The servers this phone knows, and the one in use. Several can be paired; one is active at a time. */
export const useServers = create<Servers>()((set, get) => ({
  servers: [],
  activeId: null,
  ready: false,
  load: async () => {
    const saved = await readSaved();
    const parsed = saved ? (JSON.parse(saved) as Partial<Pick<Servers, "servers" | "activeId">>) : {};
    set({ servers: parsed.servers ?? [], activeId: parsed.activeId ?? null, ready: true });
  },
  add: (server) => {
    set({ servers: [...get().servers.filter((other) => other.id !== server.id), server], activeId: server.id });
    void save(get());
  },
  remove: (id) => {
    const servers = get().servers.filter((server) => server.id !== id);
    set({ servers, activeId: get().activeId === id ? (servers[0]?.id ?? null) : get().activeId });
    void save(get());
  },
  setActive: (activeId) => {
    set({ activeId });
    void save(get());
  },
}));

export const useActiveServer = () => useServers((state) => state.servers.find((server) => server.id === state.activeId) ?? null);
export const activeServer = () => useServers.getState().servers.find((server) => server.id === useServers.getState().activeId) ?? null;

/** What every request to a server carries: who this device is, and what it is. */
export const authHeaders = (server: Pick<Server, "token">) => ({
  Authorization: `Bearer ${server.token}`,
  "x-crate-client": `Crate for ${Platform.isTV ? "tvOS" : "iOS"}${Device.modelName ? `, ${Device.modelName}` : ""}`,
});

/** An address as typed, made whole: "192.168.1.20:3000" becomes "http://192.168.1.20:3000". */
export function normaliseUrl(typed: string) {
  const trimmed = typed.trim().replace(/\/+$/, "");
  return /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}

type Hello = { app: string; name: string; version: string; protocol: number; key: string };

/**
 * Asks an address whether it is one of our servers, and says the address it
 * answers at: one typed without https may have been sent on there, and a token
 * isn't sent on with it. Throws with words a person can read when it isn't, or
 * can't be reached.
 */
export async function hello(url: string): Promise<Hello & { url: string }> {
  const response = await fetch(`${url}/api/app/hello`).catch(() => null);
  if (!response) throw new Error(`Couldn't reach that address. Check it, and that this ${device} is on the same network.`);
  const found = response.ok ? ((await response.json().catch(() => null)) as Hello | null) : null;
  if (found?.app !== "crate") throw new Error("That address answered, but it isn't a Crate server.");
  if (found.protocol !== 1) throw new Error("That server needs a newer version of this app.");
  const [at, rest] = response.url.split("/api/app/hello");
  return { ...found, url: at && rest !== undefined ? at : url };
}

/**
 * Pairs this phone with an account on a server. The password is used this
 * once and not kept. What is kept is a token of the phone's own, which shows
 * under Music apps on the server and can be revoked there, and the key that
 * opens audio the server seals for this phone.
 */
export async function pair(url: string, username: string, password: string): Promise<Server> {
  const server = await hello(url);
  const response = await fetch(`${url}/api/app/pair`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password, device: Device.deviceName ?? Device.modelName ?? (Platform.isTV ? device : "iPhone") }),
  }).catch(() => null);
  if (!response) throw new Error("Couldn't reach the server.");
  const body = (await response.json().catch(() => null)) as { token?: string; user?: Server["user"]; message?: string } | null;
  if (!response.ok || !body?.token || !body.user) throw new Error(body?.message ?? "Couldn't sign in.");
  return { id: `${url}#${body.user.id}`, url, name: server.name, user: body.user, token: body.token, ...agreeKey(server.key) };
}

/** Signs this phone out of a server: it is forgotten here at once, and its token stops working there. False if the server couldn't be told, so the token still works until it is removed there. */
export async function unpair(server: Server) {
  useServers.getState().remove(server.id);
  const response = await fetch(`${server.url}/api/app/unpair`, { method: "POST", headers: authHeaders(server) }).catch(() => null);
  // Refused is as good: the token had been removed there already.
  return response !== null && (response.ok || response.status === 401);
}

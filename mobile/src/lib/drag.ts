import type { RefObject } from "react";
import type { QueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { Alert, type FlatList, type View } from "react-native";
import { makeMutable } from "react-native-reanimated";
import { create } from "zustand";

import { clientFor, type Track } from "./api";
import { cargoName, tracksOf, type Cargo } from "./cargo";
import { count } from "./format";
import { say } from "./notice";
import { usePlayer } from "./player";
import { activeServer } from "./servers";

// Picking things up and putting them down, on an iPad: into the queue at any
// place, or onto a playlist in the rail. `Draggable` starts a drag, the queue
// and the rail say where they are, and `Ghost` is what is under the finger.

/** Where what is carried would land: before the `at`th track still to come, or in a playlist. */
export type Over = { kind: "queue"; at: number } | { kind: "playlist"; id: number; name: string };
/** `key` is the thing picked up, which is dimmed where it was. `offset` is how far down the queue is scrolled, kept while something is carried. */
export const useDrag = create<{ cargo: Cargo | null; key: string | null; over: Over | null; offset: number }>()(() => ({ cargo: null, key: null, over: null, offset: 0 }));
/** Where the finger is in the window. */
export const finger = { x: makeMutable(0), y: makeMutable(0) };

/** The height of a row of the queue. Fixed, so a place in it is worked out and not measured. */
export const rowHeight = 50;
/** How near the queue's ends the finger has to be to scroll it, and how far it goes each time. */
const edge = 56;
const scrollStep = 7;
/** Less than this and nothing was dragged: it was a long press. */
const still = 10;

type Rect = { x: number; y: number; width: number; height: number };
const rectOf = (view: RefObject<View | null>, to: (rect: Rect) => void) => view.current?.measureInWindow((x, y, width, height) => to({ x, y, width, height }));
const holds = (rect: Rect | null, x: number, y: number) => !!rect && x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;

/** The queue on screen, and how far down it is scrolled. */
type QueueZone = { view: RefObject<View | null>; list: RefObject<FlatList<Track> | null>; offset: number };
let queueZone: (QueueZone & { rect: Rect | null }) | null = null;
/** The rail's playlists that tracks can be put in, and the part of the rail they scroll in. */
const playlistZones = new Map<number, { name: string; view: RefObject<View | null>; rect: Rect | null }>();
let railZone: { view: RefObject<View | null>; rect: Rect | null } | null = null;

export function queueIsAt(zone: Pick<QueueZone, "view" | "list">) {
  const mine = { ...zone, offset: 0, rect: null };
  queueZone = mine;
  return () => void (queueZone === mine && (queueZone = null));
}
export function queueScrolledTo(offset: number) {
  if (queueZone) queueZone.offset = offset;
  if (useDrag.getState().cargo) useDrag.setState({ offset });
}
export function railIsAt(view: RefObject<View | null>) {
  const mine = { view, rect: null };
  railZone = mine;
  return () => void (railZone === mine && (railZone = null));
}
export function playlistIsAt(id: number, name: string, view: RefObject<View | null>) {
  playlistZones.set(id, { name, view, rect: null });
  return () => void playlistZones.delete(id);
}

/** Asks everything that can be dropped on where it is. */
function measure() {
  if (queueZone) rectOf(queueZone.view, (rect) => queueZone && (queueZone.rect = rect));
  if (railZone) rectOf(railZone.view, (rect) => railZone && (railZone.rect = rect));
  for (const zone of playlistZones.values()) rectOf(zone.view, (rect) => (zone.rect = rect));
}

const toCome = () => Math.max(0, usePlayer.getState().queue.length - usePlayer.getState().index - 1);

function under(cargo: Cargo, x: number, y: number): Over | null {
  const rect = queueZone?.rect;
  // Anywhere down the queue's column is somewhere in it: past its last track is its end.
  if (queueZone && rect && x >= rect.x && x <= rect.x + rect.width && y >= rect.y - rowHeight) {
    const at = Math.round((y - rect.y + queueZone.offset) / rowHeight);
    return { kind: "queue", at: Math.min(toCome(), Math.max(0, at)) };
  }
  if (cargo.kind === "row" || !holds(railZone?.rect ?? null, x, y)) return null;
  for (const [id, zone] of playlistZones) {
    if (holds(zone.rect, x, y) && !(cargo.kind === "playlist" && cargo.playlist.id === id)) return { kind: "playlist", id, name: zone.name };
  }
  return null;
}

let from = { x: 0, y: 0 };
let at = from;
let scrolling: ReturnType<typeof setInterval> | undefined;

/** Scrolls the queue while the finger stays near one of its ends. */
function scroll() {
  const rect = queueZone?.rect;
  if (!queueZone || !rect || useDrag.getState().over?.kind !== "queue") return;
  const by = at.y < rect.y + edge ? -scrollStep : at.y > rect.y + rect.height - edge ? scrollStep : 0;
  const furthest = Math.max(0, toCome() * rowHeight - rect.height);
  const to = Math.min(furthest, Math.max(0, queueZone.offset + by));
  if (to === queueZone.offset) return;
  queueScrolledTo(to);
  queueZone.list.current?.scrollToOffset({ offset: to, animated: false });
  moveTo(at.x, at.y);
}

export function pickUp(cargo: Cargo, key: string, x: number, y: number) {
  from = at = { x, y };
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  useDrag.setState({ cargo, key, over: null, offset: queueZone?.offset ?? 0 });
  measure();
  // The queue may only now be coming on screen, for this.
  setTimeout(measure, 80);
  clearInterval(scrolling);
  scrolling = setInterval(scroll, 16);
}

export function moveTo(x: number, y: number) {
  at = { x, y };
  const { cargo, over } = useDrag.getState();
  if (!cargo) return;
  const next = under(cargo, x, y);
  if (JSON.stringify(next) === JSON.stringify(over)) return;
  if (next) void Haptics.selectionAsync();
  useDrag.setState({ over: next });
}

/** The finger lifted. Says whether anything had been dragged at all. */
export function putDown(queryClient: QueryClient) {
  const { cargo, over } = useDrag.getState();
  clearInterval(scrolling);
  useDrag.setState({ cargo: null, key: null, over: null });
  if (Math.hypot(at.x - from.x, at.y - from.y) < still) return false;
  if (cargo && over) void land(cargo, over, queryClient).catch((failure: unknown) => Alert.alert(`Couldn't add ${cargoName(cargo)}`, failure instanceof Error ? failure.message : "Try again."));
  return true;
}

export function letFall() {
  clearInterval(scrolling);
  useDrag.setState({ cargo: null, key: null, over: null });
}

async function land(cargo: Cargo, over: Over, queryClient: QueryClient) {
  const server = activeServer();
  if (!server) return;
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  const { queue, index, insert, move } = usePlayer.getState();
  if (over.kind === "queue") {
    const to = index + 1 + over.at;
    if (cargo.kind === "row") {
      const taken = queue[cargo.position] === cargo.track ? cargo.position : queue.indexOf(cargo.track);
      return move(taken, to > taken ? to - 1 : to);
    }
    const tracks = await tracksOf(server, cargo);
    // An album's own come from the server, and the queue may have moved on by then. It goes before the same track still, or next if that has gone.
    const now = usePlayer.getState();
    if (now.queue === queue || to >= queue.length) return insert(server, tracks, now.queue === queue ? to : now.queue.length);
    return insert(server, tracks, now.queue.indexOf(queue[to]!));
  }
  const tracks = await tracksOf(server, cargo);
  if (!tracks.length) return;
  await clientFor(server).playlists.addTracks.mutate({ id: over.id, trackIds: tracks.map((track) => track.id) });
  say(`Added to ${over.name}`, tracks.length === 1 ? tracks[0]!.title : count(tracks.length, "track"));
  // Every list of playlists and every open one: their counts and covers follow what is in them.
  await queryClient.invalidateQueries({ predicate: ({ queryKey }) => Array.isArray(queryKey[0]) && queryKey[0][0] === "playlists" });
}

import { TRPCError } from "@trpc/server";
import { inArray } from "drizzle-orm";
import { z } from "zod";

import type { Scope } from "~/server/access";
import { track } from "~/server/db/app-schema";
import { browserName, deckSaved, decksOf, listenOnRack, nowOf, reachDeck, reportDeck, sendToDeck, shownTo, type Deck, type DeckCommand, type DeckNow } from "~/server/decks";
import { loadQueue, readPlayQueue, savePlayQueue } from "~/server/library/play-queue";
import { listTracks } from "~/server/library/queries";
import { nowPlaying, queueOf } from "~/server/now-playing";
import { protectedProcedure, router } from "../trpc";
import { toWebTrack } from "./library";

const deckId = z.string().min(1).max(64);
const place = z.number().int().min(0);
const trackIds = z.array(z.number().int()).max(10_000);
const volume = z.number().min(0).max(1);
const repeat = z.enum(["off", "all", "one"]);

const command = z.discriminatedUnion("type", [
  z.object({ type: z.literal("play") }),
  z.object({ type: z.literal("pause") }),
  z.object({ type: z.literal("next") }),
  z.object({ type: z.literal("previous") }),
  z.object({ type: z.literal("seek"), positionMs: place }),
  z.object({ type: z.literal("volume"), volume }),
  z.object({ type: z.literal("repeat"), repeat }),
  z.object({ type: z.literal("jump"), index: place, positionMs: place, playing: z.boolean() }),
  z.object({ type: z.literal("queue"), trackIds, index: place }),
  z.object({ type: z.literal("clear") }),
  z.object({ type: z.literal("load"), trackIds, index: place, positionMs: place, playing: z.boolean() }),
]) satisfies z.ZodType<DeckCommand>;

/** How often a deck that just plays on has its queue saved, in milliseconds. */
const saveEvery = 15_000;

/** A Subsonic app has no id of its own, so its deck is named after it. */
const appDeck = (client: string | null) => `app:${client ?? ""}`;
const appsOf = (scope: Scope) => nowPlaying().filter((entry) => entry.userId === scope.user.id);

/**
 * Everything of a person's that is on besides the player asking: Crate's own
 * players, which can be controlled, and Subsonic apps, which can only be
 * seen and picked up from.
 */
async function rackFor(scope: Scope, viewerId: string) {
  const decks = decksOf(scope.user.id);
  const viewer = decks.find((deck) => deck.id === viewerId);
  const shown = shownTo(decks, { id: viewerId, browser: viewer?.browser ?? null, linkedTo: viewer?.linkedTo ?? null }).map((deck) => ({ deck, now: nowOf(deck) }));
  const apps = appsOf(scope);
  const wanted = [...shown.flatMap(({ now }) => now.trackIds[now.index] ?? []), ...apps.map((entry) => entry.trackId)];
  const rows = new Map((wanted.length ? await listTracks(scope, { where: inArray(track.id, wanted) }) : []).map((row) => [row.id, toWebTrack(scope, row)]));
  return [
    ...shown.map(({ deck, now }) => {
      const on = rows.get(now.trackIds[now.index] ?? -1) ?? null;
      return {
        id: deck.id,
        name: deck.name,
        kind: deck.kind,
        track: on,
        playing: now.playing,
        positionMs: now.positionMs,
        durationMs: now.durationMs || (on?.duration ?? 0) * 1000,
        // What it can be told, unless it is asleep or only controls another itself.
        controls:
          deck.asleep || deck.linkedTo ? null : { volume: now.volume, canSkip: now.canSkip, blocked: now.blocked, repeat: now.repeat, loading: now.loading, index: now.index, queue: deck.queue },
        // Which other it controls. No name when that is the player asking.
        linkedTo: deck.linkedTo && { name: deck.linkedTo === viewerId ? null : (decks.find(({ id }) => id === deck.linkedTo)?.name ?? "another device") },
      };
    }),
    ...apps.flatMap(({ client, trackId, at, timeline }) => {
      const on = rows.get(trackId);
      if (!on) return [];
      const durationMs = on.duration * 1000;
      // Apps don't all say when they stop, so one whose track has run out isn't taken to be playing.
      const playing = timeline?.state !== "paused" && (timeline?.positionMs ?? Date.now() - at) < durationMs;
      return { id: appDeck(client), name: client ?? "Music app", kind: "app" as const, track: on, playing, positionMs: timeline?.positionMs ?? null, durationMs, controls: null, linkedTo: null };
    }),
  ];
}

/** What a player is asked to do, with the tracks it needs to do it. */
async function orderFor(scope: Scope, asked: DeckCommand) {
  if (asked.type !== "load" && asked.type !== "queue") return asked;
  const { trackIds, index, ...rest } = asked;
  const queue = await loadQueue(scope, { trackIds, currentId: null, currentIndex: index, positionMs: asked.type === "load" ? asked.positionMs : 0 });
  return { ...rest, tracks: queue.tracks.map((row) => toWebTrack(scope, row)), index: queue.currentIndex ?? 0 };
}

/**
 * Saves a browser's queue as the person's one saved queue when what it plays
 * changed, and as it plays on, so that their other devices and their Subsonic
 * apps can carry on from it. The iOS app saves its own.
 */
async function saveQueueOf(scope: Scope, deck: Deck, before: DeckNow | undefined) {
  const { now, used } = deck;
  if (deck.kind !== "browser" || !used || !now.trackIds.length) return;
  const isNew = before?.trackIds !== now.trackIds || before.index !== now.index || before.playing !== now.playing;
  if (!isNew && !(now.playing && Date.now() - (deck.savedAt?.getTime() ?? 0) > saveEvery)) return;
  deckSaved(deck, await savePlayQueue(scope, { trackIds: now.trackIds, currentId: null, currentIndex: now.index, positionMs: Math.round(now.positionMs) }, deck.name));
}

/**
 * The rack of decks: what each of a person's devices is playing, controlling
 * one from another, and moving the music between them. `~/lib/deck-link`
 * is a player's side of `report` and `listen`.
 */
export const decksRouter = router({
  /** A player's account of itself, each time it does something and now and then as it plays. `known` is false when `trackIds` was left out and the server doesn't have them. */
  report: protectedProcedure
    .input(
      z.object({
        id: deckId,
        done: place,
        /** Left out when the queue is the one last reported. */
        trackIds: trackIds.optional(),
        index: place,
        positionMs: z.number().min(0),
        durationMs: z.number().min(0),
        playing: z.boolean(),
        volume,
        canSkip: z.boolean(),
        blocked: z.boolean(),
        used: z.boolean(),
        /** Which browser a tab is in. The iOS app has none. */
        browser: z.string().max(64).nullable(),
        // An iOS app from before these doesn't send them.
        loading: z.boolean().default(false),
        repeat: repeat.default("off"),
        linkedTo: deckId.nullable().default(null),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, done, used, browser, linkedTo, ...now } = input;
      const { user } = ctx.scope;
      const before = decksOf(user.id).find((deck) => deck.id === id)?.now;
      const identity = ctx.caller.viaApp
        ? ({ name: ctx.caller.client, kind: "phone", browser: null } as const)
        : ({ name: browserName(ctx.headers.get("user-agent")), kind: "browser", browser } as const);
      const deck = reportDeck({ id, userId: user.id, username: user.username, used, linkedTo, ...identity }, now, done);
      if (!deck) return { known: false };
      await saveQueueOf(ctx.scope, deck, before);
      return { known: true };
    }),

  /** Waits for news: a change to the rack since version `seen`, or something asked of this player after number `done`. Answers after a while without any too. */
  listen: protectedProcedure.input(z.object({ id: deckId, seen: place, done: place })).mutation(async ({ ctx, input, signal }) => {
    const { orders, ...news } = await listenOnRack(ctx.scope.user.id, input.id, input, signal);
    const [rack, ready] = await Promise.all([
      rackFor(ctx.scope, input.id),
      Promise.all(orders.map(async ({ seq, command }) => ({ seq, order: await orderFor(ctx.scope, command) }))),
    ]);
    return { ...news, rack, orders: ready };
  }),

  /** Asks something of another of the person's players. Answers with the version of the rack that shows it done, and which queue that player then has. */
  send: protectedProcedure.input(z.object({ id: deckId, command })).mutation(async ({ ctx, input }) => {
    const asked = await reachDeck(ctx.scope.user.id, input.id, input.command);
    if (!asked) throw new TRPCError({ code: "NOT_FOUND", message: "That device isn't there any more." });
    return asked;
  }),

  /** The whole queue another of the person's players has on, for one linked to it. `queue` says which it is, as on the rack. */
  queue: protectedProcedure.input(z.object({ id: deckId })).query(async ({ ctx, input }) => {
    const deck = decksOf(ctx.scope.user.id).find(({ id }) => id === input.id);
    if (!deck) throw new TRPCError({ code: "NOT_FOUND", message: "That device isn't there any more." });
    const { queue, now } = deck;
    const { tracks } = await loadQueue(ctx.scope, { trackIds: now.trackIds, currentId: null, currentIndex: now.index, positionMs: 0 });
    return { queue, tracks: tracks.map((row) => toWebTrack(ctx.scope, row)) };
  }),

  /**
   * What another device has on, to carry on with here from the same second.
   * One of Crate's own players is paused as it is taken; a Subsonic app can't
   * be, and gives its queue only if it saves one, otherwise just its track.
   */
  pickUp: protectedProcedure.input(z.object({ id: z.string().min(1).max(300) })).mutation(async ({ ctx, input }) => {
    const { scope } = ctx;
    const queue = await queueOn(scope, input.id);
    if (!queue?.tracks.length) throw new TRPCError({ code: "NOT_FOUND", message: "There is nothing on that device to pick up." });
    sendToDeck(scope.user.id, input.id, { type: "pause" });
    return { tracks: queue.tracks.map((row) => toWebTrack(scope, row)), index: queue.currentIndex ?? 0, positionMs: queue.positionMs };
  }),
});

/** The queue a deck has on and where in it, whichever kind of deck it is. */
async function queueOn(scope: Scope, id: string) {
  const deck = decksOf(scope.user.id).find((candidate) => candidate.id === id);
  if (deck) {
    const { trackIds, index, positionMs } = nowOf(deck);
    return loadQueue(scope, { trackIds, currentId: null, currentIndex: index, positionMs });
  }
  const app = appsOf(scope).find((entry) => appDeck(entry.client) === id);
  if (!app) return null;
  const kept = queueOf(app);
  const saved = kept ? await loadQueue(scope, kept) : await readPlayQueue(scope).then((queue) => (queue?.changedBy === app.client ? queue : null));
  if (saved) {
    const isOn = saved.tracks[saved.currentIndex ?? -1]?.id === app.trackId;
    // An app may go on to the next track before it saves its queue again.
    const index = isOn ? (saved.currentIndex ?? 0) : saved.tracks.findIndex((row) => row.id === app.trackId);
    if (index >= 0) return { tracks: saved.tracks, currentIndex: index, positionMs: app.timeline?.positionMs ?? (isOn ? saved.positionMs : 0) };
  }
  return loadQueue(scope, { trackIds: [app.trackId], currentId: null, currentIndex: 0, positionMs: app.timeline?.positionMs ?? 0 });
}

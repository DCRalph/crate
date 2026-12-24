import { accountRouter } from "./routers/account";
import { adminRouter } from "./routers/admin";
import { decksRouter } from "./routers/decks";
import { infoRouter } from "./routers/info";
import { libraryRouter } from "./routers/library";
import { playlistsRouter } from "./routers/playlists";
import { queueRouter } from "./routers/queue";
import { versionsRouter } from "./routers/versions";
import { router } from "./trpc";

/** The web app's API. Third-party clients use the Subsonic API in src/server/subsonic instead. */
export const appRouter = router({
  library: libraryRouter,
  playlists: playlistsRouter,
  queue: queueRouter,
  decks: decksRouter,
  info: infoRouter,
  versions: versionsRouter,
  account: accountRouter,
  admin: adminRouter,
});

export type AppRouter = typeof appRouter;

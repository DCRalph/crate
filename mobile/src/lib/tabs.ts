import { useState } from "react";
import { usePathname, type useRouter } from "expo-router";

/** The pages the tabs hold. The rest are pushed over them. */
export const tabs = ["/", "/albums", "/playlists", "/downloads"] as const;
export type Tab = (typeof tabs)[number];

/** What opens over the window, and leaves the page under it the one you are on. */
const sheets = new Set(["/now-playing", "/decks", "/playlist/new", "/playlist/add", "/servers/add"]);

/** The page that is open, whatever sheet is over it. */
export function usePage() {
  const path = usePathname();
  const [page, setPage] = useState(path);
  if (path !== page && !sheets.has(path)) setPage(path);
  return page;
}

/** Opens a tab from anywhere, putting away whatever is over them. `dismissTo` alone does nothing from one tab to another. */
export function openTab(router: ReturnType<typeof useRouter>, tab: Tab) {
  if (router.canDismiss()) router.dismissAll();
  router.navigate(tab);
}

import type { useRouter } from "expo-router";

/** The pages the tabs hold. The rest are pushed over them. */
export const tabs = ["/", "/albums", "/playlists", "/downloads"] as const;
export type Tab = (typeof tabs)[number];

/** Opens a tab from anywhere, putting away whatever is over them. `dismissTo` alone does nothing from one tab to another. */
export function openTab(router: ReturnType<typeof useRouter>, tab: Tab) {
  if (router.canDismiss()) router.dismissAll();
  router.navigate(tab);
}

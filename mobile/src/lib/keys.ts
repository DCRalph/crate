import { useEffect, useEffectEvent } from "react";
import { usePathname, useRouter } from "expo-router";
import { NativeModule, requireOptionalNativeModule } from "expo";

import { usePlayer } from "./player";
import { useSelection } from "./selection";
import { useSettings } from "./settings";
import { openTab } from "./tabs";

declare class Keys extends NativeModule<{ onKey: (event: { key: string }) => void }> {}
const native = requireOptionalNativeModule<Keys>("Keys");

const pages = { home: "/", albums: "/albums", playlists: "/playlists", downloads: "/downloads" } as const;

/**
 * A connected keyboard. The native side (`modules/keys`) has the shortcuts,
 * which iPadOS lists while ⌘ is held, and says here which was pressed. Keys
 * pressed alone are Space for Play, and a selection being typed (`B3`, then
 * Enter). Used once, by the root layout.
 */
export function useKeys() {
  const router = useRouter();
  const path = usePathname();
  const pressed = useEffectEvent((key: string) => {
    const player = usePlayer.getState();
    const settings = useSettings.getState();
    const selection = useSelection.getState();
    /** A page or sheet, unless it is already in front. */
    const open = (to: "/now-playing" | "/search" | "/settings") => path !== to && router.push(to);

    switch (key) {
      case "toggle":
        return player.toggle();
      case "next":
        return player.next();
      case "previous":
        return player.previous();
      case "playing":
        return path === "/now-playing" ? router.back() : open("/now-playing");
      case "mix":
        settings.change({ nowPlaying: "mix" });
        return open("/now-playing");
      case "queue":
        return settings.change({ side: settings.side === "none" ? "queue" : "none" });
      case "home":
      case "albums":
      case "playlists":
      case "downloads":
        return openTab(router, pages[key]);
      case "search":
      case "settings":
        return open(`/${key}`);
      case "back":
        return router.canGoBack() ? router.back() : undefined;
      case "enter":
        return selection.commit();
      case "delete":
        return selection.back();
      case "escape":
        if (selection.typed) return selection.clear();
        return path === "/now-playing" || path === "/decks" ? router.back() : undefined;
      default:
        selection.type(key);
    }
  });
  useEffect(() => {
    const listener = native?.addListener("onKey", ({ key }) => pressed(key));
    return () => listener?.remove();
  }, []);
}

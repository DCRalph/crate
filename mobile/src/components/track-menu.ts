import * as Haptics from "expo-haptics";
import type { useRouter } from "expo-router";
import { ActionSheetIOS } from "react-native";

import type { Track } from "@/lib/api";
import { usePlayer } from "@/lib/player";
import type { Server } from "@/lib/servers";

/**
 * What can be done with a track, as the system's sheet: play it next, add it
 * to the end of the queue, put it in a playlist, or go to its album (left
 * out on that album's own page, `onAlbum`). A row of the queue itself passes
 * `queuePosition`, and can be taken out of it. In Now playing (`inPlayer`),
 * which covers the pages, that closes before the album opens. On an iPad the sheet is a
 * bubble that points at the view `anchor`.
 */
export function showTrackMenu({ server, track, router, queuePosition, onAlbum = false, inPlayer = false, anchor }: { server: Server; track: Track; router: ReturnType<typeof useRouter>; queuePosition?: number; onAlbum?: boolean; inPlayer?: boolean; anchor?: number | null }) {
  const { playNext, enqueue, removeAt } = usePlayer.getState();
  const actions = [
    { label: "Play next", run: () => playNext(server, [track]) },
    { label: "Add to queue", run: () => enqueue(server, [track]) },
    { label: "Add to a playlist", run: () => router.push({ pathname: "/playlist/add", params: { trackId: String(track.id) } }) },
    ...(onAlbum ? [] : [{ label: "Go to album", run: () => (inPlayer && router.back(), router.navigate(`/album/${track.albumId}`)) }]),
    ...(queuePosition === undefined ? [] : [{ label: "Remove from queue", run: () => removeAt(queuePosition), destructive: true }]),
  ];
  void Haptics.selectionAsync();
  ActionSheetIOS.showActionSheetWithOptions(
    {
      title: track.title,
      message: track.artistName,
      options: [...actions.map((action) => action.label), "Cancel"],
      cancelButtonIndex: actions.length,
      anchor: anchor ?? undefined,
      destructiveButtonIndex: actions.findIndex((action) => "destructive" in action),
    },
    (chosen) => actions[chosen]?.run(),
  );
}

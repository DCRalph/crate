import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { ArrowDownToLine, Check, Pencil } from "lucide-react-native";
import { ActivityIndicator, Alert, Animated } from "react-native";

import { useBottomSpace } from "@/components/bottom";
import { GlassButton } from "@/components/glass";
import { Backdrop, Hero } from "@/components/hero";
import { Screen } from "@/components/screen";
import { useHeaderSpace, useScrollHeader } from "@/components/screen-header";
import { TrackList } from "@/components/track-list";
import { Key, Note } from "@/components/ui";
import { useTRPC } from "@/lib/api";
import { progressOf, useDownloads } from "@/lib/downloads";
import { count, formatBytes, formatLength } from "@/lib/format";
import { device } from "@/lib/layout";
import { useActiveServer } from "@/lib/servers";
import { deck, space } from "@/lib/theme";

/**
 * One playlist: its cover, its tracks, and the key that downloads it to the
 * phone. A downloaded playlist is shown from the phone's own copy when the server
 * can't be reached, so it opens and plays with no connection at all.
 */
export default function PlaylistPage() {
  const id = Number(useLocalSearchParams<{ id: string }>().id);
  const trpc = useTRPC();
  const router = useRouter();
  const server = useActiveServer();
  const queryClient = useQueryClient();
  const playlist = useQuery(trpc.playlists.byId.queryOptions({ id }));
  // A smart one is filled again on the server each time it is read, so coming back to it (from Now playing,
  // which leaves this screen mounted, or from anywhere else) asks again. Opening it fetches on its own.
  useFocusEffect(
    useCallback(() => {
      const queryKey = trpc.playlists.byId.queryKey({ id });
      // Without cancelling a fetch already under way, so opening it with an old copy asks once, not twice.
      if (queryClient.getQueryData(queryKey)?.rules) void queryClient.invalidateQueries({ queryKey }, { cancelRefetch: false });
    }, [queryClient, trpc, id]),
  );
  const shelf = useDownloads((state) => (server ? state.shelves[server.id] : undefined));
  const downloaded = shelf?.playlists[id];
  const held = useDownloads((state) => state.held);
  const progress = progressOf(shelf, id);
  const from = `playlist:${id}`;
  const { scrollY, scrollProps } = useScrollHeader();
  const top = useHeaderSpace();
  const bottom = useBottomSpace();

  // What the server says, or failing that the copy on the phone.
  const data = playlist.data
    ? { name: playlist.data.name, coverKey: playlist.data.coverKey, tracks: playlist.data.tracks, duration: playlist.data.duration }
    : downloaded && shelf
      ? (() => {
          const tracks = downloaded.trackIds.flatMap((trackId) => shelf.tracks[trackId]?.track ?? []);
          return { name: downloaded.name, coverKey: downloaded.coverKey, tracks, duration: tracks.reduce((sum, track) => sum + track.duration, 0) };
        })()
      : null;

  const downloadKey = !server || !data ? null : !progress ? (
    <Key icon={ArrowDownToLine} label="Download" onPress={() => useDownloads.getState().download(server, { id, ...data })} />
  ) : (
    <Key
      icon={progress.done === progress.total ? Check : ArrowDownToLine}
      label={progress.done === progress.total ? "Downloaded" : `${progress.done} of ${progress.total}`}
      onPress={() =>
        Alert.alert(`Remove ${data.name} from this ${device}?`, "The playlist stays on the server. Only the download goes.", [
          { text: "Cancel", style: "cancel" },
          { text: "Remove", style: "destructive", onPress: () => useDownloads.getState().remove(server, id) },
        ])
      }
    />
  );

  return (
    <Screen scrollY={scrollY} title={data?.name} titleAt={130} back action={playlist.data?.canEdit ? <GlassButton label="Edit playlist" icon={Pencil} onPress={() => router.push(`/playlist/${id}/edit`)} /> : null}>
      <Animated.ScrollView {...scrollProps} contentContainerStyle={{ paddingTop: top, paddingHorizontal: space.lg, paddingBottom: bottom, gap: space.lg }}>
        <Backdrop type="playlist" id={id} version={data?.coverKey} />
        {data ? (
          <>
            <Hero
              cover={{ type: "playlist", id, version: data.coverKey }}
              kind="Playlist"
              title={data.name}
              facts={[count(data.tracks.length, "track"), formatLength(data.duration), progress?.bytes ? `${formatBytes(progress.bytes)} downloaded` : ""].filter(Boolean)}
              from={from}
              tracks={data.tracks}
            >
              {downloadKey}
            </Hero>
            {held && progress && progress.done < progress.total ? <Note>Waiting for Wi-Fi. Settings can allow mobile data.</Note> : null}
            {progress?.failed ? <Note>{count(progress.failed, "track")} couldn&apos;t be fetched. They are tried again when the app next opens.</Note> : null}
            {data.tracks.length ? <TrackList tracks={data.tracks} showCover from={from} /> : <Note>No tracks.</Note>}
          </>
        ) : playlist.isError ? (
          <Note>{playlist.error.message}</Note>
        ) : (
          <ActivityIndicator color={deck.chrome2} style={{ marginTop: 96 }} />
        )}
      </Animated.ScrollView>
    </Screen>
  );
}

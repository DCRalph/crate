import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";

import { Screen } from "@/components/screen";
import { useScroll } from "@/components/screen-header";
import { Record } from "@/components/tv/record";
import { Waiting } from "@/components/tv/waiting";
import { useTRPC } from "@/lib/api";
import { count, formatLength } from "@/lib/format";

/** One playlist: its cover and its keys, and its tracks beside them. */
export default function PlaylistPage() {
  const id = Number(useLocalSearchParams<{ id: string }>().id);
  const trpc = useTRPC();
  const { data, error } = useQuery(trpc.playlists.byId.queryOptions({ id }));
  const { scroll } = useScroll();
  return (
    <Screen scroll={scroll}>
      {data ? (
        <Record key={id} cover={{ type: "playlist", id, version: data.coverKey }} kind="Playlist" title={data.name} facts={[count(data.tracks.length, "track"), formatLength(data.duration)]} from={`playlist:${id}`} tracks={data.tracks} showCover />
      ) : (
        <Waiting error={error?.message} />
      )}
    </Screen>
  );
}

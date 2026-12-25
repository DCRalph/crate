import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";

import { Screen } from "@/components/screen";
import { useScroll } from "@/components/screen-header";
import { Record } from "@/components/tv/record";
import { Waiting } from "@/components/tv/waiting";
import { useTRPC } from "@/lib/api";
import { count, formatLength } from "@/lib/format";

/** One album: its cover and its keys, and its tracks beside them. */
export default function AlbumPage() {
  const id = Number(useLocalSearchParams<{ id: string }>().id);
  const trpc = useTRPC();
  const { data, error } = useQuery(trpc.library.album.queryOptions({ id }));
  const { scroll } = useScroll();
  return (
    <Screen scroll={scroll}>
      {data ? (
        <Record cover={{ type: "album", id }} kind={data.year ? `Album · ${data.year}` : "Album"} title={data.name} by={data.artistName} facts={[count(data.tracks.length, "track"), formatLength(data.duration)]} from={`album:${id}`} tracks={data.tracks} />
      ) : (
        <Waiting error={error?.message} />
      )}
    </Screen>
  );
}

import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { ActivityIndicator, Animated } from "react-native";

import { useBottomSpace } from "@/components/bottom";
import { Backdrop, Hero } from "@/components/hero";
import { Screen } from "@/components/screen";
import { useHeaderSpace, useScroll } from "@/components/screen-header";
import { TrackList } from "@/components/track-list";
import { Note } from "@/components/ui";
import { useTRPC, whyNot } from "@/lib/api";
import { count, formatLength } from "@/lib/format";
import { deck, space } from "@/lib/theme";

/** One album: its cover, what it is, and its tracks. */
export default function AlbumPage() {
  const id = Number(useLocalSearchParams<{ id: string }>().id);
  const trpc = useTRPC();
  const album = useQuery(trpc.library.album.queryOptions({ id }));
  const data = album.data;
  const from = `album:${id}`;
  const { scroll, scrollProps } = useScroll();
  const top = useHeaderSpace();
  const bottom = useBottomSpace();

  return (
    <Screen scroll={scroll} title={data?.name} titleAt={130} back>
      <Animated.ScrollView {...scrollProps} contentContainerStyle={{ paddingTop: top, paddingHorizontal: space.lg, paddingBottom: bottom, gap: space.lg }}>
        <Backdrop cover={{ type: "album", id }} />
        {data ? (
          <>
            <Hero
              cover={{ type: "album", id }}
              kind={data.year ? `Album · ${data.year}` : "Album"}
              title={data.name}
              by={data.artistName}
              facts={[count(data.tracks.length, "track"), formatLength(data.duration)]}
              from={from}
              tracks={data.tracks}
            />
            <TrackList tracks={data.tracks} from={from} />
          </>
        ) : album.isError ? (
          <Note>{whyNot(album.error)}</Note>
        ) : (
          <ActivityIndicator color={deck.chrome2} style={{ marginTop: 96 }} />
        )}
      </Animated.ScrollView>
    </Screen>
  );
}

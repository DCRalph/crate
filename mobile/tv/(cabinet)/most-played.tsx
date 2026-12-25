import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { View } from "react-native";

import { Screen } from "@/components/screen";
import { useHeaderSpace, useScroll } from "@/components/screen-header";
import { TrackTable } from "@/components/tv/track-table";
import { Note, Segments } from "@/components/ui";
import { useTRPC } from "@/lib/api";
import { space } from "@/lib/theme";
import type { PlayRange } from "~/lib/most-played";
import { ranges } from "../../app/most-played";

/** The tracks this person plays most, over the last month, three months or ever, each with how often. */
export default function MostPlayed() {
  const trpc = useTRPC();
  const [range, setRange] = useState<PlayRange>("30d");
  const list = useQuery(trpc.library.mostPlayed.queryOptions({ range }));
  const tracks = list.data ?? [];
  const { scroll } = useScroll();
  const top = useHeaderSpace();
  return (
    <Screen scroll={scroll} title="Most played">
      <View style={{ flex: 1, paddingTop: top, paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.lg }}>
        <Segments name="Over" options={ranges} value={range} onChange={setRange} />
        {tracks.length ? (
          <TrackTable tracks={tracks} plays={Object.fromEntries(tracks.map((track) => [track.id, track.plays]))} showCover from={`most-played:${range}`} />
        ) : list.isPending ? null : (
          <Note>{list.isError ? "Couldn't reach the server." : "Nothing played in this time yet."}</Note>
        )}
      </View>
    </Screen>
  );
}

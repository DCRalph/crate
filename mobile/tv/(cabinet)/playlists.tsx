import { useQuery } from "@tanstack/react-query";
import { Animated, View } from "react-native";

import { RowLight } from "@/components/light";
import { Screen } from "@/components/screen";
import { useHeaderSpace, useScroll } from "@/components/screen-header";
import { PlaylistTile } from "@/components/tile";
import { Note } from "@/components/ui";
import { useTRPC } from "@/lib/api";
import { space } from "@/lib/theme";

const columns = 5;

/** Every playlist the person can see as a wall of tiles, the pinned ones first. */
export default function Playlists() {
  const trpc = useTRPC();
  const tree = useQuery(trpc.playlists.tree.queryOptions());
  const playlists = [...(tree.data?.playlists ?? [])].sort((a, b) => Number(!!b.pinnedAt) - Number(!!a.pinnedAt));
  const covers = playlists.map(({ id, coverKey }) => ({ type: "playlist", id, version: coverKey }) as const);
  const { scroll, scrollProps } = useScroll();
  const top = useHeaderSpace();

  return (
    <Screen scroll={scroll} title="Playlists">
      <Animated.FlatList
        {...scrollProps}
        data={playlists}
        keyExtractor={({ id }) => String(id)}
        numColumns={columns}
        columnWrapperStyle={{ gap: space.md }}
        // Room under the last row for its light, which the end of the page would cut off.
        contentContainerStyle={{ paddingTop: top, paddingHorizontal: space.lg, paddingBottom: 90, gap: space.xl }}
        ListEmptyComponent={tree.isPending ? null : <Note>{tree.isError ? "Couldn't reach the server." : "No playlists yet."}</Note>}
        renderItem={({ item, index }) => (
          <View style={{ flex: 1, maxWidth: `${100 / columns}%` }}>
            {index === 0 ? <RowLight covers={covers.slice(0, columns)} /> : null}
            {index % columns === 0 ? <RowLight below covers={covers.slice(index + columns, index + columns * 2)} /> : null}
            <PlaylistTile playlist={item} />
          </View>
        )}
      />
    </Screen>
  );
}

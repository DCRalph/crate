import { useInfiniteQuery } from "@tanstack/react-query";
import { Animated, View } from "react-native";

import { useBottomSpace } from "@/components/bottom";
import { RowLight } from "@/components/light";
import { Screen } from "@/components/screen";
import { useHeaderSpace, useScroll } from "@/components/screen-header";
import { AlbumTile } from "@/components/tile";
import { Note } from "@/components/ui";
import { useTRPC } from "@/lib/api";
import { useLayout } from "@/lib/layout";
import { space } from "@/lib/theme";

/** About how wide a tile is where there is room to choose. A phone has two to a row. */
const tileWidth = 172;

/** Every album the person can reach, newest first, as many to a row as fit. More arrive as the end comes near. */
export default function Albums() {
  const trpc = useTRPC();
  const albums = useInfiniteQuery(trpc.library.albums.infiniteQueryOptions({ sort: "added" }, { getNextPageParam: (last) => last.nextCursor }));
  const items = albums.data?.pages.flatMap((page) => page.items) ?? [];
  const covers = items.map(({ id }) => ({ type: "album", id }) as const);
  const { scroll, scrollProps } = useScroll();
  const top = useHeaderSpace();
  const bottom = useBottomSpace(true);
  const { isWide, pane } = useLayout();
  const columns = isWide ? Math.max(2, Math.round((pane - space.lg * 2) / tileWidth)) : 2;

  return (
    <Screen scroll={scroll} title="Albums" search settings>
      <Animated.FlatList
        {...scrollProps}
        // A list can't change how many go in a row, so another one is made.
        key={columns}
        data={items}
        keyExtractor={(album) => String(album.id)}
        numColumns={columns}
        columnWrapperStyle={{ gap: space.md }}
        contentContainerStyle={{ paddingTop: top, paddingHorizontal: space.lg, paddingBottom: bottom, gap: space.xl }}
        ListEmptyComponent={albums.isPending ? null : <Note>{albums.isError ? "Couldn't reach the server." : "No albums yet."}</Note>}
        renderItem={({ item, index }) => (
          <View style={{ flex: 1, maxWidth: `${100 / columns}%` }}>
            {index === 0 ? <RowLight covers={covers.slice(0, columns)} /> : null}
            {index % columns === 0 ? <RowLight below covers={covers.slice(index + columns, index + columns * 2)} /> : null}
            <AlbumTile album={item} />
          </View>
        )}
        onEndReachedThreshold={0.6}
        onEndReached={() => albums.hasNextPage && !albums.isFetchingNextPage && void albums.fetchNextPage()}
      />
    </Screen>
  );
}

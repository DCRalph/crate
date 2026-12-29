import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Search as SearchIcon } from "lucide-react-native";
import { Animated, ScrollView, View } from "react-native";

import { useBottomSpace } from "@/components/bottom";
import { Input } from "@/components/input";
import { Screen } from "@/components/screen";
import { useHeaderSpace, useScroll } from "@/components/screen-header";
import { RowLight } from "@/components/light";
import { AlbumTile } from "@/components/tile";
import { TrackList } from "@/components/track-list";
import { Inset, Note, SectionHeading } from "@/components/ui";
import { useTRPC, whyNot } from "@/lib/api";
import { useLayout } from "@/lib/layout";
import { deck, font, radius, space } from "@/lib/theme";

/** How long typing has to stop for before the server is asked. */
const settle = 250;

/**
 * Search: a field in a window of glass, and what matches as it is typed, the
 * albums as tiles in a row and the tracks as a list that plays from the one
 * touched.
 */
export default function SearchPage() {
  const trpc = useTRPC();
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQuery(typed.trim()), settle);
    return () => clearTimeout(timer);
  }, [typed]);
  const found = useQuery(trpc.library.search.queryOptions({ query }, { enabled: query.length > 0, placeholderData: keepPreviousData }));
  const data = query ? found.data : undefined;
  const { scroll, scrollProps } = useScroll();
  const top = useHeaderSpace();
  const bottom = useBottomSpace();
  const { isWide } = useLayout();

  return (
    <Screen scroll={scroll} title="Search" back>
      <Animated.ScrollView {...scrollProps} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingTop: top, paddingBottom: bottom, gap: space.lg }}>
        <View style={{ paddingHorizontal: space.lg }}>
          <Inset style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, height: 46 }}>
            <SearchIcon size={18} color={deck.chrome2} />
            <Input
              autoFocus
              value={typed}
              onChangeText={setTyped}
              placeholder="Albums, artists, tracks"
              placeholderTextColor={deck.chrome2}
              selectionColor={deck.chrome}
              returnKeyType="search"
              autoCorrect={false}
              clearButtonMode="while-editing"
              keyboardAppearance="dark"
              accessibilityLabel="Search"
              box={{ flex: 1, height: 46, paddingHorizontal: 9, marginHorizontal: -9, borderRadius: radius.md }}
              text={{ fontFamily: font.body, fontSize: 16.5, color: deck.chrome }}
            />
          </Inset>
        </View>
        {found.isError && query ? (
          <View style={{ paddingHorizontal: space.lg }}>
            <Note>{whyNot(found.error)}</Note>
          </View>
        ) : null}
        {data && !found.isPlaceholderData && !data.albums.length && !data.tracks.length ? (
          <View style={{ paddingHorizontal: space.lg }}>
            <Note>{`Nothing matches “${query}”.`}</Note>
          </View>
        ) : null}
        {data?.albums.length ? (
          <View>
            <View style={{ paddingHorizontal: space.lg, zIndex: 1 }}>
              <SectionHeading title="Albums" />
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ overflow: "visible" }} contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: 30, gap: space.md }}>
              {data.albums.map((album, index) => (
                <View key={album.id} style={{ width: isWide ? 150 : 132 }}>
                  {index === 0 ? <RowLight covers={data.albums.map(({ id }) => ({ type: "album", id }))} /> : null}
                  <AlbumTile album={album} />
                </View>
              ))}
            </ScrollView>
          </View>
        ) : null}
        {data?.tracks.length ? (
          <View style={{ paddingHorizontal: space.lg }}>
            <SectionHeading title="Tracks" />
            <TrackList tracks={data.tracks} showCover />
          </View>
        ) : null}
      </Animated.ScrollView>
    </Screen>
  );
}

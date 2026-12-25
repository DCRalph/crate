import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Animated, RefreshControl, ScrollView, Text, View } from "react-native";

import { useBottomSpace } from "@/components/bottom";
import { RowLight } from "@/components/light";
import { Screen } from "@/components/screen";
import { useHeaderSpace, useScroll } from "@/components/screen-header";
import { AlbumTile, PlaylistTile } from "@/components/tile";
import { Card, Key, Note, SectionHeading } from "@/components/ui";
import { useTRPC, type Album, type Playlist } from "@/lib/api";
import { playAll } from "@/lib/cargo";
import { formatDuration } from "@/lib/format";
import type { CoverOf } from "@/lib/halo";
import { useLayout } from "@/lib/layout";
import { usePlayer } from "@/lib/player";
import { rowLetters, tileCode, useSelectable, type RowLetter } from "@/lib/selection";
import { useActiveServer } from "@/lib/servers";
import { deck, font, ink, ink2, label, space } from "@/lib/theme";

type Tile = { kind: "album"; album: Album } | { kind: "playlist"; playlist: Playlist };
const ofAlbums = (albums: Album[]) => albums.map((album): Tile => ({ kind: "album", album }));
const coverOf = (tile: Tile): CoverOf => (tile.kind === "album" ? { type: "album", id: tile.album.id } : { type: "playlist", id: tile.playlist.id, version: tile.playlist.coverKey });
const ofPlaylists = (playlists: Playlist[]) => playlists.map((playlist): Tile => ({ kind: "playlist", playlist }));

/**
 * One lettered row of tiles that scrolls sideways, and that a keyboard can
 * pick from ("B3" and Enter plays it). It doesn't cut off what runs over its
 * edges: the light the tiles throw.
 */
function Row({ title, letter, tiles, onMore }: { title: string; letter: RowLetter; tiles: Tile[]; onMore?: () => void }) {
  const server = useActiveServer();
  const { isWide } = useLayout();
  const width = isWide ? 150 : 140;
  useSelectable(
    tiles,
    (tile) => (tile.kind === "album" ? { title: tile.album.name, by: tile.album.artistName } : { title: tile.playlist.name, by: "Playlist" }),
    (index) => server && tiles[index] && void playAll(server, tiles[index]),
    letter,
  );
  return (
    <View>
      {/* Over the light of the row under it. */}
      <View style={{ paddingHorizontal: space.lg, zIndex: 1 }}>
        <SectionHeading title={title} letter={letter} onMore={onMore} />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ overflow: "visible" }} contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: 30, gap: space.md }}>
        {tiles.map((tile, index) => {
          const code = tileCode(letter, index);
          return (
            <View key={coverOf(tile).id} style={{ width }}>
              {index === 0 ? <RowLight covers={tiles.map(coverOf)} /> : null}
              {tile.kind === "album" ? <AlbumTile album={tile.album} code={code} /> : <PlaylistTile playlist={tile.playlist} code={code} />}
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

/** A queue another of the person's devices saved since this one last played: what was on, how far in, and the keys to carry on or not. */
function CarryOn() {
  const offer = usePlayer((state) => state.offer);
  const server = useActiveServer();
  const track = offer?.tracks[offer.index];
  // An offer is from one server; it isn't made on another's Home.
  if (!offer || !track || offer.serverId !== server?.id) return null;
  return (
    <View style={{ paddingHorizontal: space.lg }}>
      <Card style={{ padding: 14, gap: 10 }}>
        <Text style={[label, { color: ink2, fontSize: 11 }]}>{offer.device ? `Carry on from ${offer.device}` : "Carry on"}</Text>
        <View>
          <Text numberOfLines={1} style={{ fontFamily: font.medium, fontSize: 15.5, color: ink }}>
            {track.title}
          </Text>
          <Text numberOfLines={1} style={{ fontFamily: font.body, fontSize: 13, color: ink2 }}>
            {`${track.artistName} · ${formatDuration(offer.position)} in · ${offer.index + 1} of ${offer.tracks.length}`}
          </Text>
        </View>
        <View style={{ flexDirection: "row", gap: space.sm }}>
          <Key tone="brand" label="Carry on" onPress={usePlayer.getState().acceptOffer} />
          <Key label="Not now" onPress={usePlayer.getState().dismissOffer} />
        </View>
      </Card>
    </View>
  );
}

/**
 * Where the app opens: the playlists this person pinned, the albums they last
 * played, what is newest, and what they play most, each a row lettered in
 * turn (A, B, C) with its tiles coded "B3", as on the website.
 */
export default function Home() {
  const trpc = useTRPC();
  const router = useRouter();
  const server = useActiveServer();
  const home = useQuery(trpc.library.home.queryOptions());
  const playlists = useQuery(trpc.playlists.tree.queryOptions());
  const pinned = (playlists.data?.playlists ?? []).filter((playlist) => playlist.pinnedAt);
  const data = home.data;
  const rows = [
    pinned.length ? { key: "pinned", title: "Pinned", tiles: ofPlaylists(pinned) } : null,
    data?.recent.length ? { key: "recent", title: "Jump back in", tiles: ofAlbums(data.recent) } : null,
    data?.added.length ? { key: "added", title: "Recently added", onMore: () => router.navigate("/albums"), tiles: ofAlbums(data.added) } : null,
    data?.frequent.length ? { key: "frequent", title: "Most played", onMore: () => router.push("/most-played"), tiles: ofAlbums(data.frequent) } : null,
  ].filter((row) => row !== null);
  const { scroll, scrollProps } = useScroll();
  const top = useHeaderSpace();
  const bottom = useBottomSpace(true);
  // Only a pull shows the spinner; the quiet refetches behind the page don't.
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([home.refetch(), playlists.refetch(), usePlayer.getState().checkOffer()]);
    setRefreshing(false);
  };

  return (
    <Screen scroll={scroll} title="Home" search settings>
      <Animated.ScrollView
        {...scrollProps}
        contentContainerStyle={{ paddingTop: top, paddingBottom: bottom, gap: space.md }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={deck.chrome2} progressViewOffset={top} />}
      >
        <CarryOn />
        {home.isError ? (
          <View style={{ paddingHorizontal: space.lg }}>
            <Note>Couldn&apos;t reach the server. What you have downloaded is under Downloads.</Note>
          </View>
        ) : null}
        {rows.map((row, index) => {
          const letter = rowLetters[index];
          return letter ? <Row key={row.key} title={row.title} letter={letter} tiles={row.tiles} onMore={row.onMore} /> : null;
        })}
        {home.data && !home.data.added.length ? (
          <View style={{ paddingHorizontal: space.lg }}>
            <Note>{server?.user.isAdmin ? "The crate is empty. Add a library on the server and it fills itself." : "The crate is empty. Ask whoever runs this server for a library."}</Note>
          </View>
        ) : null}
      </Animated.ScrollView>
    </Screen>
  );
}

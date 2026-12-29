import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isTRPCClientError } from "@trpc/client";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { ArrowDown, ArrowUp, GripVertical, Minus } from "lucide-react-native";
import { Alert, Animated, Text, TextInput, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";

import { useBottomSpace } from "@/components/bottom";
import { Screen } from "@/components/screen";
import { useHeaderSpace, useScroll } from "@/components/screen-header";
import { Card, Key, Note, SectionHeading } from "@/components/ui";
import { useTRPC, whyNot, type RouterOutputs } from "@/lib/api";
import { rowNumber } from "@/lib/format";
import { useLayout } from "@/lib/layout";
import { openTab } from "@/lib/tabs";
import { bad, font, ink, ink2, label, space, usePalette } from "@/lib/theme";
import type { AppRouter } from "~/server/api/root";

type Playlist = RouterOutputs["playlists"]["byId"];

const rowHeight = 50;

/** Changes a playlist: its name, the order of its tracks, and which are in it. On an iPad a track is dragged to its place by its grip; the arrows are always there. Nothing is sent until Save. Deleting it is here too. */
export default function EditPlaylistPage() {
  const id = Number(useLocalSearchParams<{ id: string }>().id);
  const trpc = useTRPC();
  const playlist = useQuery(trpc.playlists.byId.queryOptions({ id }, { refetchOnMount: "always" }));
  const [openedAt] = useState(Date.now);
  const { scroll, scrollProps } = useScroll();
  const top = useHeaderSpace();
  const bottom = useBottomSpace();

  return (
    <Screen scroll={scroll} title="Edit playlist" back>
      <Animated.ScrollView {...scrollProps} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingTop: top, paddingHorizontal: space.lg, paddingBottom: bottom, gap: space.lg }}>
        {/* The form copies the playlist once, so it waits for the server's answer rather than start from a remembered one that may be behind. Asking again later, and getting none, doesn't take it away. */}
        {playlist.data && playlist.dataUpdatedAt >= openedAt ? <Form opened={playlist.data} /> : playlist.isError ? <Note>{whyNot(playlist.error)}</Note> : null}
      </Animated.ScrollView>
    </Screen>
  );
}

function Form({ opened }: { opened: Playlist }) {
  // As it was when the page opened, which is what changes are told from, whatever is heard of it since.
  const [playlist] = useState(opened);
  const router = useRouter();
  const navigation = useNavigation();
  const palette = usePalette();
  const { isWide } = useLayout();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [name, setName] = useState(playlist.name);
  const [tracks, setTracks] = useState(playlist.tracks);
  const [error, setError] = useState<string | null>(null);

  const update = useMutation(trpc.playlists.update.mutationOptions());
  const setOrder = useMutation(trpc.playlists.setTracks.mutationOptions());
  const remove = useMutation(trpc.playlists.delete.mutationOptions());
  const busy = update.isPending || setOrder.isPending || remove.isPending;
  // A smart playlist's tracks come from its rules, so they are never sent back.
  const sameTracks = !!playlist.rules || (tracks.length === playlist.tracks.length && tracks.every((track, index) => track === playlist.tracks[index]));
  const done = () => queryClient.invalidateQueries(trpc.playlists.pathFilter());

  const move = (from: number, to: number) => {
    const next = [...tracks];
    const [moved] = next.splice(from, 1);
    if (moved) next.splice(to, 0, moved);
    setTracks(next);
  };
  /** The track being dragged by its grip, and how far. The ones it passes make way. */
  const [dragged, setDragged] = useState<{ from: number; by: number } | null>(null);
  const placeOf = ({ from, by }: { from: number; by: number }) => Math.min(tracks.length - 1, Math.max(0, from + Math.round(by / rowHeight)));
  const shift = (index: number) => {
    if (!dragged) return null;
    const { from, by } = dragged;
    if (index === from) return { transform: [{ translateY: by }], zIndex: 1, backgroundColor: palette.strip2 };
    const to = placeOf(dragged);
    return { transform: [{ translateY: index > from && index <= to ? -rowHeight : index < from && index >= to ? rowHeight : 0 }] };
  };
  const grip = (from: number) =>
    Gesture.Pan()
      .runOnJS(true)
      .minDistance(0)
      .onUpdate(({ translationY }) => setDragged({ from, by: translationY }))
      .onEnd(({ translationY }) => move(from, placeOf({ from, by: translationY })))
      .onFinalize(() => setDragged(null));
  const save = async () => {
    setError(null);
    try {
      if (name.trim() !== playlist.name) await update.mutateAsync({ id: playlist.id, name: name.trim() });
      if (!sameTracks) await setOrder.mutateAsync({ id: playlist.id, trackIds: tracks.map((track) => track.id), was: playlist.tracks.map((track) => track.id) });
      await done();
      // Unless the person has left already.
      if (navigation.isFocused()) router.back();
    } catch (failure) {
      // Saving again would be refused again: the form is of the playlist as it was.
      const hasChanged = isTRPCClientError<AppRouter>(failure) && failure.data?.code === "CONFLICT";
      setError(hasChanged ? "The playlist was changed somewhere else while you were editing it. Press Cancel, then edit it again." : whyNot(failure));
    }
  };

  if (!playlist.canEdit) return <Note>{playlist.readOnly ? "This playlist follows a folder on the server, so it can't be changed here." : "This playlist isn't yours to change."}</Note>;

  return (
    <>
      <Card style={{ padding: space.lg, gap: 5 }}>
        <Text style={[label, { color: ink2, fontSize: 11 }]}>Name</Text>
        <TextInput
          accessibilityLabel="Name"
          value={name}
          onChangeText={setName}
          maxLength={120}
          style={{ fontFamily: font.body, fontSize: 16, color: ink, backgroundColor: "#fffbf0", borderWidth: 1, borderColor: palette.stripLine, borderRadius: 6, paddingHorizontal: 12, height: 44 }}
        />
      </Card>

      {/* A smart playlist's tracks come from its rules, which are built on the website. */}
      {playlist.rules ? (
        <Note>A smart playlist: its tracks come from its rules. Change them on the website.</Note>
      ) : (
        <View>
          <SectionHeading title={`Tracks (${tracks.length})`} />
          {tracks.length ? (
            <Card>
              {tracks.map((track, index) => (
                <View
                  key={`${track.id}-${track.position}`}
                  // Always a view of its own: becoming one as it starts to move would let go of the finger.
                  collapsable={false}
                  style={{ flexDirection: "row", alignItems: "center", gap: 6, height: rowHeight, paddingLeft: 12, paddingRight: 6, borderTopWidth: index ? 1 : 0, borderTopColor: palette.stripLine, ...shift(index) }}
                >
                  {isWide ? (
                    <GestureDetector gesture={grip(index)}>
                      <View accessible={false} hitSlop={8} style={{ width: 24, height: rowHeight, justifyContent: "center" }}>
                        <GripVertical size={16} color={ink2} />
                      </View>
                    </GestureDetector>
                  ) : null}
                  <Text style={{ fontFamily: font.num, fontSize: 15, color: ink2, width: 24 }}>{rowNumber(index)}</Text>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={{ fontFamily: font.medium, fontSize: 14.5, color: ink }}>
                      {track.title}
                    </Text>
                    <Text numberOfLines={1} style={{ fontFamily: font.body, fontSize: 12.5, color: ink2 }}>
                      {track.artistName}
                    </Text>
                  </View>
                  <Key small tone="ghost" color={ink} icon={ArrowUp} name={`Move ${track.title} up`} disabled={index === 0} onPress={() => move(index, index - 1)} />
                  <Key small tone="ghost" color={ink} icon={ArrowDown} name={`Move ${track.title} down`} disabled={index === tracks.length - 1} onPress={() => move(index, index + 1)} />
                  <Key small tone="ghost" color={bad} icon={Minus} name={`Remove ${track.title}`} onPress={() => setTracks(tracks.filter((_, position) => position !== index))} />
                </View>
              ))}
            </Card>
          ) : (
            <Note>No tracks. Add some from any track: press and hold it.</Note>
          )}
        </View>
      )}

      {error ? (
        <Card style={{ padding: space.lg }}>
          <Text style={{ fontFamily: font.medium, fontSize: 14, color: bad }}>{error}</Text>
        </Card>
      ) : null}
      <View style={{ flexDirection: "row", gap: space.sm }}>
        <Key tone="brand" label="Save" disabled={busy || !name.trim() || (name.trim() === playlist.name && sameTracks)} onPress={() => void save()} />
        <Key label="Cancel" onPress={() => router.back()} />
        <View style={{ flex: 1 }} />
        <Key
          label="Delete"
          color={bad}
          disabled={busy}
          onPress={() =>
            Alert.alert(`Delete ${playlist.name}?`, "The playlist goes from the server, for everyone. Its tracks stay in the library.", [
              { text: "Cancel", style: "cancel" },
              {
                text: "Delete",
                style: "destructive",
                onPress: () =>
                  remove.mutate(
                    { id: playlist.id },
                    {
                      onSuccess: async () => {
                        await done();
                        if (navigation.isFocused()) openTab(router, "/playlists");
                      },
                      onError: (failure) => setError(whyNot(failure)),
                    },
                  ),
              },
            ])
          }
        />
      </View>
    </>
  );
}

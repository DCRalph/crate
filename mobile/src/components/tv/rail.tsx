import type { ComponentRef, ReactNode, Ref } from "react";
import { useQuery } from "@tanstack/react-query";
import { usePathname, useRouter, type Href } from "expo-router";
import { ChartNoAxesColumn, Disc3, House, ListMusic, Search, Settings, type LucideIcon } from "lucide-react-native";
import { FlatList, Pressable, StyleSheet, Text, TVFocusGuideView, View } from "react-native";

import { useTRPC } from "@/lib/api";
import { useLayout } from "@/lib/layout";
import { usePlayer } from "@/lib/player";
import { font, ink, label, radius, usePalette } from "@/lib/theme";
import { Cover } from "../ui";

const pages = [
  { to: "/", name: "Home", icon: House },
  { to: "/albums", name: "Albums", icon: Disc3 },
  { to: "/playlists", name: "Playlists", icon: ListMusic },
  { to: "/most-played", name: "Most played", icon: ChartNoAxesColumn },
  { to: "/search", name: "Search", icon: Search },
  { to: "/settings", name: "Settings", icon: Settings },
] as const satisfies { to: Href; name: string; icon: LucideIcon }[];

/** One line of the rail. The page that is open is the ivory one, and the one the remote is on has the frame. */
function Line({ name, icon: Icon, cover, isOn, onPress }: { name: string; icon?: LucideIcon; cover?: ReactNode; isOn: boolean; onPress: () => void }) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityState={{ selected: isOn }}
      tvParallaxProperties={{ enabled: false }}
      onPress={onPress}
      style={({ focused }) => [styles.line, { backgroundColor: isOn ? palette.strip : focused ? palette.cab3 : "transparent", outlineWidth: focused ? 2.5 : 0, outlineColor: palette.isNight ? palette.strip : palette.chrome }]}
    >
      {({ focused }) => (
        <>
          {cover ?? (Icon ? <Icon size={18} color={isOn ? ink : focused ? palette.chrome : palette.chrome2} strokeWidth={isOn ? 2.25 : 1.9} /> : null)}
          <Text numberOfLines={1} style={{ flex: 1, fontFamily: isOn ? font.medium : font.body, fontSize: 15.5, color: isOn ? ink : focused ? palette.chrome : palette.chrome2 }}>
            {name}
          </Text>
        </>
      )}
    </Pressable>
  );
}

/** The way round the library on a TV, as an iPad's rail (`rail.tsx`): its pages, then the playlists, pinned ones first and without their folders. `onRemote` is told as the remote comes to it and leaves. */
export function Rail({ ref, onRemote }: { ref: Ref<ComponentRef<typeof TVFocusGuideView>>; onRemote: (isHere: boolean) => void }) {
  const trpc = useTRPC();
  const router = useRouter();
  const palette = usePalette();
  const { rail } = useLayout();
  const page = usePathname();
  const playing = usePlayer((state) => state.playing);
  const tree = useQuery(trpc.playlists.tree.queryOptions());
  const playlists = [...(tree.data?.playlists ?? [])].sort((a, b) => Number(!!b.pinnedAt) - Number(!!a.pinnedAt));

  /** In place of what is there, so the pages behind never pile up. */
  const go = (to: (typeof pages)[number]["to"] | `/playlist/${number}`) => {
    if (to === page) return;
    if (router.canDismiss()) router.dismissAll();
    router.replace(to);
  };

  return (
    <TVFocusGuideView ref={ref} autoFocus onFocusEnter={() => onRemote(true)} onFocusLeave={() => onRemote(false)} style={{ width: rail }}>
      <Text style={[styles.name, { color: palette.chrome, textShadowColor: playing && palette.isNight ? "rgba(255,196,77,0.55)" : "transparent" }]}>CRATE</Text>
      {pages.map(({ to, name, icon }) => (
        <Line key={to} name={name} icon={icon} isOn={page === to || (to === "/albums" && page.startsWith("/album/"))} onPress={() => go(to)} />
      ))}
      <Text style={[label, styles.head, { color: palette.chrome2 }]}>Playlists</Text>
      <View style={{ flex: 1, overflow: "hidden", marginHorizontal: -6 }}>
        <FlatList
          data={playlists}
          keyExtractor={({ id }) => String(id)}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 6, paddingVertical: 4 }}
          renderItem={({ item: { id, name, coverKey } }) => <Line name={name} cover={<Cover type="playlist" id={id} version={coverKey} size={96} style={styles.cover} />} isOn={page === `/playlist/${id}`} onPress={() => go(`/playlist/${id}`)} />}
        />
      </View>
    </TVFocusGuideView>
  );
}

const styles = StyleSheet.create({
  name: { fontFamily: font.title, fontSize: 32, lineHeight: 40, letterSpacing: 1.8, paddingLeft: 10, marginBottom: 6, textShadowRadius: 10, textShadowOffset: { width: 0, height: 0 } },
  line: { flexDirection: "row", alignItems: "center", gap: 11, height: 36, paddingLeft: 10, paddingRight: 8, borderRadius: radius.md, outlineStyle: "solid" },
  head: { fontSize: 11, paddingLeft: 10, marginTop: 14, marginBottom: 4 },
  cover: { width: 24, borderRadius: 3 },
});

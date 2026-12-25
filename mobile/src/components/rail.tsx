import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { usePathname, useRouter, useSegments, type Href } from "expo-router";
import { ArrowDownToLine, ChartNoAxesColumn, ChevronDown, ChevronRight, Disc3, Folder, House, ListMusic, Plus, Search, Settings, type LucideIcon } from "lucide-react-native";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { useTRPC, type RouterOutputs } from "@/lib/api";
import { playlistIsAt, railIsAt, useDrag } from "@/lib/drag";
import { useLayout } from "@/lib/layout";
import { usePlayer } from "@/lib/player";
import { openTab, tabs } from "@/lib/tabs";
import { font, ink, label, lamp, radius, usePalette } from "@/lib/theme";
import { Draggable } from "./drag";
import { Cover } from "./ui";

type Tree = RouterOutputs["playlists"]["tree"];

const pages = [
  { to: "/", name: "Home", icon: House },
  { to: "/albums", name: "Albums", icon: Disc3 },
  { to: "/playlists", name: "Playlists", icon: ListMusic },
  { to: "/most-played", name: "Most played", icon: ChartNoAxesColumn },
  { to: "/downloads", name: "Downloads", icon: ArrowDownToLine },
] as const satisfies { to: Href; name: string; icon: LucideIcon }[];
/** What opens over the window, and leaves the page under it the one you are on. */
const sheets = new Set(["/now-playing", "/decks", "/playlist/new", "/playlist/add", "/servers/add"]);

/** The page that is open, whatever sheet is over it. */
export function usePage() {
  const path = usePathname();
  const [page, setPage] = useState(path);
  if (path !== page && !sheets.has(path)) setPage(path);
  return page;
}

/** One line of the rail: a sign or a cover, and its name where there is room for it. The page you are on is the ivory one. */
function Line({ name, icon: Icon, cover, isOn, isTarget, depth = 0, aside, onPress }: { name: string; icon?: LucideIcon; cover?: ReactNode; isOn?: boolean; isTarget?: boolean; depth?: number; aside?: ReactNode; onPress: () => void }) {
  const palette = usePalette();
  const { isRoomy } = useLayout();
  const colour = isOn ? ink : palette.chrome2;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityState={{ selected: isOn }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.line,
        isRoomy ? { paddingLeft: 10 + depth * 16, paddingRight: 8 } : styles.slim,
        { backgroundColor: isOn ? palette.strip : pressed ? palette.cab3 : "transparent", borderColor: isTarget ? lamp : "transparent" },
      ]}
    >
      {cover ?? (Icon ? <Icon size={isRoomy ? 18 : 20} color={colour} strokeWidth={isOn ? 2.25 : 1.9} /> : null)}
      {isRoomy ? (
        <Text numberOfLines={1} style={{ flex: 1, fontFamily: isOn ? font.medium : font.body, fontSize: 15, color: isOn ? ink : isTarget ? palette.chrome : palette.chrome2 }}>
          {name}
        </Text>
      ) : null}
      {isRoomy ? aside : null}
    </Pressable>
  );
}

/** A playlist on the rail. Tracks are dropped on it to be added, if it is one that can be changed by hand. */
function PlaylistLine({ playlist, depth, isOn, onPress }: { playlist: Tree["playlists"][number]; depth: number; isOn: boolean; onPress: () => void }) {
  const { isRoomy } = useLayout();
  const view = useRef<View>(null);
  const { id, name, coverKey } = playlist;
  const takes = playlist.canEdit && !playlist.rules;
  useEffect(() => (takes ? playlistIsAt(id, name, view) : undefined), [takes, id, name]);
  const isTarget = useDrag((state) => state.over?.kind === "playlist" && state.over.id === id);
  // What it can't be dropped on steps back while something that could be is carried.
  const isOut = useDrag((state) => !takes && state.cargo !== null && state.cargo.kind !== "row");
  return (
    <View ref={view} collapsable={false} style={{ opacity: isOut ? 0.4 : 1 }}>
      <Draggable cargo={{ kind: "playlist", playlist }}>
        <Line name={name} depth={depth} isOn={isOn} isTarget={isTarget} cover={<Cover type="playlist" id={id} version={coverKey} size={96} style={isRoomy ? styles.cover : styles.slimCover} />} onPress={onPress} />
      </Draggable>
    </View>
  );
}

/**
 * The way round the library on an iPad, in place of the tabs: its pages, then
 * every playlist in its folders, with Settings at the foot. Held upright there
 * is room for signs and covers alone, and folders are left out. A folder
 * opens and closes at a touch.
 */
export function Rail() {
  const trpc = useTRPC();
  const router = useRouter();
  const palette = usePalette();
  const { isRoomy, rail, corner } = useLayout();
  const page = usePage();
  const [section] = useSegments();
  const tree = useQuery(trpc.playlists.tree.queryOptions());
  const playing = usePlayer((state) => state.playing);
  const [closed, setClosed] = useState<ReadonlySet<number>>(new Set());
  const list = useRef<View>(null);
  useEffect(() => railIsAt(list), []);

  /** Tabs are gone back to. Anything else goes over them, in place of what is there, so the pages behind never pile up. */
  const go = (to: (typeof pages)[number]["to"] | "/search" | "/settings" | `/playlist/${number}`) => {
    if (to === page) return;
    const tab = tabs.find((tab) => tab === to);
    if (tab) openTab(router, tab);
    else if (section === "(tabs)") router.push(to);
    else router.replace(to);
  };

  const { folders = [], playlists = [] } = tree.data ?? {};
  const inFolder = (parent: number | null, depth: number): ReactNode => (
    <>
      {playlists
        .filter((playlist) => playlist.folderId === parent)
        .sort((a, b) => Number(!!b.pinnedAt) - Number(!!a.pinnedAt))
        .map((playlist) => (
          <PlaylistLine key={`playlist-${playlist.id}`} playlist={playlist} depth={depth} isOn={page.startsWith(`/playlist/${playlist.id}`) && !/\d/.test(page[`/playlist/${playlist.id}`.length] ?? "")} onPress={() => go(`/playlist/${playlist.id}`)} />
        ))}
      {folders
        .filter((folder) => folder.parentId === parent)
        .map((folder) => {
          const isClosed = closed.has(folder.id);
          if (!isRoomy) return <View key={folder.id}>{inFolder(folder.id, 0)}</View>;
          return (
            <View key={folder.id}>
              <Line
                name={folder.name}
                icon={Folder}
                depth={depth}
                aside={isClosed ? <ChevronRight size={15} color={palette.chrome2} /> : <ChevronDown size={15} color={palette.chrome2} />}
                onPress={() => setClosed(isClosed ? new Set([...closed].filter((id) => id !== folder.id)) : new Set([...closed, folder.id]))}
              />
              {isClosed ? null : inFolder(folder.id, depth + 1)}
            </View>
          );
        })}
    </>
  );
  const add = (
    <Pressable accessibilityRole="button" accessibilityLabel="New playlist" hitSlop={10} onPress={() => router.push("/playlist/new")}>
      <Plus size={17} color={palette.chrome2} />
    </Pressable>
  );

  return (
    <View style={{ width: rail, paddingHorizontal: isRoomy ? 12 : 8 }}>
      {/* In a window, the system's buttons are where the slim rail's C would be. */}
      <View style={[styles.mark, corner > 0 && { paddingLeft: corner - 12 }, !isRoomy && { justifyContent: "center", paddingLeft: 0, opacity: corner ? 0 : 1 }]}>
        <Text style={[styles.name, { color: palette.chrome, textShadowColor: playing && palette.isNight ? "rgba(255,196,77,0.55)" : "transparent" }]}>{isRoomy ? "CRATE" : "C"}</Text>
      </View>
      <Line name="Search" icon={Search} isOn={page === "/search"} onPress={() => go("/search")} />
      {pages.map(({ to, name, icon }) => (
        <Line key={to} name={name} icon={icon} isOn={page === to || (to === "/albums" && page.startsWith("/album/"))} onPress={() => go(to)} />
      ))}
      <View style={[styles.head, !isRoomy && { justifyContent: "center", paddingHorizontal: 0, borderTopWidth: 1, borderTopColor: palette.line, marginHorizontal: 8 }]}>
        {isRoomy ? <Text style={[label, { flex: 1, fontSize: 11, color: palette.chrome2 }]}>Playlists</Text> : null}
        {add}
      </View>
      <View ref={list} collapsable={false} style={{ flex: 1, overflow: "hidden" }}>
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 12 }}>
          {inFolder(null, 0)}
        </ScrollView>
      </View>
      <View style={{ paddingBottom: 10, paddingTop: 4 }}>
        <Line name="Settings" icon={Settings} isOn={page.startsWith("/settings") || page.startsWith("/servers")} onPress={() => go("/settings")} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { flexDirection: "row", height: 46, alignItems: "center", paddingLeft: 10 },
  name: { fontFamily: font.title, fontSize: 28, letterSpacing: 1.6, textShadowRadius: 10, textShadowOffset: { width: 0, height: 0 } },
  line: { flexDirection: "row", alignItems: "center", gap: 11, height: 37, borderRadius: radius.md, borderWidth: 1.5 },
  slim: { height: 44, justifyContent: "center" },
  head: { flexDirection: "row", alignItems: "center", height: 40, paddingLeft: 11, paddingRight: 9, marginTop: 6 },
  cover: { width: 24, borderRadius: 3 },
  slimCover: { width: 36, borderRadius: 4 },
});

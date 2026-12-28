import { useRouter } from "expo-router";
import { Check, RotateCw } from "lucide-react-native";
import { Alert, Animated, Pressable, Text, View } from "react-native";

import { useBottomSpace } from "@/components/bottom";
import { Bar, DownloadProgress, shareOf, useEverySecond } from "@/components/download-progress";
import { Screen } from "@/components/screen";
import { useHeaderSpace, useScroll } from "@/components/screen-header";
import { Setting } from "@/components/setting";
import { Card, Cover, Key, Lamp, Note } from "@/components/ui";
import { failedOn, progressOf, runOf, useDownloads } from "@/lib/downloads";
import { count, formatBytes } from "@/lib/format";
import { useActiveServer } from "@/lib/servers";
import { qualityName, useSettings } from "@/lib/settings";
import { font, ink, ink2, space, usePalette } from "@/lib/theme";

/**
 * What is downloaded to this phone from the server in use: how the downloads
 * under way are getting on, then each playlist, how much of it has arrived, and
 * how much room it takes. Everything here opens and plays with no connection,
 * and can be downloaded again. It is stored sealed; see Settings.
 */
export default function DownloadsPage() {
  const router = useRouter();
  const palette = usePalette();
  const server = useActiveServer();
  const shelf = useDownloads((state) => (server ? state.shelves[server.id] : undefined));
  const playlists = Object.values(shelf?.playlists ?? {}).sort((a, b) => a.name.localeCompare(b.name));
  const tracks = Object.values(shelf?.tracks ?? {});
  const size = formatBytes(tracks.reduce((sum, entry) => sum + entry.bytes, 0));
  const held = useDownloads((state) => state.held);
  const quality = useSettings((state) => state.downloadQuality);
  const run = server ? runOf(server.id, shelf) : null;
  useEverySecond(!!run);
  const failed = failedOn(shelf);
  const { scroll, scrollProps } = useScroll();
  const top = useHeaderSpace();
  const bottom = useBottomSpace(true);

  return (
    <Screen scroll={scroll} title="Downloads" settings>
      <Animated.ScrollView {...scrollProps} contentContainerStyle={{ paddingTop: top, paddingHorizontal: space.lg, paddingBottom: bottom, gap: space.md }}>
        {playlists.length ? <Note>{`${count(playlists.length, "playlist")}, ${count(tracks.length, "track")}, ${size}`}</Note> : null}
        {run ? <DownloadProgress run={run} held={held} /> : null}
        {server && failed ? (
          <Card style={{ paddingHorizontal: 14 }}>
            <Setting
              last
              title={`${count(failed, "track")} couldn't be fetched`}
              note="Tried again when the app next opens. A track that was here before still plays."
              aside={<Key small label="Try again" onPress={() => useDownloads.getState().refresh(server.id, "failed")} />}
            />
          </Card>
        ) : null}
        {server && playlists.length ? (
          <Card>
            {playlists.map((playlist, index) => {
              const progress = progressOf(shelf, playlist.id);
              const coming = runOf(server.id, shelf, playlist.id);
              const facts = !progress
                ? ""
                : coming?.isAgain
                  ? `${coming.done} of ${count(coming.total, "track")} downloaded again`
                  : progress.done === progress.total
                    ? `${count(progress.total, "track")}, ${formatBytes(progress.bytes)}`
                    : `${progress.done} of ${count(progress.total, "track")}, ${formatBytes(progress.bytes)}`;
              return (
                <Pressable
                  key={playlist.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${playlist.name}, ${facts}`}
                  onPress={() => router.push(`/playlist/${playlist.id}`)}
                  style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, padding: 8, borderTopWidth: index ? 1 : 0, borderTopColor: palette.stripLine, backgroundColor: pressed ? palette.strip2 : "transparent" })}
                >
                  <Cover type="playlist" id={playlist.id} size={160} version={playlist.coverKey} style={{ width: 46, borderRadius: 3 }} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={{ fontFamily: font.medium, fontSize: 15.5, color: ink }}>
                      {playlist.name}
                    </Text>
                    <Text numberOfLines={1} style={{ fontFamily: font.body, fontSize: 12.5, color: ink2 }}>
                      {facts}
                    </Text>
                    {coming ? (
                      <View style={{ marginTop: 5 }}>
                        <Bar share={shareOf(coming)} name={playlist.name} />
                      </View>
                    ) : null}
                  </View>
                  {/* Lit while one of its tracks is on its way now, dark while they wait their turn. */}
                  {coming ? <Lamp lit={coming.arriving.length > 0} on="print" /> : progress?.done === progress?.total ? <Check size={16} color={ink2} /> : null}
                </Pressable>
              );
            })}
          </Card>
        ) : (
          <Note>Nothing downloaded yet. Open a playlist and press Download, and it plays here with no connection.</Note>
        )}
        {server && tracks.length && !run ? (
          <Key
            icon={RotateCw}
            label="Download all again"
            style={{ alignSelf: "flex-start" }}
            onPress={() =>
              Alert.alert("Download everything again?", `${count(tracks.length, "track")}, ${size} now, from ${server.name} at the quality in Settings (${qualityName(quality)}). Each plays as it is until its new copy arrives.`, [
                { text: "Cancel", style: "cancel" },
                { text: "Download again", onPress: () => useDownloads.getState().refresh(server.id, "all") },
              ])
            }
          />
        ) : null}
      </Animated.ScrollView>
    </Screen>
  );
}

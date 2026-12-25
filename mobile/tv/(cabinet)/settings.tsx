import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Constants from "expo-constants";
import { Directory, Paths } from "expo-file-system";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { Animated, TVFocusGuideView, View } from "react-native";

import { Screen } from "@/components/screen";
import { useHeaderSpace, useScroll } from "@/components/screen-header";
import { crossfadeChoices, keptChoices, normaliseChoices, Row, Setting } from "@/components/setting";
import { Card, Choice, Key, Note, SectionHeading } from "@/components/ui";
import { useTRPC } from "@/lib/api";
import { count, formatBytes } from "@/lib/format";
import { canMix } from "@/lib/mixer";
import { usePlayer } from "@/lib/player";
import { forgetRecent, useRecent } from "@/lib/recent";
import { unpair, useActiveServer } from "@/lib/servers";
import { appearances, qualities, qualityDetail, useSettings } from "@/lib/settings";
import { space } from "@/lib/theme";

const qualityChoices = qualities.map((value) => ({ value, label: value ? String(value) : "Original" }));
const onOff = [
  { value: false, label: "Off" },
  { value: true, label: "On" },
] as const;
const appearanceChoices = appearances.map((value) => ({ value, label: value }));

const cacheBytes = () => new Directory(Paths.cache).size ?? 0;

/** The few settings a TV has: how music streams, what is kept of it, how it plays, and whose it is. */
export default function Settings() {
  const trpc = useTRPC();
  const router = useRouter();
  const server = useActiveServer();
  const settings = useSettings();
  const { change } = settings;
  const kept = useRecent((state) => state.kept);
  const cap = useQuery(trpc.account.playback.queryOptions()).data?.maxBitRate;
  const [cache, setCache] = useState(cacheBytes);
  /** Sign out was pressed once, and asks to be sure. */
  const [isLeaving, setLeaving] = useState(false);
  const { scroll, scrollProps } = useScroll();
  const top = useHeaderSpace();
  const column = { flex: 1, minWidth: 0, gap: space.xl } as const;

  const signOut = () => {
    if (!server) return;
    if (!isLeaving) return setLeaving(true);
    if (usePlayer.getState().serverId === server.id) usePlayer.getState().stop();
    forgetRecent(server.id);
    void unpair(server);
    router.replace("/");
  };

  return (
    <Screen scroll={scroll} title="Settings" ground="cabinet">
      <Animated.ScrollView {...scrollProps} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingTop: top, paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.xl, flexDirection: "row" }}>
        {/* Each column takes the remote anywhere along it: across from the foot of one there may be nothing in the other. */}
        <TVFocusGuideView autoFocus style={column}>
          <View>
            <SectionHeading title="Streaming" />
            <Card style={{ paddingHorizontal: 14 }}>
              <Setting title="Quality" note={`${qualityDetail(settings.streamQuality)}.${cap ? ` Your account is held to ${cap} kbps.` : ""}`}>
                <Choice name="Quality" options={qualityChoices} value={settings.streamQuality} onChange={(streamQuality) => change({ streamQuality })} />
              </Setting>
              <Setting last title="Keep played tracks" note="The last tracks played stay on this Apple TV, encrypted, to play again at once and when the server can't be reached. tvOS may clear them when room runs short.">
                <Choice name="Played tracks kept" options={keptChoices} value={settings.keepPlayed} onChange={(keepPlayed) => change({ keepPlayed })} />
              </Setting>
            </Card>
          </View>
          <View>
            <SectionHeading title="Playback" />
            <Card style={{ paddingHorizontal: 14 }}>
              {canMix ? (
                <Setting title="Automix" note="Mixes each track into the next on the beat. An album played in order is left alone.">
                  <Choice name="Automix" options={onOff} value={settings.automix} onChange={(automix) => change({ automix })} />
                </Setting>
              ) : null}
              <Setting title="Crossfade" note="Off, one track starts as the last one ends, with no gap.">
                <Choice name="Crossfade" options={crossfadeChoices} value={settings.crossfade} onChange={(crossfade) => change({ crossfade })} />
              </Setting>
              <Setting last title="Even out volume" note="Turns loud tracks down to match the rest.">
                <Choice name="Even out volume" options={normaliseChoices} value={settings.normalise} onChange={(normalise) => change({ normalise })} />
              </Setting>
            </Card>
          </View>
        </TVFocusGuideView>
        <TVFocusGuideView autoFocus style={column}>
          {server ? (
            <View>
              <SectionHeading title="This server" />
              <Card style={{ paddingHorizontal: 14 }}>
                <Row label="Server" value={server.name} />
                <Row label="Address" value={server.url.replace(/^https?:\/\//, "")} />
                <Row label="Signed in as" value={server.user.username} last />
              </Card>
              <View style={{ flexDirection: "row", alignItems: "center", gap: space.md, marginTop: space.md }}>
                <Key label={isLeaving ? "Press again to sign out" : "Sign out"} onPress={signOut} />
                {isLeaving ? <Key label="Stay" onPress={() => setLeaving(false)} /> : null}
              </View>
            </View>
          ) : null}
          <View>
            <SectionHeading title="Storage" />
            <Card style={{ paddingHorizontal: 14 }}>
              <Row label="Played tracks kept" value={`${count(kept.length, "track")}, ${formatBytes(kept.reduce((sum, entry) => sum + entry.bytes, 0))}`} />
              <Row label="Cache, with played tracks" value={formatBytes(cache)} last />
            </Card>
            <View style={{ flexDirection: "row", marginTop: space.md }}>
              <Key
                label="Clear cache"
                onPress={() => {
                  // Cover art and played tracks come back as they are next needed.
                  forgetRecent();
                  void Promise.all([Image.clearDiskCache(), Image.clearMemoryCache()]).then(() => setCache(cacheBytes()));
                }}
              />
            </View>
          </View>
          <View>
            <SectionHeading title="Look" />
            <Card style={{ paddingHorizontal: 14 }}>
              <Setting last title="Appearance" note="Auto follows the Apple TV: day by day, night by night.">
                <Choice name="Appearance" options={appearanceChoices} value={settings.appearance} onChange={(appearance) => change({ appearance })} />
              </Setting>
            </Card>
          </View>
          <Note>{`Crate ${Constants.expoConfig?.version ?? ""}`}</Note>
        </TVFocusGuideView>
      </Animated.ScrollView>
    </Screen>
  );
}

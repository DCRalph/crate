import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import Constants from "expo-constants";
import { Directory, Paths } from "expo-file-system";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { ChevronRight } from "lucide-react-native";
import { Alert, Animated, Pressable, Switch, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Screen } from "@/components/screen";
import { useHeaderSpace, useScroll } from "@/components/screen-header";
import { Card, Choice, Key, Note, SectionHeading } from "@/components/ui";
import { useTRPC } from "@/lib/api";
import { cloudAvailable, cloudBuiltIn } from "@/lib/cloud";
import { outdated, useDownloads } from "@/lib/downloads";
import { count, formatBytes } from "@/lib/format";
import { device, useLayout } from "@/lib/layout";
import { canMix } from "@/lib/mixer";
import { usePlayer } from "@/lib/player";
import { forgetRecent, useRecent } from "@/lib/recent";
import { unpair, useActiveServer, useServers } from "@/lib/servers";
import { accents, appearances, crossfades, downloadCounts, keptCounts, nowPlayingModes, qualityName, useSettings, type Accent, type Quality } from "@/lib/settings";
import { font, ink, ink2, space, usePalette } from "@/lib/theme";

const connectionChoices = [
  { value: "wifi", label: "Wi-Fi only" },
  { value: "any", label: "Any connection" },
] as const;
const keptChoices = keptCounts.map((value) => ({ value, label: value ? String(value) : "Off" }));
const crossfadeChoices = crossfades.map((value) => ({ value, label: value ? `${value} s` : "Off" }));
const normaliseChoices = [
  { value: "off", label: "Off" },
  { value: "track", label: "Each track" },
  { value: "album", label: "Each album" },
] as const;
const countChoices = downloadCounts.map((value) => ({ value, label: String(value) }));
const appearanceChoices = appearances.map((value) => ({ value, label: value }));
const nowPlayingChoices = nowPlayingModes.map((value) => ({ value, label: value }));
const accentNames = Object.keys(accents) as Accent[];

function Row({ label: text, value, last = false }: { label: string; value: string; last?: boolean }) {
  const palette = usePalette();
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12, paddingVertical: 9, borderBottomWidth: last ? 0 : 1, borderBottomColor: palette.stripLine }}>
      <Text style={{ fontFamily: font.body, fontSize: 14.5, color: ink2 }}>{text}</Text>
      <Text numberOfLines={1} style={{ fontFamily: font.medium, fontSize: 14.5, color: ink, flexShrink: 1 }}>
        {value}
      </Text>
    </View>
  );
}

/** A setting chosen on a page of its own: its name, what it is now, and the way there. */
function LinkRow({ title, value, onPress, last = false }: { title: string; value: string; onPress: () => void; last?: boolean }) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${value}`}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingVertical: 13,
        marginHorizontal: -14,
        paddingHorizontal: 14,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: palette.stripLine,
        backgroundColor: pressed ? palette.strip2 : "transparent",
      })}
    >
      <Text style={{ flex: 1, fontFamily: font.medium, fontSize: 15, color: ink }}>{title}</Text>
      <Text numberOfLines={1} style={{ fontFamily: font.body, fontSize: 14.5, color: ink2 }}>
        {value}
      </Text>
      <ChevronRight size={17} color={ink2} strokeWidth={2.2} />
    </Pressable>
  );
}

/** One setting on a card: its name, a line about it, and its control. A switch sits beside them (`aside`); anything wider goes under. */
function Setting({ title, note, aside, children, last = false }: { title: string; note?: string; aside?: ReactNode; children?: ReactNode; last?: boolean }) {
  const palette = usePalette();
  return (
    <View style={{ gap: 8, paddingVertical: 12, borderBottomWidth: last ? 0 : 1, borderBottomColor: palette.stripLine }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontFamily: font.medium, fontSize: 15, color: ink }}>{title}</Text>
          {note ? <Note onPrint>{note}</Note> : null}
        </View>
        {aside}
      </View>
      {children}
    </View>
  );
}

/**
 * How music streams on one kind of connection: whether it is transcoded, and
 * to what. Off, each file comes as it is; turned on, it starts at `usual`.
 * `children` is any setting more, under these.
 */
function StreamingCard({ connection, quality, usual, onChange, onPick, children }: { connection: string; quality: Quality; usual: Quality; onChange: (quality: Quality) => void; onPick: () => void; children?: ReactNode }) {
  const palette = usePalette();
  const isOn = quality !== null;
  return (
    <Card style={{ paddingHorizontal: 14 }}>
      <Setting
        last={!isOn && !children}
        title="Transcode"
        note={isOn ? "The server converts anything above the quality below to AAC." : "Off, each file streams as it is on the server."}
        aside={<Switch accessibilityLabel={`Transcode on ${connection}`} value={isOn} onValueChange={(on) => onChange(on ? usual : null)} trackColor={{ true: palette.band, false: palette.stripLine }} />}
      />
      {isOn ? <LinkRow last={!children} title="Quality" value={`${qualityName(quality)}, ${quality} kbps`} onPress={onPick} /> : null}
      {children}
    </Card>
  );
}

/** The cap an admin has put on this account, if there is one: it wins over any quality chosen here. Only under a server. */
function CapNote() {
  const trpc = useTRPC();
  const cap = useQuery(trpc.account.playback.queryOptions()).data?.maxBitRate;
  return cap ? (
    <View style={{ marginTop: space.sm }}>
      <Note>{`Your account is held to ${cap} kbps, on any connection.`}</Note>
    </View>
  ) : null;
}

/** How much the phone's cache folder holds: cover art, the tracks kept from when they played, and the one opened to play. */
const cacheBytes = () => new Directory(Paths.cache).size ?? 0;

/**
 * The server in use and who the phone is paired as, then how the app behaves:
 * whether music is transcoded, and to what, on Wi-Fi and on mobile data; how
 * many played tracks are kept; how it plays; how it downloads; the room it takes on the phone; how the
 * app looks; whether these choices follow the person through iCloud; and
 * which version this is.
 */
export default function Settings() {
  const router = useRouter();
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const top = useHeaderSpace();
  const { scroll, scrollProps } = useScroll();
  const server = useActiveServer();
  const serverCount = useServers((state) => state.servers.length);
  const settings = useSettings();
  const shelf = useDownloads((state) => (server ? state.shelves[server.id] : undefined));
  const downloads = Object.values(shelf?.tracks ?? {});
  const bytes = downloads.reduce((sum, entry) => sum + entry.bytes, 0);
  const stale = downloads.filter((entry) => outdated(entry, settings.downloadQuality) && !entry.replacing).length;
  const replacing = downloads.filter((entry) => entry.replacing).length;
  const kept = useRecent((state) => state.kept);
  const [cache, setCache] = useState(cacheBytes);
  const hasCloud = cloudAvailable();
  const track = { true: palette.band, false: palette.stripLine };
  const { isWide, pane } = useLayout();
  // Two columns side by side where each is as wide as a phone's one, near enough.
  const isTwo = isWide && pane >= 600;
  const column = { gap: space.xl, ...(isTwo && { flex: 1, minWidth: 0 }) };
  const pick = (key: "streamQuality" | "streamQualityMobile" | "downloadQuality") => router.push({ pathname: "/settings/quality", params: { for: key } });

  return (
    <Screen scroll={scroll} title="Settings" back ground="cabinet">
      {/* Keyed, as a scroller keeps the layout it began with when it goes from one column to two. */}
      <Animated.ScrollView key={isTwo ? "two" : "one"} {...scrollProps} contentContainerStyle={{ paddingTop: top, paddingHorizontal: space.lg, paddingBottom: insets.bottom + space.xl, gap: space.xl, flexDirection: isTwo ? "row" : "column", alignItems: isTwo ? "flex-start" : "stretch" }}>
        <View style={column}>
          {server ? (
            <View>
              <SectionHeading title="This server" />
              <Card style={{ paddingHorizontal: 14 }}>
                <Row label="Server" value={server.name} />
                <Row label="Address" value={server.url.replace(/^https?:\/\//, "")} />
                <Row label="Signed in as" value={server.user.username} last />
              </Card>
              <View style={{ flexDirection: "row", gap: space.sm, marginTop: space.md }}>
                <Key label={serverCount > 1 ? `Servers (${serverCount})` : "Servers"} onPress={() => router.push("/servers")} />
                <Key
                  label="Sign out"
                  onPress={() =>
                    Alert.alert(`Sign out of ${server.name}?`, `This ${device}'s access is removed from the server, and everything downloaded from it is removed from the ${device}.`, [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Sign out",
                        style: "destructive",
                        onPress: () => {
                          if (usePlayer.getState().serverId === server.id) usePlayer.getState().stop();
                          useDownloads.getState().removeAll(server.id);
                          forgetRecent(server.id);
                          void unpair(server);
                          // Back to the library, which shows the next server or asks for one.
                          router.dismissTo("/");
                        },
                      },
                    ])
                  }
                />
              </View>
            </View>
          ) : null}

          <View>
            <SectionHeading title="Streaming on Wi-Fi" />
            <StreamingCard connection="Wi-Fi" quality={settings.streamQuality} usual={320} onChange={(streamQuality) => settings.change({ streamQuality })} onPick={() => pick("streamQuality")}>
              <Setting
                last
                title="Stream over lower quality downloads"
                note={`On Wi-Fi, a track downloaded at a lower quality than this streams instead. The download still plays when the server can't be reached.`}
                aside={<Switch accessibilityLabel="Stream over lower quality downloads" value={settings.streamOverDownloads} onValueChange={(streamOverDownloads) => settings.change({ streamOverDownloads })} trackColor={track} />}
              />
            </StreamingCard>
          </View>

          <View>
            <SectionHeading title="Streaming on mobile data" />
            <StreamingCard connection="mobile data" quality={settings.streamQualityMobile} usual={192} onChange={(streamQualityMobile) => settings.change({ streamQualityMobile })} onPick={() => pick("streamQualityMobile")} />
            {server ? <CapNote /> : null}
          </View>

          <View>
            <SectionHeading title="Streamed tracks" />
            <Card style={{ paddingHorizontal: 14 }}>
              <Setting
                title="Keep played tracks"
                note={`The last tracks played stay on this ${device}, encrypted, to play again at once and offline. The oldest go first, and iOS may clear them when room runs short.${settings.sealStreams ? "" : " With encryption off, only tracks played on Wi-Fi are kept."}`}
              >
                <Choice name="Played tracks kept" options={keptChoices} value={settings.keepPlayed} onChange={(keepPlayed) => settings.change({ keepPlayed })} />
              </Setting>
              <Setting
                last
                title="Encrypt streamed tracks"
                note={`Each track arrives encrypted for this ${device} and is opened only to be played. It starts once the whole track is here. Off, tracks start at once and are only as private as the connection.`}
                aside={<Switch accessibilityLabel="Encrypt streamed tracks" value={settings.sealStreams} onValueChange={(sealStreams) => settings.change({ sealStreams })} trackColor={track} />}
              />
            </Card>
          </View>

          <View>
            <SectionHeading title="Playback" />
            <Card style={{ paddingHorizontal: 14 }}>
              {canMix ? (
                <Setting
                  title="Automix"
                  note="Mixes each track into the next on the beat, meeting in tempo and keeping both in pitch. Each track is fetched whole before it plays. An album played in order is left alone."
                  aside={<Switch accessibilityLabel="Automix" value={settings.automix} onValueChange={(automix) => settings.change({ automix })} trackColor={track} />}
                />
              ) : null}
              <Setting title="Crossfade" note="Off, one track starts as the last one ends, with no gap.">
                <Choice name="Crossfade" options={crossfadeChoices} value={settings.crossfade} onChange={(crossfade) => settings.change({ crossfade })} />
              </Setting>
              <Setting title="Even out volume" note="Turns loud tracks down to match the rest, from the ReplayGain in the files. An album keeps its own quiet and loud tracks.">
                <Choice name="Even out volume" options={normaliseChoices} value={settings.normalise} onChange={(normalise) => settings.change({ normalise })} />
              </Setting>
              <Setting title="Now playing" note="Detailed has the queue, Minimal only the cover and the keys. Visual moves with the music, and Mix shows both decks and the mixer.">
                <Choice name="Now playing" options={nowPlayingChoices} value={settings.nowPlaying} onChange={(nowPlaying) => settings.change({ nowPlaying })} />
              </Setting>
              <Setting
                last
                title="Share the queue between devices"
                note={`Your other devices see what this ${device} plays, can control it, and can carry on from it.`}
                aside={<Switch accessibilityLabel="Share the queue between devices" value={settings.syncQueue} onValueChange={(syncQueue) => settings.change({ syncQueue })} trackColor={track} />}
              />
            </Card>
          </View>

        </View>
        <View style={column}>
          <View>
            <SectionHeading title="Downloads" />
            <Card style={{ paddingHorizontal: 14 }}>
              <LinkRow title="Quality" value={qualityName(settings.downloadQuality)} onPress={() => pick("downloadQuality")} />
              {stale || replacing ? (
                <Setting
                  title={replacing ? `Downloading ${count(replacing, "track")} again` : `${count(stale, "track")} at another quality`}
                  note={replacing ? "Each plays as it is until its new copy arrives." : `Download them again at ${qualityName(settings.downloadQuality)} to match.`}
                  aside={replacing || !server ? null : <Key small label="Download" onPress={() => useDownloads.getState().refresh(server.id)} />}
                />
              ) : null}
              <Setting title="Download over">
                <Choice name="Download over" options={connectionChoices} value={settings.downloadOver} onChange={(downloadOver) => settings.change({ downloadOver })} />
              </Setting>
              <Setting title="Tracks at once" note="Downloads carry on with the app in the background.">
                <Choice name="Tracks downloaded at once" options={countChoices} value={settings.downloadsAtOnce} onChange={(downloadsAtOnce) => settings.change({ downloadsAtOnce })} />
              </Setting>
              <Setting
                last
                title="Update downloaded playlists"
                note="When a playlist changes on the server, its download follows: new tracks arrive and removed ones go. Checked when the app opens, on the connections above."
                aside={<Switch accessibilityLabel="Update downloaded playlists" value={settings.syncDownloads} onValueChange={(syncDownloads) => settings.change({ syncDownloads })} trackColor={track} />}
              />
            </Card>
          </View>

          <View>
            <SectionHeading title="Storage" />
            <Card style={{ paddingHorizontal: 14 }}>
              <Row label="Downloaded" value={`${count(downloads.filter((entry) => entry.state === "downloaded").length, "track")}, ${formatBytes(bytes)}`} />
              <Row label="Playlists" value={String(Object.keys(shelf?.playlists ?? {}).length)} />
              <Row label="Played tracks kept" value={`${count(kept.length, "track")}, ${formatBytes(kept.reduce((sum, entry) => sum + entry.bytes, 0))}`} />
              <Row label="Cache, with played tracks" value={formatBytes(cache)} />
              <Row label={`Free on this ${device}`} value={formatBytes(Paths.availableDiskSpace)} last />
            </Card>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm, marginTop: space.md }}>
              <Key
                label="Clear cache"
                onPress={() => {
                  // Cover art and played tracks come back as they are next needed. The track playing is held open and stays.
                  forgetRecent();
                  void Promise.all([Image.clearDiskCache(), Image.clearMemoryCache()]).then(() => setCache(cacheBytes()));
                }}
              />
              {server && downloads.length ? (
                <Key
                  label="Remove downloads"
                  onPress={() =>
                    Alert.alert("Remove all downloads?", `Everything downloaded from ${server.name} is removed from this ${device}. It still plays when there is a connection.`, [
                      { text: "Cancel", style: "cancel" },
                      { text: "Remove", style: "destructive", onPress: () => useDownloads.getState().removeAll(server.id) },
                    ])
                  }
                />
              ) : null}
            </View>
            <View style={{ marginTop: space.sm }}>
              <Note>{`Downloads are stored encrypted for this ${device}, with a key it agreed with the server. Away from this app they are not audio.`}</Note>
            </View>
          </View>

          <View>
            <SectionHeading title="Look" />
            <Card style={{ paddingHorizontal: 14 }}>
              <Setting title="Appearance" note={`Auto follows the ${device}: day by day, night by night.`}>
                <Choice name="Appearance" options={appearanceChoices} value={settings.appearance} onChange={(appearance) => settings.change({ appearance })} />
              </Setting>
              <Setting last title="Colour" note="The band on title strips, the Play key and switches.">
                <View accessibilityRole="radiogroup" accessibilityLabel="Colour" style={{ flexDirection: "row", gap: 10 }}>
                  {accentNames.map((name) => (
                    <Pressable
                      key={name}
                      accessibilityRole="radio"
                      accessibilityLabel={name}
                      accessibilityState={{ checked: settings.accent === name }}
                      hitSlop={4}
                      onPress={() => settings.change({ accent: name })}
                      style={{ width: 40, height: 40, borderRadius: 6, backgroundColor: accents[name].band, borderBottomWidth: 3, borderBottomColor: accents[name].bandDown, alignItems: "center", justifyContent: "center" }}
                    >
                      {settings.accent === name ? <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: ink }} /> : null}
                    </Pressable>
                  ))}
                </View>
              </Setting>
            </Card>
          </View>

          <View>
            <SectionHeading title="iCloud" />
            <Card style={{ paddingHorizontal: 14 }}>
              <Setting
                last
                title="Sync settings with iCloud"
                note={hasCloud ? "The choices above follow you to your other devices. Music, downloads and sign-ins stay on each device." : cloudBuiltIn ? `Sign in to iCloud on this ${device} to use this.` : "This copy of the app was built without iCloud."}
                aside={<Switch accessibilityLabel="Sync settings with iCloud" disabled={!hasCloud} value={hasCloud && settings.cloudSync} onValueChange={settings.setCloudSync} trackColor={track} />}
              />
            </Card>
          </View>

          <View>
            <SectionHeading title="About" />
            <Card style={{ paddingHorizontal: 14 }}>
              <Row label="Version" value={Constants.expoConfig?.version ?? "Unknown"} last />
            </Card>
          </View>
        </View>
      </Animated.ScrollView>
    </Screen>
  );
}

import { useEffect } from "react";
import { BigShouldersDisplay_700Bold, BigShouldersDisplay_800ExtraBold } from "@expo-google-fonts/big-shoulders-display";
import { Jost_400Regular, Jost_500Medium, Jost_600SemiBold } from "@expo-google-fonts/jost";
import { useFonts } from "expo-font";
import { DarkTheme, Stack, ThemeProvider, useSegments, type NativeStackNavigationOptions } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { Appearance, AppState, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaInsetsContext, SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";

import { Caption, Console } from "@/components/console";
import { Deck } from "@/components/deck";
import { Ghost } from "@/components/drag";
import { liquidGlass } from "@/components/glass";
import { Rail } from "@/components/rail";
import { Side } from "@/components/side";
import { GlassWindow } from "@/components/window";
import { ServerProvider } from "@/lib/api";
import { watchCar } from "@/lib/car";
import { watchDecks } from "@/lib/decks";
import { useDownloads } from "@/lib/downloads";
import { useKeys } from "@/lib/keys";
import { useLayout } from "@/lib/layout";
import { watchNetwork } from "@/lib/network";
import { loadRecent } from "@/lib/recent";
import { usePlayer } from "@/lib/player";
import { useActiveServer, useServers } from "@/lib/servers";
import { useSettings } from "@/lib/settings";
import { glass, usePalette } from "@/lib/theme";

void SplashScreen.preventAutoHideAsync();

/**
 * The app's frame. It waits for the fonts and for the saved servers and
 * downloads, then shows the pages: a native stack, with the tabs at its foot
 * and an album, a playlist or the settings pushed over them, so going back is
 * the system's own swipe. The library is behind glass, which is dark at any
 * hour; the settings and servers are on the cabinet, which follows day and
 * night. `Frame` puts the deck with them. Everything inside talks to the
 * server in use; with none paired yet, the tabs send the person to add one.
 */
export default function RootLayout() {
  const palette = usePalette();
  const [fontsLoaded] = useFonts({ Jost_400Regular, Jost_500Medium, Jost_600SemiBold, BigShouldersDisplay_700Bold, BigShouldersDisplay_800ExtraBold });
  const ready = useServers((state) => state.ready);
  const server = useActiveServer();

  useEffect(() => {
    // Settings first: they say which connections downloads may use.
    useSettings.getState().load();
    watchNetwork();
    watchCar();
    useDownloads.getState().load();
    loadRecent();
    // What the server has that this phone should know about: changes to downloaded playlists, and a queue from another device.
    const sync = () => {
      void useDownloads.getState().sync();
      void usePlayer.getState().checkOffer();
    };
    void useServers
      .getState()
      .load()
      .then(() => {
        // The queue from last time, paused where it was.
        usePlayer.getState().restore();
        watchDecks();
        sync();
      });
    // And again each time the app is come back to.
    const returned = AppState.addEventListener("change", (state) => state === "active" && sync());
    return () => returned.remove();
  }, []);

  // A server just come to (added, or switched to) may hold a queue from another device.
  const serverId = server?.id;
  useEffect(() => {
    if (serverId) void usePlayer.getState().checkOffer();
  }, [serverId]);

  // Day or night as Settings has it: told to the system, so its own parts (the keyboard, alerts, glass) agree with ours.
  const appearance = useSettings((state) => state.appearance);
  useEffect(() => {
    Appearance.setColorScheme(appearance === "auto" ? "unspecified" : appearance === "night" ? "dark" : "light");
  }, [appearance]);
  useEffect(() => {
    if (fontsLoaded && ready) void SplashScreen.hideAsync();
  }, [fontsLoaded, ready]);
  if (!fontsLoaded || !ready) return null;

  // The navigator paints its own background, which shows at the corners of a page being swiped away: glass, as most pages are.
  const theme = { ...DarkTheme, colors: { ...DarkTheme.colors, background: glass, card: glass, text: palette.chrome, border: palette.line, primary: palette.chrome } };
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: glass }}>
      <SafeAreaProvider>
        <ThemeProvider value={theme}>
          {/* Keyed by server, so changing server starts with nothing remembered from the last one. */}
          {server ? (
            <ServerProvider key={server.id} server={server}>
              <Frame />
            </ServerProvider>
          ) : (
            <Frame />
          )}
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/** The system's bar over a page, with no ground and no title in its middle: `Screen` puts the islands on it. Before iOS 26, which has no glass to float them on, it lies on a blur. */
const bar: NativeStackNavigationOptions = {
  headerTransparent: true,
  headerBlurEffect: liquidGlass ? undefined : "systemThinMaterial",
  headerBackVisible: true,
  headerBackButtonDisplayMode: "minimal",
  // The name still goes to the system, for the menu a long press on Back opens.
  headerTitle: () => <View />,
};

/** Nothing of the pane is under the status bar or the home indicator: the cabinet round it keeps clear of them. */
const noInsets = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * The pages, and what stays put around them. On a phone, and in a window as
 * narrow as one, that is the deck, floating over them. Where there is room
 * (`useLayout`) they are set into the cabinet: the rail on their left, the
 * queue on their right and the console along the foot. The pages keep their
 * place in the tree either way, so turning an iPad or resizing its window
 * never starts them over.
 */
function Frame() {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const layout = useLayout();
  const isWide = useActiveServer() !== null && layout.isWide;
  const [section] = useSegments();
  useKeys();
  // Light on glass and on what covers the whole window; on the cabinet, whatever reads on it.
  const isOnCabinet = isWide ? section !== "now-playing" : section === "settings" || section === "servers";

  return (
    <>
      <StatusBar style={isOnCabinet && !palette.isNight ? "dark" : "light"} />
      <View style={{ flex: 1, flexDirection: "row", backgroundColor: isWide ? palette.cab : glass, paddingTop: isWide ? insets.top : 0 }}>
        {isWide ? <Rail /> : null}
        <GlassWindow key="pages" isSet={isWide} style={{ flex: 1, ...(isWide && { marginRight: 10, marginBottom: 10 }) }}>
          <SafeAreaInsetsContext.Provider value={isWide ? noInsets : insets}>
            <Stack screenOptions={{ ...bar, contentStyle: { backgroundColor: glass } }}>
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="album/[id]" />
              <Stack.Screen name="playlist/[id]" />
              <Stack.Screen name="playlist/[id]/edit" />
              <Stack.Screen name="playlist/new" options={{ presentation: "modal", headerShown: false }} />
              <Stack.Screen name="playlist/add" options={{ presentation: "modal", headerShown: false }} />
              <Stack.Screen name="now-playing" options={{ presentation: isWide ? "fullScreenModal" : "modal", headerShown: false }} />
              <Stack.Screen name="decks" options={{ presentation: "modal", headerShown: false }} />
              <Stack.Screen name="search" />
              <Stack.Screen name="most-played" />
              <Stack.Screen name="settings/index" />
              <Stack.Screen name="settings/quality" />
              <Stack.Screen name="servers/index" />
              <Stack.Screen name="servers/add" options={{ presentation: "modal", headerShown: false }} />
            </Stack>
          </SafeAreaInsetsContext.Provider>
        </GlassWindow>
        {isWide ? <Side /> : null}
      </View>
      {isWide ? (
        <>
          <Console />
          <Caption />
          <Ghost />
        </>
      ) : (
        <Deck />
      )}
    </>
  );
}

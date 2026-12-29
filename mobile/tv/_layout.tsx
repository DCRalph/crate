import { useEffect } from "react";
import { BigShouldersDisplay_700Bold, BigShouldersDisplay_800ExtraBold } from "@expo-google-fonts/big-shoulders-display";
import { Jost_400Regular, Jost_500Medium, Jost_600SemiBold } from "@expo-google-fonts/jost";
import { type NativeModule, requireOptionalNativeModule } from "expo";
import { useFonts } from "expo-font";
import { DarkTheme, SplashScreen, Stack, ThemeProvider } from "expo-router";
import { Appearance, AppState, StyleSheet, useTVEventHandler, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";

import { ServerProvider } from "@/lib/api";
import { watchDecks } from "@/lib/decks";
import { margin, useLayout, zoom } from "@/lib/layout.tv";
import { watchNetwork } from "@/lib/network";
import { usePlayer } from "@/lib/player";
import { loadRecent } from "@/lib/recent";
import { useActiveServer, useServers } from "@/lib/servers";
import { useSettings } from "@/lib/settings";
import { glass } from "@/lib/theme";

declare class Sharpness extends NativeModule {
  scale(by: number): Promise<void>;
}

void SplashScreen.preventAutoHideAsync();
// Text and drawings are made with the pixels they are seen at, not stretched to them.
void requireOptionalNativeModule<Sharpness>("Sharpness")?.scale(zoom);

const insets = { top: margin.y, right: margin.x, bottom: margin.y, left: margin.x };
const theme = { ...DarkTheme, colors: { ...DarkTheme.colors, background: glass, card: glass } };

/**
 * The Apple TV app's frame. It is the phone's app with fewer pages: the same
 * servers, player and parts, on routes of its own (`tv/`), for playing music
 * and nothing else. The whole of it is laid out as on an iPad and drawn
 * bigger (`layout.tv.ts`). The cabinet holds the library; signing in and Now
 * playing cover it.
 */
export default function RootLayout() {
  const [fontsLoaded] = useFonts({ Jost_400Regular, Jost_500Medium, Jost_600SemiBold, BigShouldersDisplay_700Bold, BigShouldersDisplay_800ExtraBold });
  const ready = useServers((state) => state.ready);
  const server = useActiveServer();
  const { width, height } = useLayout();

  useEffect(() => {
    useSettings.getState().load();
    watchNetwork();
    loadRecent();
    const sync = () => void usePlayer.getState().checkOffer();
    void useServers
      .getState()
      .load()
      .then(() => {
        // The queue from last time, paused where it was.
        usePlayer.getState().restore();
        // The person's phone sees the TV as another of their decks, and can work it.
        watchDecks();
        sync();
      });
    const returned = AppState.addEventListener("change", (state) => state === "active" && sync());
    return () => returned.remove();
  }, []);

  const serverId = server?.id;
  useEffect(() => {
    if (serverId) void usePlayer.getState().checkOffer();
  }, [serverId]);

  const appearance = useSettings((state) => state.appearance);
  useEffect(() => {
    Appearance.setColorScheme(appearance === "auto" ? "unspecified" : appearance === "night" ? "dark" : "light");
  }, [appearance]);
  useEffect(() => {
    if (fontsLoaded && ready) void SplashScreen.hideAsync();
  }, [fontsLoaded, ready]);
  // Play/Pause works from any page.
  useTVEventHandler(({ eventType }) => {
    if (eventType === "playPause") usePlayer.getState().toggle();
  });
  if (!fontsLoaded || !ready) return null;

  const pages = (
    <Stack screenOptions={{ headerShown: false, animation: "fade", contentStyle: { backgroundColor: glass } }}>
      <Stack.Screen name="(cabinet)" />
      <Stack.Screen name="now-playing" />
      <Stack.Screen name="servers/add" />
    </Stack>
  );
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: glass }}>
      <View style={[styles.window, { width, height }]}>
        <SafeAreaInsetsContext.Provider value={insets}>
          <ThemeProvider value={theme}>
            {/* Keyed by its token, which is new each time the TV is paired: changing server, or pairing with one again, starts with nothing remembered from before. */}
            {server ? (
              <ServerProvider key={server.token} server={server}>
                {pages}
              </ServerProvider>
            ) : (
              pages
            )}
          </ThemeProvider>
        </SafeAreaInsetsContext.Provider>
      </View>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  window: { position: "absolute", top: 0, left: 0, transformOrigin: "top left", transform: [{ scale: zoom }] },
});

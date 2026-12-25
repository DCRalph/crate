import { type ComponentRef, useEffect, useRef, useState } from "react";
import { Redirect, Stack, useIsFocused, usePathname, useRouter } from "expo-router";
import { BackHandler, StyleSheet, TVEventControl, TVFocusGuideView, View } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";

import { Console } from "@/components/tv/console";
import { Rail } from "@/components/tv/rail";
import { GlassWindow } from "@/components/window";
import { glassGap, margin } from "@/lib/layout.tv";
import { useActiveServer } from "@/lib/servers";
import { glass, usePalette } from "@/lib/theme";

/** Nothing of the window is near the screen's edges: the cabinet round it keeps clear of them. */
const noInsets = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * What Back does on a page opened from the rail, which has none behind it to
 * go to: it takes the remote to the rail. From there the key is the system's
 * again, and leaves the app.
 */
function useBackToRail(isInRail: boolean) {
  const rail = useRef<ComponentRef<typeof TVFocusGuideView>>(null);
  const router = useRouter();
  const isFocused = useIsFocused();
  usePathname(); // Looked at again as the page changes.
  const isAtFront = isFocused && !isInRail && !router.canDismiss();
  useEffect(() => {
    if (!isAtFront) return;
    TVEventControl.enableTVMenuKey();
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      rail.current?.requestTVFocus();
      return true;
    });
    return () => {
      TVEventControl.disableTVMenuKey();
      back.remove();
    };
  }, [isAtFront]);
  return rail;
}

/** The cabinet, as an iPad has it: the rail, the page in its window of glass, and the console along the foot. */
export default function Cabinet() {
  const palette = usePalette();
  const server = useActiveServer();
  const [isInRail, setInRail] = useState(true);
  const rail = useBackToRail(isInRail);
  if (!server) return <Redirect href="/servers/add" />;
  return (
    <View style={{ flex: 1, backgroundColor: palette.cab }}>
      <View style={styles.above}>
        <Rail ref={rail} onRemote={setInRail} />
        <GlassWindow style={{ flex: 1 }}>
          <SafeAreaInsetsContext.Provider value={noInsets}>
            <TVFocusGuideView autoFocus style={{ flex: 1 }}>
              <Stack screenOptions={{ headerShown: false, animation: "fade", contentStyle: { backgroundColor: glass } }} />
            </TVFocusGuideView>
          </SafeAreaInsetsContext.Provider>
        </GlassWindow>
      </View>
      <Console />
    </View>
  );
}

const styles = StyleSheet.create({
  above: { flex: 1, flexDirection: "row", gap: glassGap, paddingHorizontal: margin.x, paddingTop: margin.y, paddingBottom: 12 },
});

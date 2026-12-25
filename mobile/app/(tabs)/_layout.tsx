import { Redirect, Tabs } from "expo-router";
import { useEffect, useState } from "react";
import { Easing } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { TabBar } from "@/components/tab-bar";
import { useActiveServer } from "@/lib/servers";
import { glass } from "@/lib/theme";

export const unstable_settings = { anchor: "index" };

/** A page slides and fades past the last one towards the tab it is under, in step with the pill (`TabBar`) and the bar above. */
const transitionSpec = { animation: "timing", config: { duration: 280, easing: Easing.out(Easing.cubic) } } as const;

/**
 * The library's four pages, under the floating glass tabs (`TabBar`). An
 * album or a playlist is pushed over these from the root stack. With no server
 * paired there is nothing to show, and the person is sent to add one.
 *
 * The pages not open yet are made once the first is up and the phone is idle,
 * so going to one for the first time has something to slide in.
 */
export default function TabsLayout() {
  const server = useActiveServer();
  const isStill = useReducedMotion();
  const [isLazy, setLazy] = useState(true);
  useEffect(() => {
    const idle = requestIdleCallback(() => setLazy(false));
    return () => cancelIdleCallback(idle);
  }, []);
  if (!server) return <Redirect href="/servers/add" />;
  return (
    <Tabs tabBar={(props) => <TabBar {...props} />} screenOptions={{ headerShown: false, lazy: isLazy, sceneStyle: { backgroundColor: glass }, animation: isStill ? "fade" : "shift", transitionSpec }}>
      <Tabs.Screen name="index" options={{ title: "Home" }} />
      <Tabs.Screen name="albums" options={{ title: "Albums" }} />
      <Tabs.Screen name="playlists" options={{ title: "Playlists" }} />
      <Tabs.Screen name="downloads" options={{ title: "Downloads" }} />
    </Tabs>
  );
}

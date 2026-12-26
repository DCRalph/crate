import { readFileSync } from "node:fs";

import type { ExpoConfig } from "expo/config";

// The version, from one place: package.json.
const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

// iCloud for settings needs a signing profile that carries the capability, which a free
// Apple account can't have. `ICLOUD=0` builds without it, and the app then says it has none.
const icloud = process.env.ICLOUD !== "0";
// `CARPLAY=1` makes Crate a CarPlay audio app (`plugins/with-carplay.js`). A phone build with it signs only once Apple has granted the entitlement.
const carplay = process.env.CARPLAY === "1";
// `EXPO_TV=1` makes the Apple TV app: the same project with pages of its own (`tv/`), and `*.tv.tsx` in place of a part that a TV has another of (`metro.config.js`).
const tv = process.env.EXPO_TV === "1";

// The TV's icon is in two layers, which come apart a little as the remote moves over it.
const layers = (name: string) => ({ front: `./assets/tv/${name}-front.png`, back: `./assets/tv/${name}-back.png` });
const tvImages = {
  iconLayers: layers("icon"),
  iconSmallLayers: layers("small"),
  iconSmall2xLayers: layers("small-2x"),
  topShelf: "./assets/tv/shelf.png",
  topShelf2x: "./assets/tv/shelf-2x.png",
  topShelfWide: "./assets/tv/shelf-wide.png",
  topShelfWide2x: "./assets/tv/shelf-wide-2x.png",
};

/**
 * Crate for iPhone, iPad and Apple TV. It talks to servers people run themselves, usually at home
 * and often by a plain address on the local network, so it is allowed to make
 * plain-http connections. Audio it keeps is sealed by the server either way
 * (see `src/lib/sealed.ts`).
 */
const config: ExpoConfig = {
  name: "Crate",
  slug: "crate",
  version: pkg.version,
  // An iPhone's. An iPad turns every way (`infoPlist`).
  orientation: "portrait",
  scheme: "crate",
  userInterfaceStyle: "automatic",
  icon: "./assets/icon.png",
  ios: {
    bundleIdentifier: "io.wmgx.crate",
    supportsTablet: true,
    // The settings a person chooses can follow them through iCloud (`modules/cloud-settings`). Music never does.
    entitlements: icloud ? { "com.apple.developer.ubiquity-kvstore-identifier": "$(TeamIdentifierPrefix)$(CFBundleIdentifier)" } : {},
    infoPlist: {
      "UISupportedInterfaceOrientations~ipad": ["UIInterfaceOrientationPortrait", "UIInterfaceOrientationPortraitUpsideDown", "UIInterfaceOrientationLandscapeLeft", "UIInterfaceOrientationLandscapeRight"],
      // Each screen says what its status bar is like. Asking the app for it does nothing any more.
      UIViewControllerBasedStatusBarAppearance: true,
      NSAppTransportSecurity: { NSAllowsArbitraryLoads: true },
      NSLocalNetworkUsageDescription: "Crate connects to music servers on your network.",
      // Only the encryption that comes with the operating system.
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  plugins: [
    ["expo-router", { root: tv ? "tv" : "app" }],
    "expo-secure-store",
    "expo-asset",
    "expo-font",
    // Music carries on with the screen locked. The app never records.
    ["expo-audio", { enableBackgroundPlayback: true, microphonePermission: false }],
    ["expo-splash-screen", { backgroundColor: "#0e2b2f", image: "./assets/splash.png", imageWidth: 180 }],
    // Before the scene plugin in this list, so that it runs after it and builds the car's scene on the phone's.
    ...(carplay ? ["./plugins/with-carplay"] : []),
    // A TV has no menus to put shortcuts in.
    ...(tv ? [] : ["./plugins/with-keys"]),
    // iOS 27 kills an app at launch that doesn't start from a scene, and this Expo's template doesn't yet. Goes with SDK 58.
    "./plugins/with-scene-lifecycle",
    ["@react-native-tvos/config-tv", { isTV: tv, appleTVImages: tvImages }],
  ],
  // The TV's pages have names the phone's have too, so the phone's list of routes does for both.
  experiments: { typedRoutes: !tv },
  extra: { icloud, carplay },
};

export default config;

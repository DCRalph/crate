import { Asset } from "expo-asset";
import { Jost_400Regular } from "@expo-google-fonts/jost/400Regular";
import { Jost_600SemiBold } from "@expo-google-fonts/jost/600SemiBold";

// The file by itself: this package has no way to take one weight without all nine.
const faces = [
  { family: "Jost", weight: "400", file: Jost_400Regular },
  { family: "Jost", weight: "600", file: Jost_600SemiBold },
  { family: "Big Shoulders Display", weight: "700", file: require("@expo-google-fonts/big-shoulders-display/BigShouldersDisplay_700Bold.ttf") as number },
];

/** Loads the app's letters into the page of a DOM component, which doesn't have the ones the app itself loaded. It is the system's without them. */
export const loadFonts = () =>
  Promise.all(
    faces.map(async ({ family, weight, file }) => {
      document.fonts.add(await new FontFace(family, `url("${Asset.fromModule(file).uri}")`, { weight }).load());
    }),
  );

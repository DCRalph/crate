import { ActivityIndicator, View } from "react-native";

import { deck, space } from "@/lib/theme";
import { Note } from "../ui";

/** What a page shows until the server has answered, or what the server said was wrong. */
export function Waiting({ error }: { error?: string }) {
  return <View style={{ flex: 1, padding: space.xl, justifyContent: error ? "flex-start" : "center" }}>{error ? <Note>{error}</Note> : <ActivityIndicator color={deck.chrome2} />}</View>;
}

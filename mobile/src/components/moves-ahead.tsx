import { StyleSheet, Text, View } from "react-native";

import type { MoveAhead } from "~/lib/automix/moment";
import { deck, font, lamp } from "@/lib/theme";

/** What a mix does next, soonest first, two to a row: in how many beats, what, and to which of its two tracks. What is being done now is lit. */
export function MovesAhead({ moves, titles }: { moves: MoveAhead[]; titles: Record<MoveAhead["deck"], string> }) {
  return (
    <View accessibilityLabel="Coming up in the mix" style={styles.list}>
      {moves.map((move) => (
        <View key={move.key} accessible accessibilityLabel={`${move.label}, ${titles[move.deck]}, ${move.unit ? `in ${move.when} ${move.unit}` : move.when}`} style={styles.move}>
          <View style={styles.when}>
            <Text style={[styles.number, move.when === "Now" && { color: lamp }]}>{move.when}</Text>
            {move.unit ? <Text style={styles.unit}>{move.unit}</Text> : null}
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={styles.what}>
              {move.label}
            </Text>
            <Text numberOfLines={1} style={styles.track}>
              {titles[move.deck]}
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { flexDirection: "row", flexWrap: "wrap", rowGap: 6 },
  move: { width: "50%", flexDirection: "row", alignItems: "center", gap: 8, paddingRight: 8 },
  when: { width: 34, alignItems: "flex-end" },
  number: { fontFamily: font.num, fontSize: 18, lineHeight: 20, color: deck.chrome },
  unit: { fontFamily: font.body, fontSize: 9.5, lineHeight: 11, color: deck.chrome2 },
  what: { fontFamily: font.medium, fontSize: 13, lineHeight: 16, color: deck.chrome },
  track: { fontFamily: font.body, fontSize: 11.5, lineHeight: 14, color: deck.chrome2 },
});

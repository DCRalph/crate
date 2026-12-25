import type { ReactNode } from "react";
import { Text, View } from "react-native";

import { crossfades, keptCounts } from "@/lib/settings";
import { font, ink, ink2, usePalette } from "@/lib/theme";
import { Note } from "./ui";

// What the settings of the phone and the TV are both made of.

export const keptChoices = keptCounts.map((value) => ({ value, label: value ? String(value) : "Off" }));
export const crossfadeChoices = crossfades.map((value) => ({ value, label: value ? `${value} s` : "Off" }));
export const normaliseChoices = [
  { value: "off", label: "Off" },
  { value: "track", label: "Each track" },
  { value: "album", label: "Each album" },
] as const;

/** A fact on a card: what it is, and what it comes to. */
export function Row({ label: text, value, last = false }: { label: string; value: string; last?: boolean }) {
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

/** One setting on a card: its name, a line about it, and its control. A switch sits beside them (`aside`); anything wider goes under. */
export function Setting({ title, note, aside, children, last = false }: { title: string; note?: string; aside?: ReactNode; children?: ReactNode; last?: boolean }) {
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

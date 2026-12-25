import { useRef } from "react";
import { StyleSheet, Text, TextInput } from "react-native";

import { Press } from "./press";
import type { InputProps } from "./input";

/**
 * A field on a TV: a thing to press that shows what has been typed, and opens
 * the system's keyboard, which covers the screen. The system's own field,
 * a white pill whatever it is told, is kept out of sight behind it.
 */
export function Input({ box, text, value, placeholder, placeholderTextColor, secureTextEntry, accessibilityLabel, autoFocus: _autoFocus, ref: _ref, ...props }: InputProps) {
  const field = useRef<TextInput>(null);
  return (
    <Press inset frame={typeof text.color === "string" ? text.color : undefined} accessibilityLabel={accessibilityLabel} onPress={() => field.current?.focus()} style={[box, styles.box]}>
      <Text numberOfLines={1} style={[text, value ? null : { color: placeholderTextColor }]}>
        {value ? (secureTextEntry ? "•".repeat(value.length) : value) : placeholder}
      </Text>
      <TextInput {...props} ref={field} value={value} placeholder={placeholder} secureTextEntry={secureTextEntry} focusable={false} style={styles.field} />
    </Press>
  );
}

const styles = StyleSheet.create({
  box: { justifyContent: "center" },
  field: { position: "absolute", width: 1, height: 1, opacity: 0 },
});

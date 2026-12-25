import type { Ref } from "react";
import { TextInput, type TextInputProps, type TextStyle, type ViewStyle } from "react-native";

export type InputProps = Omit<TextInputProps, "style" | "value"> & {
  value: string;
  ref?: Ref<TextInput>;
  /** The field itself, and the writing in it: apart because a TV draws them as two things. */
  box: ViewStyle & TextStyle;
  text: TextStyle;
};

/** A field to type in. A TV has its own (`input.tv.tsx`), as the system's looks nothing like ours there. */
export function Input({ box, text, ...props }: InputProps) {
  return <TextInput {...props} style={[box, text]} />;
}

import type { Ref } from "react";
import { Pressable, type PressableProps, type StyleProp, type View, type ViewStyle } from "react-native";

export type PressProps = Omit<PressableProps, "style"> & {
  ref?: Ref<View>;
  style?: StyleProp<ViewStyle> | ((state: { pressed: boolean }) => StyleProp<ViewStyle>);
  /**
   * On a TV, how it shows that the remote is on it: a frame round it in this
   * colour (ivory if not said), `inset` for one that is in a row with others
   * and has no room for it outside.
   */
  frame?: string;
  inset?: boolean;
};

/** Something to press that the phone, the iPad and the TV all have. On a TV (`press.tv.tsx`) it is what the remote moves between. */
export function Press({ frame: _frame, inset: _inset, ...props }: PressProps) {
  return <Pressable {...props} />;
}

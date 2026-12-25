import type { ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { shapes, type CoverOf, type Lighting } from "@/lib/halo";
import { glass, lamp, radius } from "@/lib/theme";
import { Halo } from "./light";
import { Cover } from "./ui";

/**
 * A cover on the glass with its light behind it, as the website's `glow`.
 * `lit` is the one that is playing: an amber ring and more light
 * (`glow-lit`). `children` go under the cover inside the same edge: a tile's
 * title strip. A tile's light is not here but under its whole row (`RowLight`).
 */
export function LitCover({ cover, lit = false, at, children, style }: { cover: CoverOf; lit?: boolean; at: Lighting; children?: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={style}>
      {at === "tile" ? null : <Halo cover={cover} at={at} />}
      <View style={[styles.face, lit && styles.lit]}>
        <View style={styles.clip}>
          <Cover type={cover.type} id={cover.id} version={cover.version} size={shapes[at].size} />
          {children}
        </View>
        {/* A hairline of light round the edge, or the amber ring on the one playing. */}
        <View pointerEvents="none" style={[styles.edge, lit && styles.ring]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  face: { borderRadius: radius.sm, backgroundColor: glass },
  lit: { shadowColor: lamp, shadowOpacity: 0.7, shadowRadius: 10, shadowOffset: { width: 0, height: 0 } },
  clip: { borderRadius: radius.sm, overflow: "hidden" },
  edge: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, borderRadius: radius.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.12)" },
  ring: { borderWidth: 2, borderColor: lamp },
});

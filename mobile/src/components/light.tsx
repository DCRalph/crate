import { Image } from "expo-image";
import { View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";

import { shapes, useHalo, type CoverOf, type Lighting } from "@/lib/halo";
import { space } from "@/lib/theme";

/**
 * The stops of light tapering as light does: strong at its source, then a
 * long quiet tail with no edge to it. `colour` is "r, g, b".
 */
export const falloff = (colour: string, strength: number, power = 2.2) =>
  Array.from({ length: 15 }, (_, step) => `rgba(${colour}, ${(strength * (1 - step / 14) ** power).toFixed(4)}) ${((step / 14) * 100).toFixed(1)}%`).join(", ");

/** The light a cover throws on the glass, in its own colours: out past every edge of the box it is put in, and square as the cover is. Still, and under the cover. */
export function Halo({ cover, at }: { cover: CoverOf; at: Lighting }) {
  const halo = useHalo(cover, at);
  const reach = `${-shapes[at].margin * 100}%` as const;
  // Percentages of the box each way, so the light follows a tile's title strip too.
  return halo ? <Image source={halo} contentFit="fill" transition={250} pointerEvents="none" style={{ position: "absolute", left: reach, right: reach, top: reach, bottom: reach }} /> : null;
}

/**
 * The light of a whole row of tiles. It goes first in the row's first tile, so
 * that it is under all of them: a tile that threw its own would throw it over
 * the face of the one before. The tiles are as wide as each other, `space.md`
 * apart. `below` lights the next row down instead, `space.xl` under this one:
 * where rows are that close, each is given the light of the one after it, for
 * the same reason.
 */
export function RowLight({ covers, below = false }: { covers: CoverOf[]; below?: boolean }) {
  return covers.map((cover, index) => (
    <View key={`${cover.type}${cover.id}`} pointerEvents="none" style={{ position: "absolute", top: below ? "100%" : 0, marginTop: below ? space.xl : 0, height: "100%", width: "100%", left: `${index * 100}%`, marginLeft: index * space.md }}>
      <Halo cover={cover} at="tile" />
    </View>
  ));
}

/** A pool of light on the glass, `x` and `y` its middle and `rx` and `ry` how far it reaches. */
export function Pool({ colour, x, y, rx, ry, strength }: { colour: string; x: number; y: number; rx: number; ry: number; strength: number }) {
  return (
    <Animated.View
      // Another view for another light: one fades out as the next comes in, and a gradient is not redrawn when its box changes size.
      key={[colour, x, y, rx, ry].join()}
      entering={FadeIn.duration(400)}
      exiting={FadeOut.duration(400)}
      pointerEvents="none"
      style={{ position: "absolute", left: x - rx, top: y - ry, width: rx * 2, height: ry * 2, experimental_backgroundImage: `radial-gradient(ellipse closest-side at 50% 50%, ${falloff(colour, strength)})` }}
    />
  );
}

/** The glass round a big cover taking its strongest colour. Nothing for a cover with hardly any colour in it. */
export function CoverPool({ cover, at, ...pool }: { cover: CoverOf; at: Lighting } & Omit<Parameters<typeof Pool>[0], "colour">) {
  const colour = useHalo(cover, at)?.colour;
  return colour ? <Pool colour={colour} {...pool} /> : null;
}

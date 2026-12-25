import { useEffect, useState } from "react";
import { NativeModule, requireOptionalNativeModule, type SharedRefType } from "expo";
import { Image, type ImageRef } from "expo-image";

import { coverSource } from "./media";
import { useActiveServer } from "./servers";

/**
 * The light covers throw. The native side (`modules/halo`) blurs a cover out
 * past its own edges into a small picture, once, and finds its strongest
 * colour; drawing it is then only drawing a picture.
 */
type Shape = { blur: number; grow: number; near: number; margin: number };
type Halo = SharedRefType<"image"> & { colour: string | null };
declare class HaloModule extends NativeModule {
  make(cover: ImageRef, shape: Shape): Promise<Halo>;
}
const native = requireOptionalNativeModule<HaloModule>("Halo");

export type CoverOf = { type: "album" | "playlist"; id: number; version?: string };

/**
 * How a cover is lit where it is shown, and how big a picture is asked for
 * there. The lengths are shares of its width, so a small cover's light
 * reaches further for its size than a big one's. `margin` is where the light
 * has run out.
 */
export const shapes = {
  tile: { size: 400, blur: 0.123, grow: 0.05, near: 0.043, margin: 0.42 },
  page: { size: 400, blur: 0.2, grow: 0.09, near: 0.06, margin: 0.68 },
  player: { size: 800, blur: 0.094, grow: 0.044, near: 0.028, margin: 0.33 },
} as const satisfies Record<string, Shape & { size: number }>;
export type Lighting = keyof typeof shapes;

/** The halos made lately, the oldest first. A cover back on screen is lit at once. */
const made = new Map<string, Promise<Halo>>();
const keep = 160;

/** The halo of a cover, once there is one. Null until then, without a server, and where the native side is missing. */
export function useHalo({ type, id, version }: CoverOf, at: Lighting): Halo | null {
  const server = useActiveServer();
  // The picture the cover itself shows, so it is only fetched once.
  const source = server && coverSource(server, type, id, shapes[at].size, version);
  const key = source ? `${at} ${source.uri}` : null;
  const [halo, setHalo] = useState<{ key: string; halo: Halo } | null>(null);

  useEffect(() => {
    if (!native || !source || !key) return;
    let isWanted = true;
    const { size: _, ...shape } = shapes[at];
    const making = made.get(key) ?? Image.loadAsync(source, { maxWidth: 192 }).then((cover) => native.make(cover, shape));
    made.delete(key);
    made.set(key, making);
    for (const oldest of made.keys()) {
      if (made.size <= keep) break;
      made.delete(oldest);
    }
    making.then(
      (halo) => isWanted && setHalo({ key, halo }),
      // Tried again the next time the cover is shown.
      () => made.get(key) === making && made.delete(key),
    );
    return () => {
      isWanted = false;
    };
    // `key` stands for the source, which is a new object every time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return halo && halo.key === key ? halo.halo : null;
}

"use client";

import { useState, type ComponentProps } from "react";

import { lightOf, shapes, type Light, type Lighting } from "~/lib/halo";
import { cn } from "~/lib/utils";
import { Cover } from "./cover";

/**
 * The light a cover throws on the glass, in its own colours: out past every
 * edge of the box it is put in, and square as the cover is. It is under
 * everything else on the page (which is `isolate`), so no cover is lit over.
 */
export function Halo({ light, at }: { light: Light | null; at: Lighting }) {
  if (!light) return null;
  const reach = `${-shapes[at].margin * 100}%`;
  const across = `${(1 + shapes[at].margin * 2) * 100}%`;
  return (
    // A picture made in the browser. Percentages of the box each way, so the light follows a tile's title strip too.
    // eslint-disable-next-line @next/next/no-img-element
    <img key={light.halo} src={light.halo} alt="" className="animate-arrive pointer-events-none absolute -z-10 max-w-none" style={{ left: reach, top: reach, width: across, height: across }} />
  );
}

/** Light tapering as light does: strong at its source, then a long quiet tail with no edge to it. */
const falloff = (colour: string) =>
  Array.from({ length: 15 }, (_, step) => `rgba(${colour}, ${(0.42 * (1 - step / 14) ** 2.2).toFixed(4)}) ${((step / 14) * 100).toFixed(1)}%`).join(", ");
/** How far the pool reaches, in widths of the cover. */
const pools = { page: { width: "670%", height: "590%" }, player: { width: "264%", height: "300%" } };

/**
 * A big cover with its light behind it: its halo, and the glass round it
 * taking its strongest colour. `lit` is the one that is playing, with the
 * amber ring. For a page's own cover (`page`) and Now playing's (`player`).
 */
export function LitCover({ at, lit, className, ...cover }: { at: keyof typeof pools; lit: boolean } & Omit<ComponentProps<typeof Cover>, "glow" | "onImage">) {
  const [light, setLight] = useState<Light | null>(null);
  return (
    <span className={cn("relative block", className)}>
      {light?.colour ? (
        <span
          key={light.colour}
          aria-hidden
          className="animate-arrive pointer-events-none absolute top-1/2 left-1/2 -z-10 -translate-1/2"
          style={{ ...pools[at], backgroundImage: `radial-gradient(closest-side, ${falloff(light.colour)})` }}
        />
      ) : null}
      <Halo light={light} at={at} />
      <Cover {...cover} glow={lit ? "lit" : true} onImage={(image) => setLight(lightOf([image], at))} className="w-full" />
    </span>
  );
}

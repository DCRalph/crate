"use client";

import { useState } from "react";
import { Disc3 } from "lucide-react";

import { colourOf } from "~/lib/halo";
import { cn } from "~/lib/utils";

/**
 * Square cover art for an album, artist, track or playlist. Shows a plain
 * tile until the image arrives, fades the image in, and keeps the tile when
 * there is no art. `imageClassName` styles the image itself (e.g. a hover zoom).
 *  - `glow` is a cover on glass, too small for a halo: a shadow of light in
 *    its own colour. "lit" is the cover of what is playing: amber ring and more light.
 *  - `onImage` hears when the picture is in, for what lights itself from it
 *    (`light.tsx`). The cover then throws no light of its own.
 */
export function Cover({
  type,
  id,
  size,
  version,
  seed,
  glow,
  onImage,
  className,
  imageClassName,
}: {
  type: "album" | "artist" | "track" | "playlist";
  id: number;
  /** Anything that changes when the picture does, so a changed cover is fetched again. */
  version?: string;
  /** For a playlist: one particular generated cover, to show it before it is chosen. */
  seed?: number;
  /** Pixels to request. Twice the displayed size keeps it sharp on dense screens. */
  size: number;
  glow?: boolean | "lit";
  onImage?: (image: HTMLImageElement) => void;
  className?: string;
  imageClassName?: string;
}) {
  const src = `/api/cover/${type}/${id}?size=${size}${seed === undefined ? "" : `&seed=${seed}`}${version ? `&v=${encodeURIComponent(version)}` : ""}`;
  // Tracked per source, so a cover that changes target starts hidden again.
  const [state, setState] = useState<{ src: string; status: "loaded" | "failed" } | null>(null);
  const status = state?.src === src ? state.status : "loading";
  const [art, setArt] = useState<string | null>(null);

  const loaded = (image: HTMLImageElement) => {
    setState({ src, status: "loaded" });
    if (onImage) onImage(image);
    else if (glow) setArt(colourOf(image));
  };

  return (
    <span
      className={cn(
        "bg-secondary text-foreground/20 relative grid aspect-square shrink-0 place-items-center overflow-hidden rounded-[3px] transition-shadow duration-300",
        glow === "lit" ? "glow-lit" : glow ? "glow" : null,
        className,
      )}
      style={glow && art ? ({ "--art": `rgb(${art})` } as React.CSSProperties) : undefined}
    >
      <Disc3 className="size-1/3" />
      {status === "failed" ? null : (
        // Served by our own resizing route behind the session cookie, so next/image would add nothing.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          // An image already in the browser's cache can finish before React attaches onLoad.
          ref={(image) => {
            if (image?.complete && image.naturalWidth > 0 && status === "loading") loaded(image);
          }}
          onLoad={(event) => loaded(event.currentTarget)}
          onError={() => setState({ src, status: "failed" })}
          className={cn(
            "absolute inset-0 size-full object-cover transition-[opacity,transform] duration-300 ease-(--ease-out-expo)",
            status === "loaded" ? "opacity-100" : "opacity-0",
            imageClassName,
          )}
        />
      )}
    </span>
  );
}

"use client";

import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";

import { lightOf, type Light } from "~/lib/halo";
import { cn } from "~/lib/utils";
import { Cover } from "./cover";
import { Halo } from "./light";

/** The grid tiles sit in: two across on a phone, up to six on a wide screen. */
export const tileGrid = "grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6";
/** One row of the grid: see `one-row` in globals.css. */
export const oneRow = "one-row";

type TileCover = { type: "album" | "playlist"; id: number; version?: string };

/**
 * One tile in a grid of albums or playlists: the cover, throwing its own
 * light on the glass, with its selection code on a plate in its corner, and
 * the title strip under it (the name on ivory, `band` on coral). The tile that is playing
 * (`lit`) has an amber ring and more light. `overlay` is what sits on the
 * cover (a play key, a pin), as siblings of the link since a button can't sit
 * inside an anchor. `cover` is a picture to load, or `mosaic` for a folder
 * made of up to four of the covers inside it, or `picture` for one drawn
 * already (a genre's label), or `drawn` for a face with no light to throw (a
 * decade's plate). Tiles arrive one after another (`index`), like pages being turned.
 */
export function Tile({
  href,
  cover,
  name,
  band,
  code,
  codeIcon,
  lit = false,
  overlay,
  index,
  className,
  ...data
}: {
  href: string;
  cover: TileCover | { mosaic: TileCover[] } | { picture: string } | { drawn: ReactNode };
  name: string;
  band: ReactNode;
  /** The tile's selection code ("B3"), on its plate and read out with its name. */
  code?: string;
  /** A sign on the plate before the code: a folder, Most played. */
  codeIcon?: ReactNode;
  lit?: boolean;
  overlay?: ReactNode;
  index: number;
  className?: string;
} & { [key: `data-${string}`]: string | number }) {
  const [light, setLight] = useState<Light | null>(null);
  /** A folder's covers that are in, by their place. It is lit once they all are. */
  const parts = useRef<HTMLImageElement[]>([]);
  return (
    <li
      {...data}
      className={cn("group relative min-w-0", className)}
    >
      <Halo light={light} at="tile" />
      {/* What rises is inside, so the light stays under every tile meanwhile. The first row or two stagger; anything later arrives together rather than keeping people waiting. */}
      <div className="animate-rise relative" style={{ animationDelay: `${Math.min(index % 60, 11) * 28}ms` }}>
        <Link
          href={href}
          className={cn(
            "focus-visible:ring-ring/60 block rounded-[3px] outline-none transition-shadow duration-300 focus-visible:ring-[3px]",
            lit ? "glow-lit" : "glow",
          )}
        >
          {"mosaic" in cover ? (
            <span className="bg-secondary grid aspect-square grid-cols-2 grid-rows-2 overflow-hidden rounded-t-[3px]">
              {cover.mosaic.map((part, place) => (
                <Cover
                  key={part.id}
                  {...part}
                  size={240}
                  onImage={(image) => {
                    parts.current[place] = image;
                    if (cover.mosaic.every((_, i) => parts.current[i])) setLight(lightOf(parts.current.slice(0, cover.mosaic.length), "tile"));
                  }}
                  className="size-full rounded-none"
                />
              ))}
            </span>
          ) : "picture" in cover ? (
            // Drawn on the server, not a file to resize.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={cover.picture}
              alt=""
              // It can be in before React attaches onLoad.
              ref={(image) => {
                if (image?.complete && image.naturalWidth > 0 && !light) setLight(lightOf([image], "tile"));
              }}
              onLoad={(event) => setLight(lightOf([event.currentTarget], "tile"))}
              className="block aspect-square w-full rounded-t-[3px]"
            />
          ) : "drawn" in cover ? (
            cover.drawn
          ) : (
            <Cover
              type={cover.type}
              id={cover.id}
              version={cover.version}
              size={400}
              onImage={(image) => setLight(lightOf([image], "tile"))}
              className="w-full rounded-b-none"
              imageClassName="group-hover:scale-[1.04]"
            />
          )}
          <span className="print block overflow-hidden rounded-b-[3px]">
            <span className="t-label block truncate px-2 text-[12.5px] leading-6">{name}</span>
            <span className="bg-brand block truncate px-2 text-xs leading-5 font-medium">{band || "\u00a0"}</span>
          </span>
          {code ? <span className="sr-only">, selection {code}</span> : null}
        </Link>
        {code || codeIcon ? (
          <span className={cn("plate pointer-events-none absolute top-1.5 left-1.5 gap-1", codeIcon && code && "flex", lit && "text-lamp")} aria-hidden>
            {codeIcon}
            {code}
          </span>
        ) : null}
        {overlay ? <div className="pointer-events-none absolute inset-x-0 top-0 aspect-square">{overlay}</div> : null}
      </div>
    </li>
  );
}

"use client";

import * as React from "react";
import * as SliderPrimitive from "@radix-ui/react-slider";

import { cn } from "~/lib/utils";

/**
 * A single-value slider. `tone="lamp"` fills in amber, for playback
 * progress. The plain one fills in the text colour. The thumb
 * appears on hover and focus, so a resting slider reads as a plain bar.
 */
function Slider({
  className,
  tone = "default",
  fetched,
  "aria-label": label,
  "aria-valuetext": valueText,
  ...props
}: React.ComponentProps<typeof SliderPrimitive.Root> & { tone?: "default" | "lamp"; /** How much of what it runs along is here, from 0 to 1, shaded under the fill. */ fetched?: number }) {
  return (
    <SliderPrimitive.Root
      data-slot="slider"
      className={cn(
        "group/slider relative flex h-4 w-full touch-none items-center select-none data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    >
      <SliderPrimitive.Track className="bg-secondary relative h-1 w-full grow overflow-hidden rounded-full">
        {fetched === undefined ? null : <span className="bg-foreground/25 absolute inset-y-0 left-0" style={{ width: `${fetched * 100}%` }} />}
        <SliderPrimitive.Range className={cn("absolute h-full", tone === "lamp" ? "bg-lamp" : "bg-foreground")} />
      </SliderPrimitive.Track>
      {/* The thumb is what a screen reader meets, so the name and the spoken value go on it rather than on the wrapper. */}
      <SliderPrimitive.Thumb aria-label={label} aria-valuetext={valueText} className="bg-foreground focus-visible:ring-ring/50 block size-3 rounded-full opacity-0 outline-none group-hover/slider:opacity-100 focus-visible:opacity-100 focus-visible:ring-[3px] pointer-coarse:opacity-100" />
    </SliderPrimitive.Root>
  );
}

export { Slider };

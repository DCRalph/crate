import type { UIEvent } from "react";

/**
 * How a scroller tells the bar over it that it has moved: `data-scrolled` is
 * "near" once anything is under the bar, and "far" once a page's own headline
 * is. Kept on the element and read in CSS, so scrolling draws nothing again.
 */
export function markScrolled({ currentTarget: scroller }: UIEvent<HTMLElement>) {
  const to = scroller.scrollTop > 140 ? "far" : scroller.scrollTop > 4 ? "near" : null;
  if (scroller.getAttribute("data-scrolled") === to) return;
  if (to) scroller.setAttribute("data-scrolled", to);
  else scroller.removeAttribute("data-scrolled");
}

/** Each a sheet of blur over the one below, reaching less far down, so the page goes out of focus little by little. */
const sheets = [
  { blur: 1, from: 60, to: 100 },
  { blur: 2, from: 42, to: 82 },
  { blur: 4, from: 24, to: 64 },
  { blur: 8, from: 0, to: 46 },
];

/**
 * The top edge of a page that scrolls under floating glass: it goes out of
 * focus as it nears the top, and a little darker. Nothing is there until it
 * has scrolled (`markScrolled`). Goes in a positioned box inside a
 * `group/page`, under the glass.
 */
export function ScrollEdge() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-24">
      {sheets.map(({ blur, from, to }) => (
        <div
          key={blur}
          className="absolute inset-0 opacity-0 transition-opacity duration-200 group-has-[[data-scrolled]]/page:opacity-100"
          // On each sheet and not on their box: a see-through box would leave them nothing behind it to blur.
          style={{ backdropFilter: `blur(${blur}px)`, WebkitBackdropFilter: `blur(${blur}px)`, maskImage: `linear-gradient(#000 ${from}%, transparent ${to}%)` }}
        />
      ))}
      <div className="absolute inset-0 bg-linear-to-b from-(--glass)/75 via-(--glass)/35 via-55% to-transparent opacity-0 transition-opacity duration-200 group-has-[[data-scrolled]]/page:opacity-100" />
    </div>
  );
}

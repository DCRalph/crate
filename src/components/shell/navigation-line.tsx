"use client";

import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { create } from "zustand";

import { LoadLine } from "~/components/ui/load-line";

/** Whether another page has been asked for and isn't here yet. */
const useLeaving = create<{ leaving: boolean }>()(() => ({ leaving: false }));

/** Called as the router sets off for `url` (`instrumentation-client.ts`). A link to the page already open goes nowhere. */
export function navigationStarted(url: string) {
  const to = new URL(url, location.href);
  if (to.pathname !== location.pathname || to.search !== location.search) useLeaving.setState({ leaving: true });
}

/** A line along the top of the glass while the next page is on its way, since the old one stays up until it arrives. */
export function NavigationLine() {
  const leaving = useLeaving((state) => state.leaving);
  const place = `${usePathname()}?${useSearchParams().toString()}`;
  useEffect(() => useLeaving.setState({ leaving: false }), [place]);
  return <LoadLine stage={leaving ? "asked" : null} className="inset-x-0 top-0 z-30 h-0.5" />;
}

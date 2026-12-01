import type { MetadataRoute } from "next";

import { site } from "~/lib/site";

/** So the website can be added to a phone's home screen and open full screen, like an app, on the cabinet's colours. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: site.name,
    short_name: site.name,
    start_url: "/home",
    display: "standalone",
    background_color: "#0e2b2f",
    theme_color: "#0e2b2f",
    icons: [
      { src: "/icon.svg", type: "image/svg+xml", sizes: "any" },
      { src: "/icon-512.png", type: "image/png", sizes: "512x512" },
    ],
  };
}

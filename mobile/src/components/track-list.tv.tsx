import type { ComponentProps } from "react";

import type { TrackList as Phone } from "./track-list";
import { Heading, useRows } from "./tv/track-table";
import { Card } from "./ui";

/** A short list of tracks among other things on a page, such as what a search found. One that is the page is a `TrackTable`. */
export function TrackList(props: ComponentProps<typeof Phone>) {
  const row = useRows(props);
  return (
    <Card>
      <Heading plays={!!props.plays} />
      {props.tracks.map(row)}
    </Card>
  );
}

import { useEffect, useRef, useState } from "react";
import { useIsFocused } from "expo-router";
import { Text, View } from "react-native";

import { runOf } from "@/lib/downloads";
import { count, formatBytes, formatLength } from "@/lib/format";
import { font, ink, ink2, usePalette } from "@/lib/theme";
import { Card, Lamp } from "./ui";

type Run = NonNullable<ReturnType<typeof runOf>>;

/** The share of a run, or of one track, that is here. Sizes are only about right until a track has arrived, so it isn't whole before then. */
export const shareOf = ({ bytes, size }: { bytes: number; size: number }) => (size ? Math.min(bytes / size, 0.99) : 0);
export const percent = (share: number) => `${Math.floor(share * 100)}%`;

/** Draws the page it is in again every second while `isOn` and the page is the one showing: how much has arrived is read as it is drawn. */
export function useEverySecond(isOn: boolean) {
  const [, setCount] = useState(0);
  const isShowing = useIsFocused();
  useEffect(() => {
    if (!isOn || !isShowing) return;
    const timer = setInterval(() => setCount((count) => count + 1), 1000);
    return () => clearInterval(timer);
  }, [isOn, isShowing]);
}

/** How fast a run is arriving, in bytes a second over the last quarter of a minute. Null until there is enough to go by. */
function useSpeed(bytes: number) {
  const latest = useRef(bytes);
  const [speed, setSpeed] = useState<number | null>(null);
  useEffect(() => {
    latest.current = bytes;
  }, [bytes]);
  useEffect(() => {
    const seen = [{ at: Date.now(), bytes: latest.current }];
    const timer = setInterval(() => {
      const now = { at: Date.now(), bytes: latest.current };
      seen.push(now);
      while (now.at - seen[0]!.at > 15_000 && seen.length > 2) seen.shift();
      const first = seen[0]!;
      if (seen.length > 3) setSpeed(Math.max(0, now.bytes - first.bytes) / ((now.at - first.at) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, []);
  return speed;
}

/** How far along something is, on print: a line that fills with ink. */
export function Bar({ share, name }: { share: number; name: string }) {
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={name} accessibilityValue={{ min: 0, max: 100, now: Math.floor(share * 100) }} style={{ height: 3, borderRadius: 2, backgroundColor: `${ink}26`, overflow: "hidden" }}>
      <View style={{ height: 3, borderRadius: 2, width: `${share * 100}%`, backgroundColor: ink }} />
    </View>
  );
}

/**
 * The run of downloads under way: how many tracks are here out of how many,
 * how much that is, how fast it comes and how long is left, then each track on
 * its way now. `held` is a run waiting for Wi-Fi.
 */
export function DownloadProgress({ run, held }: { run: Run; held: boolean }) {
  const palette = usePalette();
  const speed = useSpeed(run.bytes);
  const share = shareOf(run);
  const left = speed ? (run.size - run.bytes) / speed : null;
  const isMoving = run.arriving.length > 0;
  const facts = [
    run.size ? `${formatBytes(run.bytes)} of about ${formatBytes(run.size)}` : formatBytes(run.bytes),
    isMoving && speed ? `${(speed / 1_000_000).toFixed(1)} MB/s` : "",
    isMoving && left !== null ? (left < 60 ? "under a minute left" : `about ${formatLength(left)} left`) : "",
  ].filter(Boolean);

  return (
    <Card>
      <View style={{ padding: 12, gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 9 }}>
          <Lamp lit={isMoving} on="print" />
          <Text style={{ flex: 1, fontFamily: font.medium, fontSize: 15.5, color: ink }}>{held && !isMoving ? "Waiting for Wi-Fi" : run.isAgain ? "Downloading again" : "Downloading"}</Text>
          <Text style={{ fontFamily: font.num, fontSize: 20, color: ink }}>{percent(share)}</Text>
        </View>
        <Bar share={share} name="All downloads" />
        <View>
          <Text style={{ fontFamily: font.body, fontSize: 13, color: ink2, fontVariant: ["tabular-nums"] }}>{`${run.done.toLocaleString()} of ${count(run.total, "track")}`}</Text>
          <Text style={{ fontFamily: font.body, fontSize: 13, color: ink2, fontVariant: ["tabular-nums"] }}>{facts.join(", ")}</Text>
          {held ? <Text style={{ fontFamily: font.body, fontSize: 13, color: ink2 }}>Settings can allow mobile data.</Text> : null}
        </View>
      </View>
      {run.arriving.map(({ track, bytes, size }) => (
        <View key={track.id} style={{ paddingHorizontal: 12, paddingVertical: 8, gap: 6, borderTopWidth: 1, borderTopColor: palette.stripLine }}>
          <View style={{ flexDirection: "row", alignItems: "baseline", gap: 10 }}>
            <Text numberOfLines={1} style={{ flex: 1, fontFamily: font.body, fontSize: 13.5, color: ink2 }}>
              <Text style={{ fontFamily: font.medium, color: ink }}>{track.title}</Text>
              {`  ${track.artistName}`}
            </Text>
            {/* The server converts a track before it sends any of it. One that can't be reached is tried until it answers. */}
            <Text style={{ fontFamily: font.body, fontSize: 13, color: ink2, fontVariant: ["tabular-nums"] }}>{bytes ? percent(shareOf({ bytes, size })) : "Waiting for server"}</Text>
          </View>
          <Bar share={shareOf({ bytes, size })} name={track.title} />
        </View>
      ))}
    </Card>
  );
}

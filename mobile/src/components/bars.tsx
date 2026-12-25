import { memo, useMemo } from "react";
import Svg, { Path } from "react-native-svg";

/** A bar and the gap after it, in points: a bar one wide, then half a point of gap, as on the website. */
export const pitch = 1.5;

/** The bars as one path, about a centre line. */
export const Bars = memo(function Bars({ peaks, count, color, opacity }: { peaks: number[]; count: number; color: string; opacity: number }) {
  const path = useMemo(() => {
    let d = "";
    for (let bar = 0; bar < count; bar++) {
      const from = Math.floor((bar * peaks.length) / count);
      const to = Math.max(from + 1, Math.floor(((bar + 1) * peaks.length) / count));
      let peak = 0;
      for (let i = from; i < to; i++) peak = Math.max(peak, peaks[i] ?? 0);
      // Never nothing: silence is still a thin line.
      const height = Math.max(4, (peak / 255) * 100);
      d += `M${bar * pitch} ${(100 - height) / 2}h1v${height}h-1z`;
    }
    return d;
  }, [peaks, count]);
  return (
    <Svg width="100%" height="100%" viewBox={`0 0 ${count * pitch} 100`} preserveAspectRatio="none">
      <Path d={path} fill={color} opacity={opacity} />
    </Svg>
  );
});

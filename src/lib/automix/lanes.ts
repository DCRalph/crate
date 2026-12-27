import type { Bands } from "~/lib/bands";
import type { SectionType } from "~/lib/structure";
import type { Share } from "./heard";

/** Where now is, as a share of the width, and how many pixels a second of music takes: a narrow canvas has less room to look ahead in. */
export const viewOf = (width: number) => (width < 640 ? { now: 0.33, scale: 30 } : { now: 0.38, scale: 40 });

/** Heights in pixels: the strip of section names, the gap to it, and the ruler between the decks. */
const strip = 20;
const gap = 4;
const ruler = 24;
/** The room left over the tallest wave. */
const headroom = 8;
/** Mids and highs are drawn lower than the bass they are in front of, so that each can be seen. */
const nested = [1, 0.8, 0.5] as const;

/** A deck's track, for drawing. Everything in it is in seconds of the track, or beats counted from its first. */
export type LaneTrack = {
  bands: Bands | null;
  duration: number;
  beats: readonly number[];
  bars: ReadonlySet<number>;
  /** Beats a phrase starts on, where Automix can enter or leave. */
  phrases: ReadonlySet<number>;
  /** Neighbours of one kind are one section. */
  sections: readonly { beat: number; type: SectionType }[];
};

export type Lane = {
  track: LaneTrack;
  /** How far into the track now is, and how fast it moves through it. */
  at: number;
  speed: number;
  /** What the mixer lets through of it, by how many seconds into it (`heardAlong`). */
  heard: (seconds: number) => Share;
  /** Shown in place of the waveform until the track's start comes into sight. */
  waiting: string | null;
};

/** The mix the ruler counts to: which deck it leaves, and when it swaps and ends, in seconds of the track there. */
export type Ruled = { out: 0 | 1; swap: number; end: number; label: string };

export type LaneColours = Record<"text" | "muted" | "box" | "veil" | "ghost" | "bass" | "strip" | "stripOn" | "swap" | "ink" | "now", string> & {
  /** Each deck's own, to tell them apart. */
  decks: readonly [Record<"mid" | "high", string>, Record<"mid" | "high", string>];
  /** For words, and for the numbers on the ruler. */
  font: string;
  numbers: string;
};

/** Each deck's mids and highs: chrome for the first and seafoam for the second, to tell them apart. The bass is the same on both, as it changes hands. */
export const deckColours: LaneColours["decks"] = [
  { mid: "#a9bfbc", high: "#f4faf8" },
  { mid: "#4f978f", high: "#b5e6dd" },
];
/** What the mixer holds back of a track. */
export const ghostColour = "#17393e";

/**
 * Both decks on one ruler of beats, moving past now: the first deck's
 * waveform stands up from it and the second's hangs down, so that beats which
 * land together are seen to. A waveform is its bass, mids and highs, as tall
 * as the mixer will let them through when they are played. What it holds back
 * is a dark shape behind. The ruler counts beats to the swap, then to the end
 * of the mix. Each deck's sections are named along its outer edge. `step` is
 * the least a step along a waveform takes, in pixels.
 */
export function drawLanes(
  g: CanvasRenderingContext2D,
  { width, height, lanes, ruled, colours, step = 1.5 }: { width: number; height: number; lanes: readonly [Lane | null, Lane | null]; ruled: Ruled | null; colours: LaneColours; step?: number },
) {
  const { now: nowAt, scale } = viewOf(width);
  const now = Math.round(width * nowAt);
  const [top, bottom] = [strip + gap, height - strip - gap];
  const middle = height / 2;
  const tall = middle - ruler / 2 - top - headroom;
  /** Where a moment of a lane's track is, and the moment that is somewhere. */
  const x = ({ at, speed }: Lane, seconds: number) => now + ((seconds - at) / speed) * scale;
  const secondsAt = ({ at, speed }: Lane, pixels: number) => at + ((pixels - now) / scale) * speed;

  g.clearRect(0, 0, width, height);
  g.textBaseline = "middle";
  g.save();
  g.beginPath();
  g.roundRect(0, top, width, bottom - top, 6);
  g.clip();
  g.fillStyle = colours.box;
  g.fillRect(0, top, width, bottom - top);

  lanes.forEach((lane, slot) => {
    if (!lane) return;
    const { track, heard, waiting } = lane;
    const up = slot === 0 ? -1 : 1;
    const base = middle + up * (ruler / 2);
    const [from, to] = [secondsAt(lane, 0), secondsAt(lane, width)];

    g.fillStyle = colours.muted;
    eachBeat(track, from, to, (beat, seconds) => {
      if (!track.bars.has(beat)) return;
      g.globalAlpha = track.phrases.has(beat) ? 0.5 : 0.16;
      g.fillRect(x(lane, seconds), slot === 0 ? top : base, 1, base - top);
    });
    g.globalAlpha = 1;
    if (track.bands) drawWave(g, { bands: track.bands, perSecond: track.bands[1].length / track.duration, least: step / scale, from, to, x: (seconds) => x(lane, seconds), heard, base, tall: up * tall, colours: [colours.bass, colours.decks[slot]!.mid, colours.decks[slot]!.high], ghost: colours.ghost });

    if (waiting && x(lane, 0) > width) {
      g.fillStyle = colours.muted;
      g.letterSpacing = "0em";
      g.textAlign = "left";
      g.font = `400 14px ${colours.font}`;
      g.fillText(waiting, now + 16, (base + (slot === 0 ? top : bottom)) / 2, width - now - 24);
    }
  });

  // The ruler: each deck's beats along its own edge, and the count.
  g.fillStyle = colours.strip;
  g.fillRect(0, middle - ruler / 2, width, ruler);
  g.fillStyle = colours.muted;
  g.globalAlpha = 0.6;
  lanes.forEach((lane, slot) => {
    if (!lane) return;
    const { track } = lane;
    eachBeat(track, secondsAt(lane, 0), secondsAt(lane, width), (beat, seconds) => {
      const long = track.bars.has(beat) ? 7 : 4;
      g.fillRect(x(lane, seconds), slot === 0 ? middle - ruler / 2 : middle + ruler / 2 - long, 1, long);
    });
  });
  // What has been played.
  g.globalAlpha = 0.5;
  g.fillStyle = colours.veil;
  g.fillRect(0, top, now, bottom - top);
  g.globalAlpha = 1;

  const out = ruled && lanes[ruled.out];
  if (out) {
    const { track } = out;
    const [swapAt, endAt] = [x(out, ruled.swap), x(out, ruled.end)];
    const [swapBeat, endBeat] = [beatAt(track, ruled.swap), beatAt(track, ruled.end)];
    g.font = `600 11px ${colours.font}`;
    g.letterSpacing = "0.06em";
    const wide = g.measureText(ruled.label).width + 14;
    g.textAlign = "center";
    g.letterSpacing = "0em";
    g.font = `700 15px ${colours.numbers}`;
    eachBeat(track, secondsAt(out, 0), Math.min(secondsAt(out, width), ruled.end + 0.05), (beat, seconds) => {
      if (!track.bars.has(beat) && beat !== endBeat) return;
      const at = x(out, seconds);
      if (Math.abs(at - now) < 12 || Math.abs(at - swapAt) < wide / 2 + 10 || (beat !== endBeat && Math.abs(at - endAt) < 28)) return;
      g.fillStyle = at < now ? colours.muted : colours.text;
      g.fillText(beat < swapBeat ? `${swapBeat - beat}` : beat < endBeat ? `${endBeat - beat}` : "End", at, middle + 1);
    });
    if (swapAt > -wide && swapAt < width + wide) {
      g.fillStyle = colours.swap;
      g.fillRect(swapAt - 1, top, 2, bottom - top);
      g.beginPath();
      g.roundRect(swapAt - wide / 2, middle - ruler / 2, wide, ruler, 3);
      g.fill();
      g.fillStyle = colours.ink;
      g.font = `600 11px ${colours.font}`;
      g.letterSpacing = "0.06em";
      g.fillText(ruled.label, swapAt, middle + 1);
    }
  }
  // Now, lit, with a little light either side of it.
  g.fillStyle = colours.now;
  g.globalAlpha = 0.18;
  g.fillRect(now - 4, top, 8, bottom - top);
  g.globalAlpha = 1;
  g.fillRect(now - 1, top, 2, bottom - top);
  g.restore();

  g.textAlign = "left";
  g.letterSpacing = "0.06em";
  g.font = `600 11px ${colours.font}`;
  lanes.forEach((lane, slot) => {
    if (!lane) return;
    const { track, at } = lane;
    const y = slot === 0 ? 0 : height - strip;
    track.sections.forEach(({ beat, type }, i) => {
      const next = track.sections[i + 1];
      const [from, to] = [track.beats[beat] ?? 0, next ? (track.beats[next.beat] ?? track.duration) : track.duration];
      const left = Math.max(0, x(lane, from));
      const right = Math.min(width, x(lane, to)) - 1;
      if (right <= left) return;
      const isOn = from <= at && at < to;
      g.fillStyle = isOn ? colours.stripOn : colours.strip;
      g.beginPath();
      g.roundRect(left, y, right - left, strip, 3);
      g.fill();
      // The name of the one going by stays in sight.
      const name = type === "unknown" ? "" : type.replace("-", " ").toUpperCase();
      g.fillStyle = isOn ? colours.text : colours.muted;
      if (name && g.measureText(name).width + 14 < right - left) g.fillText(name, left + 7, y + strip / 2 + 1);
    });
  });
}

/** The first of a track's beats at or after a moment. */
function beatFrom({ beats }: LaneTrack, seconds: number) {
  let [low, high] = [0, beats.length];
  while (low < high) {
    const half = (low + high) >> 1;
    if (beats[half]! < seconds) low = half + 1;
    else high = half;
  }
  return low;
}
/** The beat nearest a moment. */
function beatAt(track: LaneTrack, seconds: number) {
  const next = beatFrom(track, seconds);
  return next > 0 && seconds - track.beats[next - 1]! < (track.beats[next] ?? Infinity) - seconds ? next - 1 : next;
}
function eachBeat(track: LaneTrack, from: number, to: number, each: (beat: number, seconds: number) => void) {
  for (let beat = beatFrom(track, from); beat < track.beats.length && track.beats[beat]! <= to; beat++) each(beat, track.beats[beat]!);
}

type Wave = { bands: Bands; perSecond: number; /** Seconds. */ least: number; from: number; to: number; x: (seconds: number) => number; heard: Lane["heard"]; base: number; tall: number; colours: readonly [string, string, string]; ghost: string };
/** One deck's bands standing on `base`, `tall` at the most (upwards when it is negative), over the shape of what isn't heard. */
function drawWave(g: CanvasRenderingContext2D, { bands, perSecond, least, from, to, x, heard, base, tall, colours, ghost }: Wave) {
  // A step always covers the same stretch of the track, so that the wave moves without shimmering.
  const group = Math.max(1, Math.ceil(least * perSecond));
  const first = Math.max(0, Math.floor((from * perSecond) / group) - 1);
  const last = Math.min(Math.ceil((to * perSecond) / group) + 1, Math.ceil(bands[1].length / group));
  if (last <= first) return;
  const places: number[] = [];
  /** How tall each band and the shape behind them is at each step, 0 to 1. */
  const heights: [number[], number[], number[], number[]] = [[], [], [], []];
  let isAllHeard = true;
  for (let i = first; i < last; i++) {
    const seconds = ((i + 0.5) * group) / perSecond;
    const share = heard(seconds);
    let whole = 0;
    bands.forEach((band, b) => {
      let peak = 0;
      for (let k = i * group; k < (i + 1) * group; k++) peak = Math.max(peak, band[k] ?? 0);
      const height = (peak / 255) * nested[b]!;
      whole = Math.max(whole, height);
      heights[b]!.push(Math.min(1, height * share[b]!));
      if (share[b]! < 1) isAllHeard = false;
    });
    heights[3].push(whole);
    places.push(x(seconds));
  }
  const shape = (tops: number[], colour: string) => {
    if (!tops.some((top) => top > 0.004)) return;
    g.fillStyle = colour;
    g.beginPath();
    g.moveTo(places[0]!, base);
    tops.forEach((top, i) => g.lineTo(places[i]!, base + top * tall));
    g.lineTo(places.at(-1)!, base);
    g.closePath();
    g.fill();
  };
  if (!isAllHeard) shape(heights[3], ghost);
  colours.forEach((colour, b) => shape(heights[b]!, colour));
}

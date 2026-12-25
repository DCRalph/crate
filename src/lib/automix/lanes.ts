import type { SectionType } from "~/lib/structure";

/** What is done to a track in a mix, for its lane: when, in seconds of the track itself, and what. */
export type LaneCue = { from: number; to: number; label: string };

/** Pixels a second of music is wide: about four bars either side of now for house on a laptop. */
export const scale = 35;
/** The least a bar of the waveform and the gap after it take, in pixels. */
const pitch = 2;
/** Heights in pixels: the strip of section names, the gap under it, and the gap between the decks. */
const strip = 20;
const under = 4;
const between = 14;
/** The blocks along the foot of a lane that say what is done to it when: how tall one is, and the least of the lane left to the waveform. A lane without the room goes without them. */
const block = 17;
const waveAtLeast = 70;

/** A deck's track, for drawing. Everything in it is in seconds of the track, or beats counted from its first. */
export type LaneTrack = {
  /** Loudness, 0 to 255, evenly along `duration`. */
  peaks: ArrayLike<number> | null;
  duration: number;
  beats: readonly number[];
  bars: ReadonlySet<number>;
  /** Beats a phrase starts on, where Automix can enter or leave. */
  phrases: ReadonlySet<number>;
  sections: readonly { beat: number; type: SectionType }[];
};

export type Lane = {
  track: LaneTrack;
  /** How far into the track the middle of the lane is, and how fast it moves through it. */
  at: number;
  speed: number;
  /** 0 to 1: a deck that can't be heard is drawn fainter. */
  level: number;
  /** Shown in place of the waveform until the track's start comes into sight. */
  waiting: string | null;
  cues: readonly LaneCue[];
};

export type LaneColours = Record<"text" | "muted" | "box" | "strip" | "swap" | "ink" | "now" | "print", string> & { waves: [string, string]; font: string };

/** Seconds a block's name may need past its end, so that the next one on its row doesn't cover it. */
const nameSeconds = 4;

/** Puts moves that overlap on rows of their own. */
function rowsOf(cues: readonly LaneCue[]) {
  const ends: number[] = [];
  const placed = cues.map((cue) => {
    const free = ends.findIndex((end) => end <= cue.from);
    const row = free < 0 ? ends.length : free;
    ends[row] = Math.max(cue.to, cue.from + nameSeconds);
    return { cue, row };
  });
  return { placed, count: ends.length };
}

/**
 * Both decks one over the other, moving past the line in the middle, which is
 * now. Each has its sections named along the top, and its waveform over its
 * beats: a tick for a beat, a line for a bar, a brighter one where a phrase
 * starts. Along its foot is what a mix does to it, each a block as long as it
 * takes, lit while it is being done. `swap` is how many seconds off the change
 * from one to the other is.
 */
export function drawLanes(
  g: CanvasRenderingContext2D,
  { width, height, lanes, swap, colours }: { width: number; height: number; lanes: [Lane | null, Lane | null]; swap: { in: number; label: string } | null; colours: LaneColours },
) {
  const half = width / 2;
  const laneHeight = (height - between) / 2;
  g.clearRect(0, 0, width, height);
  g.textBaseline = "middle";
  g.letterSpacing = "0.06em";

  lanes.forEach((lane, slot) => {
    const top = slot * (laneHeight + between);
    const box = { top: top + strip + under, height: laneHeight - strip - under };
    g.fillStyle = colours.box;
    g.beginPath();
    g.roundRect(0, box.top, width, box.height, 6);
    g.fill();
    if (!lane) return;
    const { track, at, speed, level, waiting, cues } = lane;
    const rows = rowsOf(cues);
    const blocks = box.height - rows.count * block >= waveAtLeast ? rows.count * block + (rows.count ? 6 : 0) : 0;
    const x = (seconds: number) => half + ((seconds - at) / speed) * scale;
    const [from, to] = [at - (half / scale) * speed, at + (half / scale) * speed];

    g.save();
    g.beginPath();
    g.rect(0, top, width, laneHeight);
    g.clip();

    // The beats.
    g.fillStyle = colours.muted;
    for (let beat = Math.max(0, track.beats.findIndex((time) => time >= from)); beat < track.beats.length && track.beats[beat]! <= to; beat++) {
      const phrase = track.phrases.has(beat);
      const bar = phrase || track.bars.has(beat);
      g.globalAlpha = phrase ? 0.65 : bar ? 0.22 : 0.5;
      g.fillRect(x(track.beats[beat]!), bar ? box.top : box.top + box.height - 6, 1, bar ? box.height : 6);
    }

    // The waveform. A bar always covers the same stretch of the track, so it moves without shimmering.
    if (track.peaks?.length) {
      const { peaks } = track;
      const perSecond = peaks.length / track.duration;
      const group = Math.max(1, Math.ceil((pitch * speed * perSecond) / scale));
      const wide = ((group / perSecond) * scale) / speed;
      const middle = box.top + (box.height - blocks) / 2;
      g.globalAlpha = 0.4 + 0.6 * level;
      g.fillStyle = colours.waves[slot]!;
      g.beginPath();
      const last = Math.min(Math.ceil((to * perSecond) / group), Math.ceil(peaks.length / group));
      for (let i = Math.max(0, Math.floor((from * perSecond) / group)); i < last; i++) {
        let peak = 0;
        for (let k = i * group; k < (i + 1) * group; k++) peak = Math.max(peak, peaks[k] ?? 0);
        const tall = Math.max(1.5, (peak / 255) * (box.height - blocks - 16));
        g.rect(x((i * group) / perSecond), middle - tall / 2, Math.max(1, wide * 0.66), tall);
      }
      g.fill();
    }

    // The sections. The name of the one going by stays in sight.
    g.globalAlpha = 1;
    g.textAlign = "left";
    g.font = `600 11px ${colours.font}`;
    track.sections.forEach((section, i) => {
      const next = track.sections[i + 1];
      const left = Math.max(0, x(track.beats[section.beat] ?? 0));
      const right = Math.min(width, x(next ? (track.beats[next.beat] ?? track.duration) : track.duration)) - 1;
      if (right <= left) return;
      g.save();
      g.beginPath();
      g.roundRect(left, top, right - left, strip, 3);
      g.fillStyle = colours.strip;
      g.fill();
      g.clip();
      g.fillStyle = colours.text;
      const name = section.type === "unknown" ? "" : section.type.replace("-", " ").toUpperCase();
      if (g.measureText(name).width + 12 < right - left) g.fillText(name, left + 7, top + strip / 2 + 1);
      g.restore();
    });

    // What is done to it. A name that is under way stays in sight.
    if (blocks) {
      g.letterSpacing = "0em";
      g.font = `500 11px ${colours.font}`;
      rows.placed.forEach(({ cue, row }) => {
        const left = x(cue.from);
        // At least as wide as its name, which starts where it does.
        const right = Math.max(x(cue.to), left + g.measureText(cue.label).width + 12);
        if (right < 0 || left > width) return;
        const y = box.top + box.height - 4 - (rows.count - row) * block;
        const isOn = cue.from <= at && at < cue.to;
        g.globalAlpha = cue.to <= at ? 0.35 : 1;
        g.fillStyle = isOn ? colours.now : colours.print;
        g.beginPath();
        g.roundRect(left, y, right - left - 1, block - 2, 3);
        g.fill();
        g.fillStyle = colours.ink;
        g.fillText(cue.label, Math.min(Math.max(left, 0) + 6, right - g.measureText(cue.label).width - 6), y + block / 2);
      });
      g.globalAlpha = 1;
      g.letterSpacing = "0.06em";
    }

    if (waiting && x(0) > width) {
      g.fillStyle = colours.muted;
      g.letterSpacing = "0em";
      g.font = `400 14px ${colours.font}`;
      // In a narrow lane the time is on a line of its own.
      const room = half - 24;
      const lines = g.measureText(waiting).width > room ? waiting.split(/ (?=until)/) : [waiting];
      lines.forEach((line, index) => g.fillText(line, half + 16, box.top + box.height / 2 + (index - (lines.length - 1) / 2) * 19, room));
      g.letterSpacing = "0.06em";
    }
    g.restore();
  });

  g.globalAlpha = 1;
  const topOfLines = strip + under;
  const swapAt = swap ? half + swap.in * scale : null;
  if (swap && swapAt !== null && swapAt > -120 && swapAt < width) {
    g.font = `600 11px ${colours.font}`;
    g.textAlign = "left";
    const wide = g.measureText(swap.label).width + 13;
    g.fillStyle = colours.swap;
    g.fillRect(swapAt - 1, topOfLines, 2, height - topOfLines);
    g.fillRect(swapAt, height - 20, wide, 20);
    g.fillStyle = colours.ink;
    g.fillText(swap.label, swapAt + 7, height - 9);
  }
  // Now, lit, with a little light either side of it.
  g.fillStyle = colours.now;
  g.globalAlpha = 0.18;
  g.fillRect(half - 4, topOfLines, 8, height - topOfLines);
  g.globalAlpha = 1;
  g.fillRect(half - 1, topOfLines, 2, height - topOfLines);
}

import { css, defineVisualiser, mix, palettes, smooth } from "../engine";
import { barsPerPhrase } from "../timeline";

/**
 * The structure itself as one round instrument, read from the outside in: the
 * whole track as a ring of its sections (as tall as their energy, the needle
 * amber), the phrase's eight bars, the bar's four beats, and in the middle
 * the section with what comes next and how long until it. What it hears
 * (kick, snare, hats, loudness, brightness) is on meters at the foot. The
 * view an automix would be tuned against.
 */
export const phrase = defineVisualiser({
  id: "phrase",
  name: "Phrase",
  about: "The track's structure as one round instrument: the whole track outside, then the phrase's bars, the bar's beats, and the section with what comes next in the middle.",
  flat: true,
  dials: {
    glow: { label: "Beat glow", min: 0, max: 1, step: 0.05, value: 0.7 },
    spectrum: { label: "Spectrum", min: 0, max: 1, step: 0.05, value: 0.6 },
  },
  create(canvas) {
    const g = canvas.getContext("2d")!;
    const root = canvas.ownerDocument.defaultView?.getComputedStyle(canvas.ownerDocument.body);
    const body = root?.fontFamily || "system-ui, sans-serif";
    const title = `"Big Shoulders Display", "Big Shoulders", ${body}`;
    let [width, height] = [1, 1];
    const top = -Math.PI / 2;
    const whole = Math.PI * 2;
    return {
      resize(w, h) {
        [width, height] = [w, h];
      },
      draw(f, v) {
        const [main, second, deep] = f.palette;
        const R = Math.min(width * 0.47, height * 0.425);
        const [cx, cy] = [width / 2, height * 0.455];
        g.globalAlpha = 1;
        g.fillStyle = "#000";
        g.fillRect(0, 0, width, height);
        const pool = g.createRadialGradient(cx, cy, 0, cx, cy, R * 1.5);
        pool.addColorStop(0, css(deep, 0.32 + f.kick * 0.2 * v.glow + f.impact * 0.4));
        pool.addColorStop(1, css(deep, 0));
        g.fillStyle = pool;
        g.fillRect(0, 0, width, height);
        /** A slice of a ring, from one angle to another. */
        const slice = (from: number, to: number, inner: number, outer: number, colour: string) => {
          g.beginPath();
          g.arc(cx, cy, outer, from, to);
          g.arc(cx, cy, inner, to, from, true);
          g.closePath();
          g.fillStyle = colour;
          g.fill();
        };
        const text = (words: string, x: number, y: number, size: number, colour: string, weight = 600, family = body, spacing = 0.06) => {
          g.font = `${weight} ${size}px ${family}`;
          g.letterSpacing = `${spacing}em`;
          g.fillStyle = colour;
          g.fillText(words, x + (size * spacing) / 2, y);
          g.letterSpacing = "0px";
        };
        g.textAlign = "center";
        g.textBaseline = "middle";

        // The whole track, clockwise from the top.
        const end = Math.max(1, f.duration);
        const turnAt = (time: number) => top + (Math.min(1, Math.max(0, time / end)) * whole);
        slice(0, whole - 0.0001, R * 0.835, R * 0.84, "rgba(255,255,255,0.14)");
        for (const section of f.sections) {
          const live = section.index === f.section?.index;
          const tall = R * (0.02 + Math.min(1, section.energy * 1.35) * 0.135);
          const colour = palettes[section.type][0];
          const [from, to] = [turnAt(section.start) + 0.006, turnAt(section.end) - 0.006];
          if (to <= from) continue;
          slice(from, to, R * 0.85, R * 0.85 + tall, css(colour, live ? 0.35 : 0.3));
          // What has been heard of it is lit.
          const heard = Math.min(to, Math.max(from, turnAt(f.time)));
          if (heard > from) slice(from, heard, R * 0.85, R * 0.85 + tall, css(colour, live ? 1 : 0.72, live ? 6 : 0));
        }
        const needle = turnAt(f.time);
        g.strokeStyle = "#ffc44d";
        g.lineWidth = Math.max(2, R * 0.008);
        g.lineCap = "round";
        g.beginPath();
        g.moveTo(cx + Math.cos(needle) * R * 0.815, cy + Math.sin(needle) * R * 0.815);
        g.lineTo(cx + Math.cos(needle) * R * 1.03, cy + Math.sin(needle) * R * 1.03);
        g.stroke();

        // The phrase's eight bars.
        const place = f.bar % barsPerPhrase;
        for (let i = 0; i < barsPerPhrase; i++) {
          const [from, to] = [top + (i / barsPerPhrase) * whole + 0.022, top + ((i + 1) / barsPerPhrase) * whole - 0.022];
          slice(from, to, R * 0.735, R * 0.775, "rgba(255,255,255,0.09)");
          const filled = i < place ? 1 : i === place && f.beat >= 0 ? f.barPhase : 0;
          if (filled > 0) slice(from, mix(from, to, filled), R * 0.735, R * 0.775, css(main, i === place ? 1 : 0.55, i === place ? 10 : 0));
        }
        // The bar's four beats, the one sounding lit and falling away through it.
        for (let i = 0; i < 4; i++) {
          const [from, to] = [top + (i / 4) * whole + 0.03, top + ((i + 1) / 4) * whole - 0.03];
          const now = i === f.barBeat && f.beat >= 0;
          slice(from, to, R * 0.575, R * 0.7, i < f.barBeat ? "rgba(255,255,255,0.13)" : "rgba(255,255,255,0.05)");
          if (now) {
            const swell = R * 0.012 * f.pulse * v.glow;
            slice(from, to, R * 0.575 - swell, R * 0.7 + swell, css(i === 0 ? main : second, 0.3 + f.pulse * 0.7 * v.glow, 8 + f.pulse * 24 * v.glow));
          }
        }
        // The spectrum, in fine lines round the inside.
        if (v.spectrum > 0) {
          g.lineWidth = Math.max(1, R * 0.0055);
          g.strokeStyle = css(second, 0.85, 8);
          g.beginPath();
          const n = f.bands.length;
          for (let i = 0; i < n * 2; i++) {
            const level = f.bands[i < n ? i : 2 * n - 1 - i]!;
            const angle = top + ((i + 0.5) / (n * 2)) * whole;
            const [from, to] = [R * 0.55, R * (0.545 - level * 0.09 * v.spectrum)];
            g.moveTo(cx + Math.cos(angle) * from, cy + Math.sin(angle) * from);
            g.lineTo(cx + Math.cos(angle) * to, cy + Math.sin(angle) * to);
          }
          g.stroke();
        }

        // The middle: the section, and what comes next.
        const name = (type?: string) => (type ?? "no sections").toUpperCase().replace("-", " ");
        const label = name(f.section?.type);
        const big = R * Math.min(0.24, 1.35 / Math.max(5, label.length));
        const leaving = f.next ? smooth(Math.min(1, Math.max(0, 1 - (f.next.start - f.time) / (f.beatLength * 4)))) : 0;
        text(label, cx, cy - R * 0.06, big * (1 + f.pulse * 0.02 * v.glow), css(main, 1, 14 + f.kick * 12 * v.glow), 800, title, 0.02);
        const beats = f.next ? Math.max(1, Math.round((f.next.start - f.time) / f.beatLength)) : 0;
        const bars = Math.round(beats / 4);
        if (f.next) {
          text(`${name(f.next.type)} IN`, cx, cy + R * 0.095, R * 0.05, css(palettes[f.next.type][0], 0.65 + leaving * 0.35, 12));
          text(beats <= 8 ? `${beats}` : `${bars}`, cx, cy + R * 0.205, R * 0.15 * (1 + leaving * 0.25), leaving > 0 ? "#ffc44d" : "rgba(255,255,255,0.92)", 700, title, 0.02);
          text(beats <= 8 ? (beats === 1 ? "BEAT" : "BEATS") : bars === 1 ? "BAR" : "BARS", cx, cy + R * 0.3, R * 0.036, "rgba(255,255,255,0.55)");
        }
        if (f.section) text(`ENERGY ${Math.round(f.section.energy * 100)}`, cx, cy - R * 0.25, R * 0.038, "rgba(255,255,255,0.55)");
        if (f.beat >= 0) text(`${f.bar + 1}.${f.barBeat + 1}`, cx, cy - R * 0.345, R * 0.075, "rgba(255,255,255,0.85)", 700, title, 0.04);

        // What it hears, along the foot.
        const heard = [["KICK", f.kick], ["SNARE", f.snare], ["HATS", f.hat], ["LOUD", f.loudness], ["BRIGHT", f.brightness]] as const;
        const cell = Math.min(width * 0.18, R * 0.5);
        const foot = Math.min(height * 0.965, cy + R * 1.32);
        heard.forEach(([word, value], i) => {
          const x = cx + (i - 2) * cell;
          const wide = cell * 0.74;
          text(word, x, foot - R * 0.055, R * 0.044, "rgba(255,255,255,0.6)");
          g.fillStyle = "rgba(255,255,255,0.1)";
          g.fillRect(x - wide / 2, foot - R * 0.012, wide, R * 0.026);
          g.fillStyle = css(i < 3 ? second : main, 0.55 + value * 0.45, 6 + value * 18);
          g.fillRect(x - wide / 2, foot - R * 0.012, wide * value, R * 0.026);
        });
      },
    };
  },
});

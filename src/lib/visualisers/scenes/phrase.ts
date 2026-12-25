import { barsPerPhrase } from "../timeline";
import { css, defineVisualiser, palettes } from "../engine";

/**
 * The structure itself, drawn as an instrument: the section in big type with
 * what comes next, the four beats of the bar, the eight bars of the phrase,
 * and the whole track as a skyline of section energies. Calm and exact; the
 * view an automix would be tuned against.
 */
export const phrase = defineVisualiser({
  id: "phrase",
  name: "Phrase",
  about: "The track's structure as an instrument: section, beat, bar, phrase, an energy skyline of the whole track, and meters for what it hears (kick, snare, hats, loudness, brightness).",
  dials: {
    glow: { label: "Beat glow", min: 0, max: 1, step: 0.05, value: 0.6 },
    spectrum: { label: "Spectrum", min: 0, max: 1, step: 0.05, value: 0.5 },
  },
  create(canvas) {
    const g = canvas.getContext("2d")!;
    const font = canvas.ownerDocument.defaultView?.getComputedStyle(canvas.ownerDocument.body).fontFamily || "system-ui, sans-serif";
    let width = 1;
    let height = 1;
    return {
      resize(w, h) {
        [width, height] = [w, h];
      },
      draw(f, v) {
        const u = Math.min(width, height * 1.6) / 100;
        const pad = u * 6;
        const gap = u * 1.5;
        g.fillStyle = "#000";
        g.fillRect(0, 0, width, height);
        const [main, second] = f.palette;

        // The section, its energy, and what comes next.
        g.textBaseline = "top";
        g.fillStyle = css(main, 1, 10);
        g.font = `700 ${u * 9}px ${font}`;
        g.fillText((f.section?.type ?? "no sections").toUpperCase().replace("-", " "), pad, pad);
        g.fillStyle = "rgba(255,255,255,0.55)";
        g.font = `500 ${u * 2.2}px ${font}`;
        const energy = f.section ? `ENERGY ${Math.round(f.section.energy * 100)}` : "";
        const beats = f.next ? Math.max(1, Math.round((f.next.start - f.time) / f.beatLength)) : 0;
        const wait = beats < 4 ? `${beats} ${beats === 1 ? "BEAT" : "BEATS"}` : `${Math.round(beats / 4)} ${Math.round(beats / 4) === 1 ? "BAR" : "BARS"}`;
        const next = f.next ? `${f.next.type.toUpperCase().replace("-", " ")} IN ${wait}` : "";
        g.fillText([energy, next].filter(Boolean).join("   ·   "), pad, pad + u * 11);
        g.textAlign = "right";
        g.font = `600 ${u * 4}px ${font}`;
        g.fillStyle = "rgba(255,255,255,0.85)";
        g.fillText(`${f.bar + 1}.${f.barBeat + 1}`, width - pad, pad);
        g.textAlign = "left";

        // What it hears in the audio, under the bar count: hits as lamps, levels as meters.
        const heard = [["KICK", f.kick], ["SNARE", f.snare], ["HAT", f.hat], ["LOUD", f.loudness], ["BRIGHT", f.brightness]] as const;
        const meter = u * 6;
        g.font = `500 ${u * 1.4}px ${font}`;
        heard.forEach(([label, value], i) => {
          const x = width - pad - (heard.length - i) * (meter + gap) + gap;
          const y = pad + u * 6;
          g.fillStyle = "rgba(255,255,255,0.45)";
          g.fillText(label, x, y);
          g.fillStyle = "rgba(255,255,255,0.08)";
          g.fillRect(x, y + u * 2, meter, u * 0.8);
          g.fillStyle = css(i < 3 ? second : main, 0.4 + value * 0.6, value * 20);
          g.fillRect(x, y + u * 2, meter * value, u * 0.8);
        });

        // The bar's four beats.
        const top = height * 0.36;
        const cell = (width - 2 * pad - 3 * gap) / 4;
        for (let i = 0; i < 4; i++) {
          const now = i === f.barBeat;
          const done = i < f.barBeat;
          g.fillStyle = now ? css(i === 0 ? main : second, 0.35 + f.pulse * v.glow * 0.65, f.pulse * 20 * v.glow) : done ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.05)";
          g.fillRect(pad + i * (cell + gap), top, cell, u * 8);
        }
        // The phrase's eight bars, the current one filling.
        const tick = (width - 2 * pad - 7 * gap) / barsPerPhrase;
        const place = f.bar % barsPerPhrase;
        for (let i = 0; i < barsPerPhrase; i++) {
          g.fillStyle = "rgba(255,255,255,0.08)";
          g.fillRect(pad + i * (tick + gap), top + u * 10, tick, u * 1.2);
          const fill = i < place ? 1 : i === place ? f.barPhase : 0;
          g.fillStyle = css(main, 0.9);
          g.fillRect(pad + i * (tick + gap), top + u * 10, tick * fill, u * 1.2);
        }

        // The spectrum, as fine lines.
        if (v.spectrum > 0) {
          const base = top + u * 18;
          const step = (width - 2 * pad) / f.bands.length;
          g.fillStyle = css(second, 0.5 * v.spectrum + 0.2);
          for (let i = 0; i < f.bands.length; i++) {
            const h = f.bands[i]! * u * 6 * v.spectrum;
            g.fillRect(pad + i * step, base - h, Math.max(1, step * 0.35), h);
          }
        }

        // The whole track: each section a block as tall as its energy, the playhead amber.
        const map = { x: pad, y: height - pad - u * 10, w: width - 2 * pad, h: u * 10 };
        const end = Math.max(1, f.duration);
        for (const section of f.sections) {
          const x = map.x + (section.start / end) * map.w;
          const w = Math.max(1, ((section.end - section.start) / end) * map.w - 1);
          const h = Math.max(u * 0.4, section.energy * map.h * 1.4);
          const live = section.index === f.section?.index;
          g.fillStyle = css(palettes[section.type][0], live ? 1 : 0.45);
          g.fillRect(x, map.y + map.h - Math.min(map.h, h), w, Math.min(map.h, h));
        }
        g.fillStyle = "#ffc44d";
        g.fillRect(map.x + (f.time / end) * map.w - 1, map.y - u, 2, map.h + u);
      },
    };
  },
});

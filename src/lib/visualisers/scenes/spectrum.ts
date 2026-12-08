import { blend, css, defineVisualiser } from "../engine";

/**
 * The spectrum analyser, done cleanly: bars with peak caps that hang and then
 * fall. Each section lays them out differently (a row along the bottom, a
 * mirrored pair from the centre line, or a ring), the bars take the section's
 * colours from bass to treble, and each bar's first beat lifts the caps.
 */
export const spectrum = defineVisualiser({
  id: "spectrum",
  name: "Spectrum",
  about: "A clean spectrum analyser with falling peak caps. Each section lays it out as a row, a mirrored pair or a ring, coloured from bass to treble in the section's colours.",
  dials: {
    bars: { label: "Bars", min: 16, max: 48, step: 4, value: 40 },
    height: { label: "Height", min: 0.3, max: 1.5, step: 0.05, value: 1 },
    fall: { label: "Cap fall", min: 0.1, max: 3, step: 0.05, value: 0.8 },
    gap: { label: "Gap", min: 0, max: 0.8, step: 0.05, value: 0.3 },
  },
  create(canvas) {
    const g = canvas.getContext("2d")!;
    let width = 1;
    let height = 1;
    let caps = new Float32Array(0);
    let levels = new Float32Array(0);
    return {
      resize(w, h) {
        [width, height] = [w, h];
      },
      draw(f, v) {
        if (caps.length !== v.bars) caps = new Float32Array(v.bars);
        g.fillStyle = "#000";
        g.fillRect(0, 0, width, height);
        if (levels.length !== v.bars) levels = new Float32Array(v.bars);
        for (let i = 0; i < v.bars; i++) {
          const from = Math.floor((i / v.bars) * f.bands.length);
          const to = Math.max(from + 1, Math.floor(((i + 1) / v.bars) * f.bands.length));
          let level = 0;
          for (let b = from; b < to; b++) level = Math.max(level, f.bands[b]!);
          levels[i] = level;
          caps[i] = Math.max(level, caps[i]! - f.dt * v.fall * 0.6);
        }
        const pad = width * 0.06;
        const slot = (width - 2 * pad) / v.bars;
        const thick = slot * (1 - v.gap);
        // A row, a mirrored pair or a ring: the next section's fading in through the lead-in.
        blend(f, 3, 14, (layout, weight) => {
          const tall = height * (layout === 1 ? 0.38 : 0.7) * v.height;
          for (let i = 0; i < v.bars; i++) {
            const level = levels[i]!;
            const along = i / (v.bars - 1);
            const colour = along < 0.5 ? f.palette[0] : f.palette[1];
            // Each drum lights its own bars: kicks the lows, snares the middle, hats the top.
            const hit = along < 0.22 ? f.kick : along > 0.78 ? f.hat : along > 0.33 && along < 0.7 ? f.snare : 0;
            g.globalAlpha = weight;
            g.fillStyle = css(colour, 0.75 + hit * 0.25, along * 10 + hit * 30);
            if (layout === 2) {
              // A ring: bars pointing out from a circle.
              const angle = along * Math.PI * 2 - Math.PI / 2;
              const r = Math.min(width, height) * 0.18;
              const reach = Math.min(width, height) * 0.28 * v.height;
              g.save();
              g.translate(width / 2, height / 2);
              g.rotate(angle);
              const arc = ((Math.PI * 2 * r) / v.bars) * (1 - v.gap);
              g.fillRect(r, -arc / 2, Math.max(2, level * reach), arc);
              g.fillStyle = "#fff";
              g.fillRect(r + caps[i]! * reach + 2, -arc / 2, Math.max(2, width / 500), arc);
              g.restore();
              continue;
            }
            const x = pad + i * slot + (slot - thick) / 2;
            const base = layout === 1 ? height / 2 : height * 0.88;
            const h = Math.max(2, level * tall);
            g.fillRect(x, base - h, thick, h);
            if (layout === 1) {
              g.globalAlpha = 0.45 * weight;
              g.fillRect(x, base + 2, thick, h);
              g.globalAlpha = weight;
            }
            g.fillStyle = "#fff";
            g.fillRect(x, base - caps[i]! * tall - Math.max(2, height / 200) - 3, thick, Math.max(2, height / 200));
          }
        });
        g.globalAlpha = 1;
      },
    };
  },
});

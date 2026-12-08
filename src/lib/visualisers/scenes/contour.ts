import { blend, css, defineVisualiser } from "../engine";

/**
 * The spectrum as a ridgeline landscape: a new line is laid down on every
 * beat subdivision and the older ones fall back into the distance. Each
 * section picks a style: plain ridgelines, a mirrored landscape over its own
 * reflection, ridges filled with the section's colour, or flat rows seen from
 * above. Downbeats draw their line in colour, a new section leaves a gap, and
 * a stop lays a flat line.
 */
export const contour = defineVisualiser({
  id: "contour",
  name: "Contour",
  about: "The spectrum laid down as a landscape of ridgelines, one per beat step. Each section picks plain, mirrored, filled or flat rows; downbeats glow, sections leave a gap.",
  dials: {
    lines: { label: "Lines", min: 16, max: 80, step: 1, value: 44 },
    perBeat: { label: "Lines a beat", min: 1, max: 4, step: 1, value: 2 },
    height: { label: "Height", min: 0.2, max: 2, step: 0.05, value: 1 },
  },
  create(canvas) {
    const g = canvas.getContext("2d")!;
    let width = 1;
    let height = 1;
    type Ridge = { bands: Float32Array; accent: boolean; gap: boolean; colour: string; fill: string };
    let ridges: Ridge[] = [];
    let lastStep = -1;
    let lastSection = -1;
    return {
      resize(w, h) {
        [width, height] = [w, h];
      },
      draw(f, v) {
        const step = f.beat * v.perBeat + Math.floor(f.beatPhase * v.perBeat);
        if (step !== lastStep && f.beat >= 0) {
          lastStep = step;
          const sectionIndex = f.section?.index ?? -1;
          const gap = sectionIndex !== lastSection && lastSection !== -1;
          lastSection = sectionIndex;
          ridges.unshift({
            bands: f.stop ? new Float32Array(f.bands.length) : Float32Array.from(f.bands),
            // Lit on the bar's first beat, or wherever a kick is heard.
            accent: (f.barBeat === 0 && f.beatPhase * v.perBeat < 1) || f.kick > 0.5,
            gap,
            colour: css(f.palette[0], 1, 8),
            fill: css(f.palette[2], 0.9),
          });
          ridges = ridges.slice(0, v.lines);
        }
        g.fillStyle = "#000";
        g.fillRect(0, 0, width, height);
        const scroll = f.beat >= 0 ? (f.beatPhase * v.perBeat) % 1 : 0;
        // 0 ridgelines, 1 mirrored, 2 filled, 3 flat rows from above: the next section's fading in through the lead-in.
        blend(f, 4, 7, (style, weight) => {
          const mirrored = style === 1;
          const horizon = mirrored ? height * 0.5 : style === 3 ? height * 0.06 : height * 0.22;
          const floor = mirrored ? height * 0.5 : height * 0.92;
          // Back to front, so nearer ridges cover the ones behind.
          for (let k = ridges.length - 1; k >= 0; k--) {
            const ridge = ridges[k]!;
            if (ridge.gap) continue;
            const depth = (k + scroll) / v.lines;
            const n = ridge.bands.length;
            const fade = 1 - depth;
            const sides = mirrored ? [-1, 1] : [1];
            for (const side of sides) {
              const y = mirrored
                ? height * 0.5 + side * height * 0.42 * (1 - Math.pow(depth, 0.7))
                : style === 3
                  ? floor - (floor - horizon) * depth
                  : floor - (floor - horizon) * Math.pow(depth, 0.7);
              const span = style === 3 ? width * 0.9 : width * (0.9 - depth * 0.45);
              const x0 = (width - span) / 2;
              const lift = height * (mirrored ? 0.1 : style === 3 ? 0.05 : 0.16) * v.height * (style === 3 ? 1 : 1 - depth * 0.6) * (mirrored ? -side : 1);
              g.beginPath();
              g.moveTo(x0, y);
              for (let i = 0; i < n; i++) {
                const centre = 1 - Math.abs(i / (n - 1) - 0.5) * 1.6;
                g.lineTo(x0 + (i / (n - 1)) * span, y - ridge.bands[i]! * lift * Math.max(0.15, centre));
              }
              g.lineTo(x0 + span, y);
              if (style !== 3) {
                g.globalAlpha = (style === 2 ? 0.35 + fade * 0.5 : 1) * weight;
                g.fillStyle = style === 2 ? ridge.fill : "#000";
                g.fill();
                g.globalAlpha = weight;
              }
              g.strokeStyle = ridge.accent ? ridge.colour : `rgba(255,255,255,${(0.25 + 0.6 * fade).toFixed(3)})`;
              g.globalAlpha = (ridge.accent ? fade : mirrored && side > 0 ? 0.5 : 1) * weight;
              g.lineWidth = Math.max(1, width / 900) * (k === 0 ? 1 + f.kick * 2 : 1);
              g.stroke();
              g.globalAlpha = weight;
            }
          }
        });
        g.globalAlpha = 1;
      },
    };
  },
});

import { blend, css, defineVisualiser } from "../engine";

/**
 * A neon horizon: a glowing grid floor racing toward the viewer under a
 * banded sun, with mountains raised from the spectrum along the skyline.
 * The floor moves a line on every beat, the sun swells on each bar's first
 * beat, a build pulls the camera low and fast, and a drop flares the sun.
 * Each section picks the sun's shape (banded disc, ring or eclipse) and
 * whether the grid is lines or dots, fading in ahead of the section.
 */
export const horizon = defineVisualiser({
  id: "horizon",
  name: "Horizon",
  about: "A neon grid floor racing toward a banded sun, mountains raised from the spectrum. The floor moves a line each beat, builds pull the camera low and fast, drops flare the sun.",
  dials: {
    lines: { label: "Grid lines", min: 8, max: 40, step: 1, value: 22 },
    sun: { label: "Sun size", min: 0.1, max: 0.5, step: 0.01, value: 0.26 },
    peaks: { label: "Mountains", min: 0, max: 1.5, step: 0.05, value: 0.8 },
  },
  create(canvas) {
    const g = canvas.getContext("2d")!;
    let width = 1;
    let height = 1;
    let travel = 0;
    return {
      resize(w, h) {
        [width, height] = [w, h];
      },
      draw(f, v) {
        const [main, second, deep] = f.palette;
        // The floor moves one row a beat, eased across the beat so it glides.
        travel = f.beat + (1 - (1 - f.beatPhase) ** 2) * (f.stop ? 0 : 1);
        const skyline = height * (0.55 + f.rise * 0.12);
        const sky = g.createLinearGradient(0, 0, 0, skyline);
        sky.addColorStop(0, "#000");
        // Snares light the sky.
        sky.addColorStop(1, css(deep, 0.9, f.snare * 15));
        g.fillStyle = sky;
        g.fillRect(0, 0, width, skyline);
        g.fillStyle = "#000";
        g.fillRect(0, skyline, width, height - skyline);

        // The sun.
        const radius = Math.min(width, height) * v.sun * (1 + f.barPulse * 0.04 + f.kick * 0.05 + f.impact * 0.25);
        const sx = width / 2;
        const sy = skyline - radius * 0.35;
        g.save();
        g.beginPath();
        g.rect(0, 0, width, skyline);
        g.clip();
        const glow = g.createRadialGradient(sx, sy, radius * 0.5, sx, sy, radius * 2.4);
        glow.addColorStop(0, css(main, 0.25 + f.loudness * 0.2 + f.kick * 0.15 + f.impact * 0.5));
        glow.addColorStop(1, css(main, 0));
        g.fillStyle = glow;
        g.fillRect(0, 0, width, skyline);
        const disc = g.createLinearGradient(0, sy - radius, 0, sy + radius);
        disc.addColorStop(0, css(second, 1, 15));
        disc.addColorStop(1, css(main, 1));
        // The sun's shape (banded disc, ring or eclipse), the next section's fading in through the lead-in.
        blend(f, 3, 15, (sunShape, weight) => {
          g.globalAlpha = weight;
          g.fillStyle = disc;
          g.beginPath();
          g.arc(sx, sy, radius, 0, Math.PI * 2);
          if (sunShape === 1) g.arc(sx, sy, radius * 0.72, 0, Math.PI * 2, true);
          g.fill();
          if (sunShape === 2) {
            g.fillStyle = "#000";
            g.beginPath();
            g.arc(sx + radius * 0.25 * Math.sin(f.clock * 0.2), sy, radius * 0.92, 0, Math.PI * 2);
            g.fill();
          }
          if (sunShape === 0) {
            // Bands cut through the lower half, scrolling down.
            g.fillStyle = css(deep, 1);
            for (let k = 0; k < 7; k++) {
              const y = sy + ((k + (f.clock * 0.4) % 1) / 7) * radius;
              g.fillRect(sx - radius, y, radius * 2, radius * 0.02 * (k + 1));
            }
          }
        });
        g.globalAlpha = 1;
        // Mountains from the spectrum, mirrored from the middle.
        g.fillStyle = "#000";
        g.strokeStyle = css(second, 0.9, 10);
        g.lineWidth = Math.max(1, width / 900);
        g.beginPath();
        g.moveTo(0, skyline);
        const n = f.bands.length;
        for (let i = 0; i <= 64; i++) {
          const along = i / 64;
          const band = f.bands[Math.floor(Math.abs(along - 0.5) * 2 * (n - 1))]!;
          const edge = Math.abs(along - 0.5) * 2;
          g.lineTo(along * width, skyline - band * height * 0.18 * v.peaks * (0.3 + edge));
        }
        g.lineTo(width, skyline);
        g.fill();
        g.stroke();
        g.restore();

        // The floor: lines running to the vanishing point, and rows coming toward the viewer.
        // Kicks thicken the floor, hats make it glint.
        g.strokeStyle = css(main, 0.85, 10 + f.hat * 30);
        g.fillStyle = css(main, 0.9, 15 + f.hat * 30);
        g.lineWidth = Math.max(1, width / 900) * (1 + f.kick * 1.2);
        const depth = height - skyline;
        // Lines or dots, the next section's fading in through the lead-in.
        blend(f, 3, 16, (variant, weight) => {
          const dots = variant === 0;
          for (let k = -v.lines; k <= v.lines && !dots; k++) {
            g.globalAlpha = weight;
            g.beginPath();
            g.moveTo(width / 2 + (k / v.lines) * width * 0.04, skyline);
            g.lineTo(width / 2 + (k / v.lines) * width * 1.6, height);
            g.stroke();
          }
          for (let row = 0; row < 24; row++) {
            // Rows spaced by perspective, scrolled by how far the floor has travelled.
            const z = (row + 1 - (travel % 1)) / 24;
            const y = skyline + depth * Math.pow(z, 2.2);
            if (y <= skyline) continue;
            if (dots) {
              g.globalAlpha = weight;
              for (let k = -v.lines; k <= v.lines; k++) {
                const spread = (y - skyline) / depth;
                g.fillRect(width / 2 + (k / v.lines) * width * (0.04 + 1.56 * spread) - 1.5, y - 1.5, 3 * (0.4 + spread), 3 * (0.4 + spread));
              }
            } else {
              g.globalAlpha = Math.min(1, z * 1.5) * weight;
              g.beginPath();
              g.moveTo(0, y);
              g.lineTo(width, y);
              g.stroke();
            }
          }
        });
        g.globalAlpha = 1;
      },
    };
  },
});

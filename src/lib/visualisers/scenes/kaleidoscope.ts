import { blend, css, defineVisualiser, landing, pick } from "../engine";

/**
 * A kaleidoscope: one wedge of moving shapes (petals that swell with the
 * spectrum, beads that ride the beat) mirrored round the centre. Each section
 * sets how many mirrors there are and which shapes fall in the wedge (the
 * next section's fading in ahead of it), every bar turns the whole glass a
 * step landing on its downbeat, and a drop shatters it into twice as many
 * mirrors.
 */
export const kaleidoscope = defineVisualiser({
  id: "kaleidoscope",
  name: "Kaleidoscope",
  about: "Shapes in a wedge mirrored round the centre. Each section sets the number of mirrors and what tumbles in the glass, every bar turns it a step, drops double the mirrors.",
  dials: {
    turn: { label: "Bar turn", min: 0, max: 1, step: 0.05, value: 0.4 },
    tumble: { label: "Tumble", min: 0.1, max: 3, step: 0.05, value: 1 },
    trail: { label: "Trail", min: 0.05, max: 1, step: 0.01, value: 0.25 },
  },
  create(canvas) {
    const g = canvas.getContext("2d")!;
    const wedge = canvas.ownerDocument.createElement("canvas");
    const w = wedge.getContext("2d")!;
    let width = 1;
    let height = 1;
    // The turn bars have given the glass so far, and snares' nudges (eased in after they're heard).
    let turned = 0;
    let lastBar = -1;
    let nudge = 0;
    let nudged = 0;
    let t = 0;
    let lastSnare = 0;
    return {
      resize(nextWidth, nextHeight) {
        [width, height] = [nextWidth, nextHeight];
        wedge.width = wedge.height = Math.ceil(Math.hypot(width, height) / 2);
        g.fillStyle = "#000";
        g.fillRect(0, 0, width, height);
      },
      draw(f, v) {
        const doubled = f.impact > 0.1 ? 2 : 1;
        const mirrorsOf = (variant: number) => [6, 8, 10, 12][variant]! * doubled;
        const mirrors = mirrorsOf(pick(f, 4, 10).from);
        // Each bar's turn swings in over the beat before it, landing on the downbeat.
        const barTurn = (Math.PI / 4) * v.turn;
        if (f.bar !== lastBar) {
          if (lastBar >= 0) turned += barTurn;
          lastBar = f.bar;
        }
        // A snare nudges the glass a little way round.
        if (f.snare > lastSnare + 0.3) nudge += barTurn * 0.15;
        lastSnare = f.snare;
        nudged += (nudge - nudged) * Math.min(1, f.dt * 8);
        const rotation = turned + barTurn * landing(f.barPhase, 0.25) + nudged;
        t += f.dt * v.tumble * (0.3 + f.energy + f.loudness * 0.5 + f.kick * 1.5);

        // The wedge: shapes in polar space, out to the corner of the screen, the next section's fading in through the lead-in.
        const R = wedge.width;
        w.clearRect(0, 0, R, R);
        w.globalCompositeOperation = "lighter";
        const count = 7;
        blend(f, 3, 11, (motif, weight) => {
          for (let k = 0; k < count; k++) {
            const along = (k + 0.5) / count;
            const band = f.bands[Math.floor(along * f.bands.length)]!;
            const r = R * (0.08 + 0.85 * ((along + t * 0.05 * (k % 2 ? 1 : -1)) % 1));
            const a = (Math.sin(t + k * 1.3) * 0.5 + 0.5) * ((Math.PI * 2) / mirrors);
            const [x, y] = [Math.cos(a) * r, Math.sin(a) * r];
            const size = R * (0.02 + band * 0.07) * (1 + f.kick * 0.6);
            w.fillStyle = css(f.palette[k % 3]!, (0.35 + band * 0.4) * weight);
            w.strokeStyle = css(f.palette[(k + 1) % 3]!, (0.5 + f.hat * 0.5) * weight, 15 + f.hat * 30);
            w.lineWidth = Math.max(1, R / 500);
            w.beginPath();
            if (motif === 0) w.arc(x, y, size, 0, Math.PI * 2);
            else if (motif === 1) {
              // Petals pointing out from the centre.
              w.ellipse(x, y, size * 2.2, size * 0.7, a, 0, Math.PI * 2);
            } else {
              for (let p = 0; p < 3; p++) w.lineTo(x + Math.cos(t * 2 + (p * Math.PI * 2) / 3) * size * 1.6, y + Math.sin(t * 2 + (p * Math.PI * 2) / 3) * size * 1.6);
              w.closePath();
            }
            w.fill();
            w.stroke();
          }
        });

        g.globalCompositeOperation = "source-over";
        g.fillStyle = `rgba(0,0,0,${1 - (1 - v.trail) ** Math.min(3, f.dt * 60)})`;
        g.fillRect(0, 0, width, height);
        // Laid over the fading glass, not added to it, so colours stay colours instead of piling up to white.
        // The next section's number of mirrors fades in over this one's.
        blend(f, 4, 10, (variant, weight) => {
          const slices = mirrorsOf(variant);
          const slice = (Math.PI * 2) / slices;
          g.globalAlpha = weight;
          for (let m = 0; m < slices; m++) {
            g.save();
            g.translate(width / 2, height / 2);
            g.rotate(rotation + m * slice);
            // Every other wedge is mirrored, so the edges meet.
            if (m % 2) {
              g.rotate(slice);
              g.scale(1, -1);
            }
            g.beginPath();
            g.moveTo(0, 0);
            g.arc(0, 0, R, 0, slice + 0.002);
            g.closePath();
            g.clip();
            g.drawImage(wedge, 0, 0);
            g.restore();
          }
        });
        g.globalAlpha = 1;
      },
      dispose() {
        wedge.width = wedge.height = 0;
      },
    };
  },
});

import { blend, css, defineVisualiser, landing, mix, type Frame } from "../engine";

/**
 * A feedback tunnel, the 2000s warp-visualiser trick: every frame is the last
 * one drawn again a little larger and turned, under a fresh ring of the
 * spectrum, so rings stream outward. Each section draws its ring in a new
 * shape (circle, polygon, star or spokes), a breakdown runs the tunnel
 * backwards, each phrase steers its mouth somewhere new, a build speeds it
 * up and a drop folds it into a kaleidoscope. Changes are seen coming: the
 * next shape fades in, the tunnel slows and turns about, and the mouth and
 * twist swing round, all ahead, to land on the first beat.
 */
export const tunnel = defineVisualiser({
  id: "tunnel",
  name: "Tunnel",
  about: "Spectrum rings streaming through a feedback zoom, the classic warp trick. Each section changes the ring's shape, breakdowns run it backwards, builds accelerate, drops fold it into a kaleidoscope.",
  dials: {
    zoom: { label: "Zoom", min: 0, max: 0.08, step: 0.002, value: 0.025 },
    twist: { label: "Twist", min: 0, max: 0.06, step: 0.002, value: 0.012 },
    decay: { label: "Decay", min: 0.8, max: 0.995, step: 0.005, value: 0.965 },
    folds: { label: "Drop folds", min: 1, max: 12, step: 1, value: 6 },
    steer: { label: "Steer", min: 0, max: 1, step: 0.05, value: 0.4 },
  },
  create(canvas) {
    const g = canvas.getContext("2d")!;
    const back = canvas.ownerDocument.createElement("canvas");
    const b = back.getContext("2d")!;
    let width = 1;
    let height = 1;
    /** Which way a bar twists the tunnel. */
    const twistOf = (bar: number) => (bar % 2 ? -1 : 1);
    let spin = 0;
    /** Where each phrase steers the mouth. */
    const mouthOf = (phrase: number, steer: number) => [Math.sin(phrase * 1.9) * 0.18 * steer, Math.cos(phrase * 2.6) * 0.14 * steer];
    /** 1 running forward, -1 backward (a breakdown), with the next section's way eased in through the lead-in. */
    const wayOf = (f: Frame) => {
      const way = (type?: string) => (type === "breakdown" ? -1 : 1);
      return mix(way(f.section?.type), way(f.next?.type ?? f.section?.type), f.change.p);
    };
    return {
      resize(w, h) {
        [width, height] = [w, h];
        back.width = w;
        back.height = h;
        g.fillStyle = "#000";
        g.fillRect(0, 0, w, h);
      },
      draw(f, v) {
        // The twist swings round over each bar's last beat; the mouth glides to the next phrase's place over its last two bars.
        const direction = mix(twistOf(f.bar), twistOf(f.bar + 1), landing(f.barPhase, 0.25));
        const [here, there] = [mouthOf(f.phrase, v.steer), mouthOf(f.phrase + 1, v.steer)];
        const moving = landing(f.phrasePhase, 0.25);
        const cx = width / 2 + mix(here[0]!, there[0]!, moving) * width;
        const cy = height / 2 + mix(here[1]!, there[1]!, moving) * height;
        const way = wayOf(f);

        b.globalCompositeOperation = "copy";
        b.drawImage(canvas, 0, 0);
        g.globalCompositeOperation = "source-over";
        g.fillStyle = "#000";
        g.fillRect(0, 0, width, height);
        const step = Math.min(2, f.dt * 60);
        // The kick lunges forward, snares jolt the twist.
        const push = v.zoom * (0.4 + f.energy + f.rise * 2 + f.impact * 2 + f.loudness * 0.3 + f.kick * 0.8) * (f.stop ? 0.2 : 1) * step;
        // Into or out of a breakdown, the tunnel slows to a stop and runs the other way as the section turns.
        const zoom = way >= 0 ? 1 + push * way : 1 / (1 + push * 0.8 * -way);
        g.save();
        // Fading by brightness rounds dim pixels back to themselves and leaves a haze; a touch of contrast takes the floor to black.
        g.filter = `brightness(${v.decay}) contrast(1.015)`;
        g.translate(cx, cy);
        g.rotate(direction * v.twist * (0.5 + f.energy + f.snare * 0.6) * step);
        g.scale(zoom, zoom);
        g.drawImage(back, -cx, -cy);
        g.restore();

        // Rings are laid over the trail, not added to it: drawn nearly on top of each other every frame, added they pile up to white.
        g.globalCompositeOperation = "source-over";
        const folds = f.impact > 0.05 || f.section?.type === "drop" ? v.folds : 1;
        // Running backwards, rings are laid down wide and drawn into the centre.
        const radius = Math.min(width, height) * mix(0.06 + f.bass * 0.04 + f.kick * 0.05, 0.32, (1 - way) / 2);
        const n = f.bands.length;
        spin += f.dt * 0.3 * direction;
        g.lineWidth = Math.max(1.5, width / 700) * (1 + f.kick + f.pulse * 0.3);
        // The ring's shape (0 circle, 1 to 3 polygons, 4 star, 5 spokes), the next section's fading in through the lead-in.
        blend(f, 6, 3, (shape, weight) => {
          const sides = [0, 5, 6, 8, 5, 0][shape]!;
          /** The outline's distance from the centre at an angle: 1 for a circle, a polygon's or star's edge otherwise. */
          const outline = (angle: number) => {
            if (!sides) return 1;
            const wedge = (Math.PI * 2) / sides;
            const within = (((angle % wedge) + wedge) % wedge) - wedge / 2;
            return shape === 4 ? 0.55 + 0.45 * (1 - Math.abs(within) / (wedge / 2)) ** 2 : Math.cos(Math.PI / sides) / Math.cos(within);
          };
          for (let fold = 0; fold < folds; fold++) {
            g.strokeStyle = css(f.palette[fold % 2]!, (0.4 + f.kick * 0.5) * weight, 10 + f.hat * 15);
            g.beginPath();
            for (let i = 0; i <= 2 * n; i++) {
              const level = f.bands[(i < n ? i : 2 * n - i) % n]!;
              const local = ((i / (2 * n)) * (Math.PI * 2)) / folds + (fold * Math.PI * 2) / folds;
              const angle = local + spin;
              const r = radius * outline(local);
              if (shape === 5) {
                // Spokes: a line out from the ring for each band.
                g.moveTo(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r);
                g.lineTo(cx + Math.cos(angle) * r * (1 + level * 1.6), cy + Math.sin(angle) * r * (1 + level * 1.6));
                continue;
              }
              const x = cx + Math.cos(angle) * r * (1 + level * 1.2);
              const y = cy + Math.sin(angle) * r * (1 + level * 1.2);
              if (i) g.lineTo(x, y);
              else g.moveTo(x, y);
            }
            g.stroke();
          }
        });
        // The downbeat lights the core. Only the downbeat: light here builds up through the trail.
        const light = f.barPulse * 0.6;
        if (light > 0.03) {
          g.globalCompositeOperation = "lighter";
          const core = g.createRadialGradient(cx, cy, 0, cx, cy, radius * 3);
          core.addColorStop(0, css(f.palette[0], light, 30));
          core.addColorStop(1, css(f.palette[2], 0));
          g.fillStyle = core;
          g.fillRect(0, 0, width, height);
        }
      },
      dispose() {
        back.width = back.height = 0;
      },
    };
  },
});

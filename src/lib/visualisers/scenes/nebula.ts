import { css, defineVisualiser, pick } from "../engine";

/**
 * A drifting cloud of light, after the particle visualisers of the 2000s:
 * thousands of motes that gather into a new formation each section (a disc,
 * a ring, two spiral arms, a turning globe, a double helix), flowing into the
 * next section's through the lead-in so it is formed on that section's first beat. Each beat breathes the cloud out, the
 * section's energy sets how fast it turns, a build draws it in and a drop
 * flings it wide.
 */
export const nebula = defineVisualiser({
  id: "nebula",
  name: "Nebula",
  about: "Thousands of motes that flow into a new formation each section: disc, ring, spiral arms, globe or helix. Beats breathe it out, builds draw it in, drops fling it wide.",
  dials: {
    motes: { label: "Motes", min: 500, max: 8000, step: 100, value: 3500 },
    breath: { label: "Beat breath", min: 0, max: 3, step: 0.05, value: 1 },
    spin: { label: "Spin", min: 0.1, max: 3, step: 0.05, value: 1 },
    stir: { label: "Stir", min: 0, max: 3, step: 0.05, value: 1 },
    trail: { label: "Trail", min: 0.05, max: 0.6, step: 0.01, value: 0.22 },
  },
  create(canvas) {
    const g = canvas.getContext("2d")!;
    let width = 1;
    let height = 1;
    // Each mote's own two random numbers, which every formation reads its place from, and where it is now.
    let us = new Float32Array(0);
    let ws = new Float32Array(0);
    let xs = new Float32Array(0);
    let ys = new Float32Array(0);
    let breath = 0;
    let t = 0;
    let turn = 0;
    const seed = (count: number) => {
      [us, ws, xs, ys] = [new Float32Array(count), new Float32Array(count), new Float32Array(count), new Float32Array(count)];
      for (let i = 0; i < count; i++) [us[i], ws[i]] = [Math.random(), Math.random()];
    };
    /** Where a mote sits in a formation: x and y, about -1 to 1, and how near it is (0 to 1). */
    const place = (formation: number, u: number, w: number, i: number): [number, number, number] => {
      const a = w * Math.PI * 2;
      switch (formation) {
        case 1: {
          const r = 0.55 + (u - 0.5) * 0.14;
          return [Math.cos(a + turn) * r, Math.sin(a + turn) * r * 0.8, 1];
        }
        case 2: {
          const r = 0.05 + u * 0.75;
          const arm = (i % 2) * Math.PI + r * 5 + (w - 0.5) * 0.5 + turn;
          return [Math.cos(arm) * r, Math.sin(arm) * r * 0.7, 1];
        }
        case 3: {
          const lat = Math.asin(u * 2 - 1);
          return [Math.cos(lat) * Math.cos(a + turn) * 0.6, Math.sin(lat) * 0.6, 0.5 + 0.5 * Math.cos(lat) * Math.sin(a + turn)];
        }
        case 4: {
          const along = u * 2 - 1;
          const phase = along * 7 + turn * 2 + (i % 2) * Math.PI;
          return [along * 0.85, Math.sin(phase) * 0.28 + (w - 0.5) * 0.04, 0.5 + 0.5 * Math.cos(phase)];
        }
        default: {
          const r = 0.04 + Math.sqrt(u) * 0.72;
          const angle = a + turn * (0.4 + 0.3 / (0.25 + r));
          return [Math.cos(angle) * r, Math.sin(angle) * r * 0.78, 1];
        }
      }
    };
    return {
      resize(w, h) {
        [width, height] = [w, h];
        g.fillStyle = "#000";
        g.fillRect(0, 0, w, h);
      },
      draw(f, v) {
        if (us.length !== v.motes) seed(v.motes);
        g.globalCompositeOperation = "source-over";
        g.fillStyle = `rgba(0,0,0,${1 - (1 - v.trail) ** Math.min(3, f.dt * 60)})`;
        g.fillRect(0, 0, width, height);
        const formation = pick(f, 5, 4);
        // It breathes out on the kick, with a little of the beat for tracks that have none.
        const target = f.stop ? 0 : (f.kick * 0.8 + f.pulse * 0.2) * (0.4 + f.bass) * v.breath * 0.14;
        breath += (target - breath) * Math.min(1, f.dt * 14);
        const swell = 1 + breath + f.impact * 0.45 - f.rise * 0.25;
        turn += f.dt * v.spin * (0.15 + f.energy * 0.9 + f.loudness * 0.3) * (f.stop ? 0.2 : 1);
        t += f.dt * (0.2 + f.energy * 0.5);
        // Hats and snares shimmer the cloud.
        const ruffle = 0.07 * v.stir * (0.4 + f.energy + f.hat * 0.5 + f.snare * 0.4);
        // Motes follow their places closely: the flow from one formation to the next is in the places themselves.
        const follow = 1 - Math.exp(-f.dt / (f.beatLength * 0.15));
        const scale = Math.min(width, height) * 0.55;
        const dot = Math.max(1, width / 900) * (1 + f.kick * 0.6);
        g.globalCompositeOperation = "lighter";
        for (let layer = 0; layer < 3; layer++) {
          g.fillStyle = css(f.palette[layer]!, 0.25 + f.loudness * 0.4 + f.hat * 0.2, layer === 0 ? 15 : 0);
          for (let i = layer; i < us.length; i += 3) {
            let [px, py, near] = place(formation.from, us[i]!, ws[i]!, i);
            if (formation.p > 0) {
              const [qx, qy, qnear] = place(formation.to, us[i]!, ws[i]!, i);
              [px, py, near] = [px + (qx - px) * formation.p, py + (qy - py) * formation.p, near + (qnear - near) * formation.p];
            }
            const x = (xs[i] = xs[i]! + (px * swell - xs[i]!) * follow);
            const y = (ys[i] = ys[i]! + (py * swell - ys[i]!) * follow);
            const dx = Math.sin(2.3 * y + t) * ruffle + Math.sin(5.1 * y - 1.7 * t) * ruffle * 0.35;
            const dy = Math.cos(2.1 * x - t * 0.8) * ruffle + Math.cos(4.7 * x + 1.3 * t) * ruffle * 0.35;
            const size = dot * (0.5 + near);
            g.fillRect(width / 2 + (x + dx) * scale, height / 2 + (y + dy) * scale, size, size);
          }
        }
      },
    };
  },
});

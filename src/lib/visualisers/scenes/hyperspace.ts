import { css, defineVisualiser, mix, pick } from "../engine";

/**
 * A starfield flown through, a screensaver classic: stars rush out from a
 * vanishing point and stretch into streaks the faster the flight. Energy sets
 * the speed, a build accelerates toward light speed, a drop punches through
 * with a flash, and a breakdown drifts. Each section changes which way the
 * view rolls and whether the stars burn white or in the section's colours.
 */
export const hyperspace = defineVisualiser({
  id: "hyperspace",
  name: "Hyperspace",
  about: "Flying through a starfield. Energy sets the speed, builds accelerate into light-speed streaks, drops punch through with a flash. Each section changes the roll and the colours.",
  dials: {
    stars: { label: "Stars", min: 200, max: 4000, step: 100, value: 1500 },
    speed: { label: "Speed", min: 0.2, max: 3, step: 0.05, value: 1 },
    streak: { label: "Streak", min: 0, max: 3, step: 0.05, value: 1 },
    roll: { label: "Roll", min: 0, max: 1, step: 0.05, value: 0.3 },
  },
  create(canvas) {
    const g = canvas.getContext("2d")!;
    let width = 1;
    let height = 1;
    let xs = new Float32Array(0);
    let ys = new Float32Array(0);
    let zs = new Float32Array(0);
    let angle = 0;
    let velocity = 0.3;
    const spawn = (i: number, z = Math.random()) => {
      xs[i] = (Math.random() - 0.5) * 2;
      ys[i] = (Math.random() - 0.5) * 2;
      zs[i] = 0.05 + z * 0.95;
    };
    return {
      resize(w, h) {
        [width, height] = [w, h];
      },
      draw(f, v) {
        if (xs.length !== v.stars) {
          [xs, ys, zs] = [new Float32Array(v.stars), new Float32Array(v.stars), new Float32Array(v.stars)];
          for (let i = 0; i < v.stars; i++) spawn(i);
        }
        // Every kick surges the ship forward.
        const target = (f.stop ? 0.02 : 0.15 + f.energy * 0.9 + f.rise * f.rise * 3 + f.impact * 2 + f.loudness * 0.3 + f.kick * 1.2) * v.speed;
        velocity += (target - velocity) * Math.min(1, f.dt * 6);
        // The roll and the stars' colour turn toward the next section's through the lead-in.
        const roll = pick(f, 3, 8);
        const rollWay = mix([0, 1, -1][roll.from]!, [0, 1, -1][roll.to]!, roll.p);
        const tint = pick(f, 2, 9);
        const white = mix(tint.from === 0 ? 1 : 0, tint.to === 0 ? 1 : 0, tint.p);
        angle += f.dt * rollWay * v.roll * (0.2 + f.energy);
        g.fillStyle = `rgba(0,0,0,${f.impact > 0.5 ? 0.4 : 0.9})`;
        g.fillRect(0, 0, width, height);
        if (f.impact > 0.6) {
          g.fillStyle = css(f.palette[0], (f.impact - 0.6) * 1.5, 30);
          g.fillRect(0, 0, width, height);
        }
        // A snare is a faint flash in the second colour.
        if (f.snare > 0.4) {
          g.fillStyle = css(f.palette[1], (f.snare - 0.4) * 0.2, 20);
          g.fillRect(0, 0, width, height);
        }
        const cx = width / 2;
        const cy = height / 2;
        const focal = Math.max(width, height) * 0.5;
        const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
        const move = velocity * f.dt;
        g.lineCap = "round";
        for (let i = 0; i < xs.length; i++) {
          const z0 = zs[i]!;
          const z1 = (zs[i] = z0 - move);
          if (z1 <= 0.02) {
            spawn(i, 1);
            continue;
          }
          const x = xs[i]! * cos - ys[i]! * sin;
          const y = xs[i]! * sin + ys[i]! * cos;
          const tail = Math.min(z1 + move * 6 * v.streak, 1);
          const [ax, ay] = [cx + (x / z1) * focal, cy + (y / z1) * focal];
          if (ax < -50 || ax > width + 50 || ay < -50 || ay > height + 50) {
            spawn(i, 1);
            continue;
          }
          const [bx, by] = [cx + (x / tail) * focal, cy + (y / tail) * focal];
          const near = 1 - z1;
          const alpha = Math.min(1, 0.15 + near * 0.8 + f.hat * 0.3);
          const [hue, saturation, lightness] = f.palette[i % 3]!;
          g.strokeStyle = css([hue, saturation * (1 - white), mix(Math.min(100, lightness + 20), 100, white)], alpha);
          g.lineWidth = Math.max(1, (width / 900) * (0.5 + near * 2.5) * (1 + f.kick * 0.8));
          g.beginPath();
          g.moveTo(bx, by);
          g.lineTo(ax, ay);
          g.stroke();
        }
      },
    };
  },
});

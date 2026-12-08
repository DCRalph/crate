import { blend, css, defineVisualiser, landing, mix } from "../engine";

/**
 * An oscilloscope with phosphor glow: the sound wave itself, drawn the way
 * an analogue scope would. Each section picks a display: an XY figure (the
 * wave against itself a moment later), a polar ring the wave runs round, or
 * stacked traces across the screen. The trace glows hotter on the beat and a
 * drop multiplies it.
 */
export const scope = defineVisualiser({
  id: "scope",
  name: "Scope",
  about: "The sound wave itself on a glowing analogue oscilloscope. Each section switches between an XY figure, a polar ring and stacked traces; beats burn it brighter, drops multiply it.",
  dials: {
    gain: { label: "Gain", min: 0.2, max: 2, step: 0.05, value: 0.8 },
    persistence: { label: "Persistence", min: 0.05, max: 0.9, step: 0.01, value: 0.3 },
    lag: { label: "XY lag", min: 1, max: 128, step: 1, value: 24 },
  },
  create(canvas) {
    const g = canvas.getContext("2d")!;
    let width = 1;
    let height = 1;
    let level = 0.1;
    return {
      resize(w, h) {
        [width, height] = [w, h];
        g.fillStyle = "#000";
        g.fillRect(0, 0, w, h);
      },
      draw(f, v) {
        g.globalCompositeOperation = "source-over";
        g.fillStyle = `rgba(0,0,0,${1 - v.persistence ** Math.min(3, f.dt * 60)})`;
        g.fillRect(0, 0, width, height);
        const wave = f.wave;
        const n = wave.length;
        // Gain follows the wave's recent level, recovering between hits, so quiet and loud masters
        // and the music under a kick all fill the screen; a soft clip keeps the hits in their lane.
        let sum = 0;
        for (let i = 0; i < n; i++) sum += wave[i]! * wave[i]!;
        const rms = Math.sqrt(sum / n);
        level += (rms - level) * (1 - Math.exp(-f.dt / (rms > level ? 0.05 : 0.12)));
        const gain = (v.gain * 0.35) / Math.max(0.01, level);
        const clip = (x: number) => Math.tanh(x * 1.5) / 1.5;
        const size = Math.min(width, height) * 0.42;
        g.globalCompositeOperation = "lighter";
        g.lineJoin = "round";
        // The lanes trade places each bar, gliding over its last beat to arrive on the downbeat.
        const laneOf = (copy: number, bar: number) => ((copy + bar) % 3) - 1;
        const gliding = landing(f.barPhase, 0.25);
        // The display (XY figure, polar ring or stacked traces), the next section's fading in through the lead-in.
        blend(f, 3, 13, (display, weight) => {
          // Stacked traces always show three; a drop triples the other displays.
          const copies = display === 2 || f.impact > 0.1 ? 3 : 1;
          for (let pass = 0; pass < 2; pass++) {
            g.lineWidth = Math.max(1, width / 900) * (pass ? 1.2 : 5 + f.kick * 8);
            for (let copy = 0; copy < copies; copy++) {
              g.strokeStyle = css(f.palette[copy % 3]!, (pass ? 0.9 : 0.15 + f.kick * 0.25) * weight, pass ? 25 + f.hat * 40 : 0);
              g.beginPath();
              for (let i = 0; i < n; i++) {
                const s = clip(wave[i]! * gain);
                let x: number;
                let y: number;
                if (display === 0) {
                  const turn = (copy * Math.PI * 2) / 3 + f.clock * 0.1;
                  const [px, py] = [s, clip(wave[(i + v.lag) % n]! * gain)];
                  x = width / 2 + (px * Math.cos(turn) - py * Math.sin(turn)) * size;
                  y = height / 2 + (px * Math.sin(turn) + py * Math.cos(turn)) * size;
                } else if (display === 1) {
                  const angle = (i / (n - 1)) * Math.PI * 2 + f.clock * 0.2;
                  const r = size * (0.55 + copy * 0.15 + s * 0.35);
                  x = width / 2 + Math.cos(angle) * r;
                  y = height / 2 + Math.sin(angle) * r;
                } else {
                  // Each trace a little later in the wave.
                  const lane = mix(laneOf(copy, f.bar), laneOf(copy, f.bar + 1), gliding);
                  const later = clip(wave[(i + copy * 37) % n]! * gain);
                  x = (i / (n - 1)) * width;
                  y = height / 2 + lane * height * 0.25 + later * height * 0.16;
                }
                if (i) g.lineTo(x, y);
                else g.moveTo(x, y);
              }
              if (display === 1) g.closePath();
              g.stroke();
            }
          }
        });
      },
    };
  },
});

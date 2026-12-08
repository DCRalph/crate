import { blend, css, defineVisualiser, landing, mix, pick } from "../engine";

/**
 * Light ribbons in the spirit of 2000s player visualisers: glowing curves
 * tracing Lissajous figures over their own fading trails. Each section gives
 * the figure a new shape and a new symmetry (plain, mirrored, four-way, or
 * beaded light), each phrase moves it somewhere new on the screen, beats
 * swell it, bars turn it, builds wind it tight and drops burst it open. It
 * knows what is coming: the next section's shape, the next bar's turn and the
 * next phrase's place all ease in ahead and land on their first beat.
 */
export const ribbons = defineVisualiser({
  id: "ribbons",
  name: "Ribbons",
  about: "Glowing curves on long trails, in the style of a 2000s player. Each section brings a new figure and symmetry, bars turn it, builds wind it tight, drops burst it.",
  dials: {
    count: { label: "Ribbons", min: 1, max: 8, step: 1, value: 3 },
    trail: { label: "Trail", min: 0.02, max: 0.4, step: 0.01, value: 0.1 },
    swell: { label: "Beat swell", min: 0, max: 1.5, step: 0.05, value: 0.6 },
    flow: { label: "Flow", min: 0.1, max: 3, step: 0.05, value: 1 },
    wander: { label: "Wander", min: 0, max: 1, step: 0.05, value: 0.5 },
  },
  create(canvas) {
    const g = canvas.getContext("2d")!;
    const shapes = [[3, 2], [5, 4], [4, 3], [5, 3], [7, 4], [2, 1], [7, 6]] as const;
    let width = 1;
    let height = 1;
    // How far bars have turned the figure, not counting the turn on its way for the next bar.
    let spin = 0;
    let lastBar = -1;
    let t = 0;
    /** The turn each bar brings: alternating, wider through a build. */
    const barTurn = (bar: number, rise: number) => (bar % 2 ? 0.35 : -0.35) * (1 + rise * 2);
    /** Where each phrase sets the figure on the screen. */
    const placeOf = (phrase: number, wander: number) => [Math.sin(phrase * 2.3) * 0.22 * wander, Math.cos(phrase * 1.7) * 0.16 * wander];
    return {
      resize(w, h) {
        [width, height] = [w, h];
        g.fillStyle = "#000";
        g.fillRect(0, 0, w, h);
      },
      draw(f, v) {
        const step = Math.min(3, f.dt * 60);
        g.globalCompositeOperation = "source-over";
        g.fillStyle = `rgba(0,0,0,${1 - (1 - v.trail * (f.stop ? 0.35 : 1)) ** step})`;
        g.fillRect(0, 0, width, height);
        // Each bar's turn swings in over the last beat of the bar before, so it lands on the downbeat.
        if (f.bar !== lastBar) {
          if (lastBar >= 0) spin += barTurn(f.bar, f.rise);
          lastBar = f.bar;
        }
        const turn = spin + barTurn(f.bar + 1, f.rise) * landing(f.barPhase, 0.25);
        // The figure glides to the next phrase's place over its last two bars.
        const [here, there] = [placeOf(f.phrase, v.wander), placeOf(f.phrase + 1, v.wander)];
        const moving = landing(f.phrasePhase, 0.25);
        const cx = width / 2 + mix(here[0]!, there[0]!, moving) * width;
        const cy = height / 2 + mix(here[1]!, there[1]!, moving) * height;
        // The figure's shape morphs into the next section's through the lead-in.
        const shape = pick(f, shapes.length, 1);
        const ratio = [0, 1].map((i) => mix(shapes[shape.from]![i]!, shapes[shape.to]![i]!, shape.p));
        g.globalCompositeOperation = "lighter";
        // Ribbons fade in and out as energy changes rather than popping.
        const count = Math.max(1, (v.count + f.energy * 2) * (1 + f.impact));
        // The kick swells the figure and kicks it forward; the loudness sets its pace.
        const size = Math.min(width, height) * (0.24 + f.energy * 0.25 + (f.pulse * 0.03 + f.kick * 0.09) * v.swell) * (1 - f.rise * 0.3);
        t += f.dt * v.flow * (0.35 + f.energy * 0.6 + f.rise + f.loudness * 0.4 + f.kick * 0.8);
        const unit = width / 1600;
        g.lineCap = "round";
        const glow = 0.2 + f.loudness * 0.35 + (f.pulse * 0.1 + f.kick * 0.35) * v.swell + f.hat * 0.2 + f.impact * 0.5;
        for (let r = 0; r < Math.ceil(count); r++) {
          const offset = (r / count) * Math.PI * 2;
          const colour = f.palette[r % 3]!;
          const angle = turn + offset * 0.2;
          const fade = Math.min(1, count - r);
          const points: [number, number][] = [];
          for (let s = 0; s <= 240; s++) {
            const a = (s / 240) * Math.PI * 2;
            const x = Math.sin(ratio[0]! * a + t + offset) * (1 + 0.15 * Math.sin(t * 0.7 + r));
            const y = Math.sin(ratio[1]! * a + t * 1.3 + offset * 0.5);
            // Snares shiver the line.
            const wobble = (1 + f.bands[(s >> 3) % f.bands.length]! * 0.25 * v.swell + f.snare * 0.05 * Math.sin(s * 0.6 + t * 9)) * size;
            points.push([(x * Math.cos(angle) - y * Math.sin(angle)) * wobble, (x * Math.sin(angle) + y * Math.cos(angle)) * 0.8 * wobble]);
          }
          // How the figure is repeated (once, mirrored, four ways, or as beads of light), cross-faded into the next section's.
          blend(f, 4, 2, (symmetry, weight) => {
            const copies = symmetry === 2 ? 4 : symmetry === 1 ? 2 : 1;
            const shrink = copies > 1 ? 0.8 : 1;
            const alpha = fade * weight;
            g.setLineDash(symmetry === 3 ? [2, 14 * unit] : []);
            for (let copy = 0; copy < copies; copy++) {
              const flip = copy % 2 ? -1 : 1;
              const rot = copies === 4 ? (Math.floor(copy / 2) * Math.PI) / 2 : 0;
              g.beginPath();
              points.forEach(([x, y], i) => {
                const X = cx + flip * (x * Math.cos(rot) - y * Math.sin(rot)) * shrink;
                const Y = cy + (x * Math.sin(rot) + y * Math.cos(rot)) * shrink;
                if (i) g.lineTo(X, Y);
                else g.moveTo(X, Y);
              });
              g.strokeStyle = css(colour, Math.min(1, glow * 0.5) * alpha);
              g.lineWidth = (symmetry === 3 ? 10 : 6 + f.bass * 10 + f.kick * 10) * unit * (1 + f.impact);
              g.stroke();
              g.strokeStyle = css(colour, Math.min(1, glow) * alpha, 15 + f.brightness * 20);
              g.lineWidth = Math.max(1, (symmetry === 3 ? 4 : 1.5) * unit);
              g.stroke();
            }
          });
        }
        g.setLineDash([]);
      },
    };
  },
});

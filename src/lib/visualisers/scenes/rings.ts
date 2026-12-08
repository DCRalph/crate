import { css, defineVisualiser, mix, pick, vary } from "../engine";

/**
 * Minimal and exact: every beat sends out a ring that grows and fades, the
 * bar's first beat a heavier one in the section's main colour. Snares heard
 * in the audio send smaller rings from around the edge and hats scatter
 * sparks, so fills and rolls show even off the grid. Each section picks
 * where beat rings spring from (the centre, the four corners in turn, or
 * points across a grid) and drops fire a burst of rings at once.
 */
export const rings = defineVisualiser({
  id: "rings",
  name: "Rings",
  about: "Every beat sends out a ring, every bar a heavier one, snares smaller rings round the edge and hats sparks. Each section picks where beats spring from: the centre, the corners or a grid. Drops fire a burst.",
  dials: {
    life: { label: "Life in beats", min: 1, max: 8, step: 0.5, value: 3 },
    reach: { label: "Reach", min: 0.2, max: 1.5, step: 0.05, value: 0.7 },
    weight: { label: "Weight", min: 0.5, max: 6, step: 0.1, value: 2.5 },
  },
  create(canvas) {
    const g = canvas.getContext("2d")!;
    let width = 1;
    let height = 1;
    /** A ring: where and when it was born, how far it reaches and how long it lives (both against a beat ring's). */
    type Ring = { x: number; y: number; born: number; heavy: boolean; colour: string; reach: number; life: number };
    let live: Ring[] = [];
    let lastBeat = -1;
    let lastImpact = 0;
    let [lastSnare, lastHat, struck] = [0, 0, 0];
    return {
      resize(w, h) {
        [width, height] = [w, h];
      },
      draw(f, v) {
        const now = f.clock;
        /** Where a beat's ring springs from in a layout: the centre, the corners in turn, or across a grid. */
        const placeIn = (layout: number, index: number): [number, number] => {
          if (layout === 1) return [[0.2, 0.25], [0.8, 0.25], [0.8, 0.75], [0.2, 0.75]][index % 4] as [number, number];
          if (layout === 2) return [0.2 + 0.3 * vary(index, 3, 18), 0.25 + 0.25 * vary(index, 3, 19)];
          return [0.5, 0.5];
        };
        // Through the lead-in, rings spring from partway to where the next section's will.
        const layout = pick(f, 3, 17);
        const spring = (heavy: boolean, index: number) => {
          const [here, there] = [placeIn(layout.from, index), placeIn(layout.to, index)];
          const [x, y] = [mix(here[0], there[0], layout.p), mix(here[1], there[1], layout.p)];
          live.push({ x: x * width, y: y * height, born: now, heavy, colour: css(heavy ? f.palette[0] : f.palette[1], 1, heavy ? 10 : 0), reach: 1, life: 1 });
        };
        // Heard hits, each from its own place: snares round the edge, hats anywhere.
        const heard = (reach: number, life: number, colour: string) => {
          struck++;
          const angle = vary(struck, 12, 20) * (Math.PI / 6);
          const out = reach > 0.3 ? 0.36 : 0.1 + vary(struck, 8, 21) * 0.05;
          live.push({ x: width / 2 + Math.cos(angle) * out * width, y: height / 2 + Math.sin(angle) * out * height * 1.4, born: now, heavy: false, colour, reach, life });
        };
        if (f.snare > lastSnare + 0.3) heard(0.45 * f.snare, 0.6, css(f.palette[2], 1, 35));
        if (f.hat > lastHat + 0.3) heard(0.08, 0.25, css(f.palette[1], 1, 40));
        [lastSnare, lastHat] = [f.snare, f.hat];
        if (f.beat !== lastBeat && f.beat >= 0 && !f.stop) {
          lastBeat = f.beat;
          spring(f.barBeat === 0, f.beat);
        }
        if (f.impact > 0.9 && lastImpact <= 0.9) for (let k = 0; k < 6; k++) live.push({ x: width / 2, y: height / 2, born: now - k * 0.08, heavy: true, colour: css(f.palette[k % 3]!, 1, 15), reach: 1, life: 1 });
        lastImpact = f.impact;
        const life = v.life * f.beatLength;
        live = live.filter((ring) => now - ring.born < life * ring.life);
        g.fillStyle = "#000";
        g.fillRect(0, 0, width, height);
        const reach = Math.min(width, height) * v.reach;
        for (const ring of live) {
          const age = (now - ring.born) / (life * ring.life);
          const r = reach * ring.reach * (1 - (1 - age) ** 3);
          // A heavy ring opens with a flash of colour inside it.
          if (ring.heavy && age < 0.35) {
            g.fillStyle = ring.colour;
            g.globalAlpha = (0.35 - age) * 0.5;
            g.beginPath();
            g.arc(ring.x, ring.y, Math.max(0.5, r), 0, Math.PI * 2);
            g.fill();
          }
          g.strokeStyle = ring.colour;
          g.globalAlpha = (1 - age) ** 1.2;
          g.lineWidth = Math.max(1, width / 900) * v.weight * (ring.heavy ? 3 : 1) * (1 - age * 0.6) * (1 + (ring.heavy ? f.kick : 0));
          g.beginPath();
          g.arc(ring.x, ring.y, Math.max(0.5, r), 0, Math.PI * 2);
          g.stroke();
        }
        g.globalAlpha = 1;
        // A dot at each spring point, lit by the level.
        g.fillStyle = css(f.palette[0], 0.4 + f.level * 0.6, 20);
        const dot = Math.max(2, width / 400) * (1 + f.pulse);
        for (const ring of live.filter((ring) => ring.reach === 1).slice(-4)) g.fillRect(ring.x - dot / 2, ring.y - dot / 2, dot, dot);
      },
    };
  },
});

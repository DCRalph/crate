import { defineVisualiser, mix, pick, vary } from "../engine";
import { studio } from "../studio";

/**
 * Drops on black water. Every beat is one, the bar's first a heavier one, and
 * their rings run out, cross and add up as rings on water do, over a surface
 * that gives back coloured lights hung above it. Snares fall small round the
 * edge and hats prick it. Each section picks where beats fall (the middle,
 * the corners in turn, or across a grid), a stop leaves the water to settle,
 * and a drop lands all at once.
 */
export const rings = defineVisualiser({
  id: "rings",
  name: "Rings",
  about: "Beats fall as drops on black water and their rings cross and add up under coloured lights. Downbeats fall heavy, snares round the edge, hats prick it; stops let it settle.",
  dials: {
    life: { label: "Life in beats", min: 1, max: 10, step: 0.5, value: 5 },
    speed: { label: "Speed", min: 0.2, max: 2, step: 0.05, value: 0.8 },
    depth: { label: "Wave height", min: 0.2, max: 3, step: 0.05, value: 1 },
    tilt: { label: "Tilt", min: 0, max: 1, step: 0.05, value: 0.55 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 1.5e6 });
    const water = gpu.shade(fragment);
    const most = 18;
    /** Drops on the water: where (x, y), when, and how heavy. */
    const drops = new Float32Array(most * 4);
    drops.fill(-99);
    const ages = new Float32Array(most * 4);
    let [next, lastBeat, lastImpact, lastSnare, lastHat, struck] = [0, -1, 0, 0, 0, 0];
    const fall = (x: number, y: number, born: number, heavy: number) => {
      drops.set([x, y, born, heavy], next * 4);
      next = (next + 1) % most;
    };
    return {
      resize: gpu.resize,
      draw(f, v) {
        gpu.listen(f);
        const now = f.clock;
        const placeIn = (layout: number, index: number): [number, number] => {
          if (layout === 1) return [[-0.62, 0.36], [0.62, 0.36], [0.62, -0.36], [-0.62, -0.36]][index % 4] as [number, number];
          if (layout === 2) return [-0.7 + 0.7 * vary(index, 3, 18), -0.38 + 0.38 * vary(index, 3, 19)];
          return [0, 0];
        };
        const layout = pick(f, 3, 17);
        if (f.beat !== lastBeat && f.beat >= 0 && !f.stop) {
          lastBeat = f.beat;
          const [here, there] = [placeIn(layout.from, f.beat), placeIn(layout.to, f.beat)];
          fall(mix(here[0], there[0], layout.p), mix(here[1], there[1], layout.p), now, f.barBeat === 0 ? 1 : 0.55);
        }
        const heard = (out: number, heavy: number) => {
          struck++;
          const angle = vary(struck, 12, 20) * (Math.PI / 6);
          fall(Math.cos(angle) * out * 1.3, Math.sin(angle) * out * 0.8, now, heavy);
        };
        if (f.snare > lastSnare + 0.3) heard(0.62, 0.34 * f.snare);
        if (f.hat > lastHat + 0.35) heard(0.15 + vary(struck, 8, 21) * 0.09, 0.13);
        [lastSnare, lastHat] = [f.snare, f.hat];
        if (f.impact > 0.9 && lastImpact <= 0.9) for (let k = 0; k < 5; k++) fall(0, 0, now - k * 0.11, 1.3 - k * 0.12);
        lastImpact = f.impact;
        for (let i = 0; i < most; i++) {
          ages[i * 4] = drops[i * 4]!;
          ages[i * 4 + 1] = drops[i * 4 + 1]!;
          ages[i * 4 + 2] = (now - drops[i * 4 + 2]!) / (v.life * Math.min(0.7, f.beatLength));
          ages[i * 4 + 3] = drops[i * 4 + 3]!;
        }
        water({ drops: ages, reach: v.speed * v.life * Math.min(0.7, f.beatLength) * 0.62, depth: v.depth, tilt: v.tilt });
        gpu.finish({ glow: 0.6 + f.kick * 0.2, vignette: 0.45, fringe: 0.002 + f.impact * 0.012 });
      },
      dispose: gpu.dispose,
    };
  },
});

const fragment = `
uniform vec4 drops[18]; uniform float reach, depth, tilt;

// What hangs over the water: long lamps in the section's colours, a cool haze, and a round one the kick lights.
vec3 above(vec3 d) {
  vec2 q = d.xz / max(d.y, 0.08);
  vec3 col = c * 0.10 + mix(c, a, 0.4) * 0.14 * smoothstep(1.4, 0.0, length(q));
  q = turn(0.35 + clock * 0.02) * q;
  float bars1 = 0.0;
  col += a * smoothstep(0.11, 0.03, abs(q.x - 0.42)) * smoothstep(1.5, 1.1, abs(q.y)) * (1.1 + energy * 1.2 + kick * 0.5);
  col += b * smoothstep(0.11, 0.03, abs(q.x + 0.42)) * smoothstep(1.5, 1.1, abs(q.y)) * (1.1 + energy * 1.2 + snare * 0.6);
  col += (a * 0.4 + 0.6) * smoothstep(0.045, 0.0, abs(length(q) - 0.95)) * (0.12 + hat * 0.4 + rise * 1.2);
  col += (b * 0.3 + 0.7) * smoothstep(0.16, 0.05, length(q)) * (0.15 + kick * 2.2 + impact * 4.0);
  return col;
}
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * res) / min(res.x, res.y);
  // Looking down at the water, leaning back by the tilt.
  float lean = tilt * 1.05;
  vec3 ro = vec3(0.0, 1.45 * cos(lean), -1.45 * sin(lean));
  vec3 ahead = normalize(-ro), right = vec3(1.0, 0.0, 0.0), up = cross(ahead, right);
  vec3 rd = normalize(ahead * 1.35 + right * uv.x + up * uv.y);
  float t = ro.y / max(0.02, -rd.y);
  vec2 p = (ro + rd * t).xz;
  float far = smoothstep(2.2, 7.0, t);
  vec2 slope = vec2(0.0);
  float lit = 0.0, crest = 0.0;
  for (int i = 0; i < 18; i++) {
    float age = drops[i].z;
    if (age < 0.0 || age > 1.0) continue;
    vec2 off = p - drops[i].xy;
    float r = length(off) + 0.0001, heavy = drops[i].w;
    // The front runs out and slows; behind it the waves it left, shorter for a lighter drop.
    float front = reach * (1.0 - pow(1.0 - age, 1.7));
    float x = r - front;
    float k = mix(74.0, 34.0, sat(heavy));
    float span = 0.10 + 0.16 * heavy * age + 0.05;
    float env = exp(-x * x / (span * span) * (x > 0.0 ? 9.0 : 1.0)) * heavy * pow(1.0 - age, 1.4) / sqrt(1.0 + r * 5.0);
    slope += off / r * cos(x * k) * env * k * 0.017;
    crest += pow(sat(0.5 + 0.5 * sin(x * k)), 4.0) * env;
    // The drop itself, for a moment.
    lit += heavy * exp(-r * r * mix(300.0, 60.0, sat(age * 6.0))) * exp(-age * 16.0);
  }
  // A little life in the water between beats.
  vec2 q = p * 3.0;
  slope += (vec2(noise(q + clock * 0.35), noise(q + 31.0 - clock * 0.3)) - 0.5) * (0.035 + bass * 0.03) + (vec2(noise(q * 4.0 + clock), noise(q * 4.0 + 9.0 - clock)) - 0.5) * treble * 0.03;
  vec3 n = normalize(vec3(-slope.x * depth, 1.0, -slope.y * depth));
  vec3 d = reflect(rd, n);
  d.y = abs(d.y);
  float fresnel = 0.10 + 0.90 * pow(1.0 - sat(dot(n, -rd)), 4.0);
  vec3 col = above(d) * (fresnel + 0.28) * 1.5;
  // Light from the drops, carried in the crests.
  col += (a * 1.1 + b * 0.25) * crest * 1.5 * (0.6 + kick * 0.8) + (a * 0.6 + 0.6) * lit * 1.8;
  col += c * 0.05;
  col *= 1.0 - far * 0.85;
  gl_FragColor = vec4(col, 1.0);
}`;

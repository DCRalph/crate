import { defineVisualiser, pick } from "../engine";
import { studio } from "../studio";

/**
 * A flower of light, petal over petal. Its rings open from the middle, each
 * lit by its own part of the spectrum, and a kick passes out through them one
 * after another. A build closes it to a bud with the light shut inside, and a
 * drop throws it open. Each section grows another kind (a rose, a lotus or a
 * many-petalled dahlia), and the next one's petals show through before it.
 */
export const bloom = defineVisualiser({
  id: "bloom",
  name: "Bloom",
  about: "A flower of light. Every ring of petals is a band of the spectrum and kicks pass out through them; builds close it to a bud, drops throw it open. Sections grow a rose, a lotus or a dahlia.",
  dials: {
    turn: { label: "Turn", min: 0, max: 2, step: 0.05, value: 0.5 },
    pulse: { label: "Beat pulse", min: 0, max: 2, step: 0.05, value: 1 },
    light: { label: "Light within", min: 0, max: 2, step: 0.05, value: 1 },
    pollen: { label: "Pollen", min: 0, max: 2, step: 0.05, value: 1 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 1.6e6, rows: 8 });
    const flower = gpu.shade(fragment);
    let [spin, open] = [0, 0.7];
    return {
      resize: gpu.resize,
      draw(f, v) {
        gpu.listen(f);
        spin += f.dt * v.turn * (0.05 + f.energy * 0.16 + f.impact * 0.5 + f.kick * 0.1);
        const target = f.stop ? 0.16 : (0.62 + f.energy * 0.45 + f.loudness * 0.08) * (1 - f.rise * 0.72) + f.impact * 0.42;
        // It springs open faster than it closes.
        open += (target - open) * Math.min(1, f.dt * (target > open ? 9 : 2.5));
        const kind = pick(f, 3, 5);
        flower({ spin, open, beat: v.pulse, within: v.light, pollen: v.pollen, from: kind.from, to: kind.to, turned: kind.p });
        gpu.finish({ glow: 0.55 + f.rise * 0.5 + f.kick * 0.15, vignette: 0.35, fringe: 0.002 + f.impact * 0.012 });
      },
      dispose: gpu.dispose,
    };
  },
});

const fragment = `
uniform float spin, open, beat, within, pollen, from, to, turned;

// How wide a petal is along its length: a rose's round and full, a lotus's pointed, a dahlia's a narrow spoon.
float girth(float kind, float u) {
  if (kind < 0.5) return pow(sat(u), 0.55) * pow(sat(1.0 - pow(u, 5.0)), 0.5) * 1.05;
  if (kind < 1.5) return pow(sat(u), 0.75) * pow(sat(1.0 - u), 0.62) * 1.75;
  return pow(sat(u), 0.9) * pow(sat(1.0 - pow(u, 3.0)), 0.6) * 1.15;
}
vec3 grown(float kind, vec2 p) {
  float r = length(p), an = atan(p.y, p.x);
  float count = kind < 0.5 ? 5.0 : kind < 1.5 ? 9.0 : 17.0;
  float full = kind < 0.5 ? 1.55 : kind < 1.5 ? 1.25 : 1.2;
  float px = 1.5 / min(res.x, res.y);
  vec3 col = vec3(0.0);
  float wedge = 2.0 * PI / count;
  // Ring by ring from the outside in, each laid over the last.
  for (int i = 0; i < 11; i++) {
    float k = float(i) / 10.0;
    float passing = past(0.06, k < 0.0 ? 0.0 : (1.0 - k) * 5.0);
    float level1 = heard((1.0 - k) * 0.85 + 0.05);
    float wide = mix(1.06, 0.13, pow(k, 0.72)) * mix(0.30 + 0.35 * k, 1.0, sat(open)) * (1.0 + max(0.0, open - 1.0) * 0.5);
    wide *= 1.0 + (pow(passing, 3.0) * 0.07 + level1 * 0.05) * beat;
    if (r > wide * 1.02) continue;
    float inner = mix(1.06, 0.13, pow(min(1.0, k + 0.1), 0.72)) * mix(0.30 + 0.35 * k, 1.0, sat(open));
    float at1 = an + spin * (1.0 + k * 0.8) + float(i) * wedge * 0.382 + sin(float(i) * 4.1) * 0.05;
    float id = floor(at1 / wedge);
    float mid = at1 - (id + 0.5) * wedge;
    for (int j = -1; j <= 1; j++) {
      float off = mid - float(j) * wedge;
      if (abs(off) > 1.5) continue;
      float own = hash(vec2(mod(id + float(j), count), float(i)));
      float long1 = wide * (0.93 + 0.07 * own);
      float u = r * cos(off) / long1;
      if (u <= 0.0 || u >= 1.0) continue;
      float broad = long1 * tan(min(1.3, wedge * 0.5 * full)) * girth(kind, u) * 0.62;
      // Ruffled at the edge.
      broad *= 1.0 + 0.05 * sin(u * 19.0 + own * 20.0) * u;
      float w = r * sin(off) / max(broad, 0.0001);
      float edge = (1.0 - abs(w)) * broad;
      float mask = smoothstep(0.0, px * 1.6, edge) * smoothstep(0.0, px * 1.6, (1.0 - u) * long1);
      if (mask <= 0.0) continue;
      // Light comes through it: strongest near the root, where the bud holds it, and along the rim.
      float shade1 = smoothstep(inner * 0.55, inner * 1.05, r + 0.02);
      float roll = 0.62 + 0.38 * w * (own > 0.5 ? 1.0 : -1.0);
      float veins = 0.86 + 0.14 * sin(w * 17.0 + sin(u * 5.0) * 2.0) * smoothstep(0.1, 0.6, u);
      float rib = exp(-abs(w) * 9.0) * 0.25;
      vec3 skin = mix(c * 1.5, a, smoothstep(0.1, 0.65, u));
      skin = mix(skin, b, smoothstep(0.55, 1.0, u + (own - 0.5) * 0.25) * 0.85);
      skin = mix(skin, mix(b, a, own), k * 0.35);
      float lit = 0.10 + 0.95 * pow(level1, 1.8) + pow(passing, 4.0) * 0.8 * beat;
      vec3 face = skin * (roll * veins + rib) * mix(0.16, 1.0, shade1) * (0.28 + lit);
      face += (skin * 0.6 + 0.4 * b) * exp(-edge / (0.006 + 0.004 * long1)) * (0.22 + lit * 0.65 + hat * 0.25) * smoothstep(0.15, 0.7, u);
      face += (a * 0.7 + b * 0.5 + 0.15) * exp(-r * mix(9.0, 4.0, rise)) * within * (0.25 + kick * 0.5 + rise * 1.3);
      col = mix(col, face, mask);
    }
  }
  return col;
}
void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * res) / min(res.x, res.y);
  p *= 1.75;
  float r = length(p);
  // The dark it grows in, warmed by it.
  vec3 col = c * 0.05 + (a * 0.6 + c) * 0.16 * exp(-r * 1.5) * (0.6 + loudness * 0.6 + kick * 0.4 + impact * 2.0);
  // Pollen going up and out.
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float scale = 5.0 + fi * 3.5;
    vec2 q = p * scale - vec2(sin(clock * 0.2 + fi) * 0.6, clock * (0.35 + fi * 0.15));
    vec2 id = floor(q);
    vec2 o = hash2(id + fi * 17.0);
    float d = length(fract(q) - 0.2 - o * 0.6);
    col += mix(b, vec3(1.0), 0.3) * exp(-d * d * (420.0 - fi * 60.0)) * step(0.62, o.x) * (0.25 + hat * 1.4 + impact * 2.0) * pollen * (0.5 + 0.5 * sin(clock * 2.0 + o.y * 30.0));
  }
  vec3 flower = grown(from, p);
  if (turned > 0.0) flower = mix(flower, grown(to, p), turned);
  float body = step(0.0001, dot(flower, vec3(1.0)));
  col = mix(col, flower, body);
  // The heart.
  float heart = 0.10 * (0.7 + 0.3 * sat(open)) * (1.0 + kick * 0.15 * beat);
  float seeds = 0.6 + 0.4 * sin(r * 190.0) * sin(atan(p.y, p.x) * 21.0 + r * 60.0);
  col = mix(col, (b * 1.2 + 0.45) * seeds * (0.5 + kick * 0.9 + rise * 2.0 + level * 0.6) * within, smoothstep(heart, heart * 0.72, r));
  gl_FragColor = vec4(col, 1.0);
}`;

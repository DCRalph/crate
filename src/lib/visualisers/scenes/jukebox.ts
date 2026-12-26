import { defineVisualiser, pick } from "../engine";
import { studio } from "../studio";

/**
 * The front of an old jukebox at night: nested arches of glass tube, each lit
 * from its feet by its own part of the spectrum, with bubbles running up both
 * sides to meet at the top. Kicks send light up through the tubes and flare
 * the pleated grille behind them. Each section sets the tubes another way
 * (arches, a row like an organ's, or whole rings), a build fills them with
 * bubbles and a drop floods them with light.
 */
export const jukebox = defineVisualiser({
  id: "jukebox",
  name: "Jukebox",
  about: "Arches of glass tube lit from their feet, each by its part of the spectrum, bubbles running up to meet at the top, a pleated grille flaring behind. Sections set them as arches, organ pipes or rings.",
  dials: {
    tubes: { label: "Tubes", min: 3, max: 9, step: 1, value: 6 },
    bubbles: { label: "Bubbles", min: 0, max: 2, step: 0.05, value: 1 },
    speed: { label: "Bubble speed", min: 0.2, max: 3, step: 0.05, value: 1 },
    grille: { label: "Grille", min: 0, max: 2, step: 0.05, value: 1 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 1.9e6, rows: 8 });
    const front = gpu.shade(fragment);
    let up = 0;
    return {
      resize: gpu.resize,
      draw(f, v) {
        gpu.listen(f);
        up += f.dt * v.speed * (0.16 + f.energy * 0.35 + f.rise * 0.7 + f.impact * 0.8 + f.kick * 0.25) * (f.stop ? 0.15 : 1);
        const way = pick(f, 3, 43);
        front({ up, tubes: v.tubes, bubbles: v.bubbles, grille: v.grille, from: way.from, to: way.to, turned: way.p });
        gpu.finish({ glow: 0.65 + f.kick * 0.2 + f.impact * 0.3, vignette: 0.4, fringe: f.impact * 0.008 });
      },
      dispose: gpu.dispose,
    };
  },
});

const fragment = `
uniform float up, tubes, bubbles, grille, from, to, turned;

// Light and glass at one place in a tube: x across it (-1 to 1), s how far up it is, long1 its length, own its number (0 to 1).
vec3 tube(float x, float s, float long1, float own, float id, float px, float wide) {
  float edge = smoothstep(1.0, 1.0 - px / wide * 1.5, abs(x));
  if (edge <= 0.0) return vec3(0.0);
  float z = sqrt(max(0.0, 1.0 - x * x));
  float level1 = heard(own * 0.86 + 0.03);
  vec3 hue = ramp(0.42 + own * 0.58);
  // Lit from the foot: the light dies going up, unless its band is loud enough to carry it, and kicks run through it.
  float reach = 0.25 + level1 * 1.5;
  float body = exp(-s / (reach * 0.9)) * (0.35 + level1 * 1.5) + 0.05 + pow(past(own * 0.86 + 0.03, s * 9.0), 4.0) * 1.0 + pow(past(0.05, s * 7.0), 5.0) * 0.35;
  body += impact * 1.4;
  vec3 col = hue * body * (0.30 + 0.75 * z) + hue * hue * body * body * 0.3;
  // Two streams of bubbles, each its own size and pace. Up close a bubble is dark at its rim and holds a bright spot.
  for (int k = 0; k < 2; k++) {
    float fk = float(k);
    float size = mix(3.1, 5.2, fk) ;
    float flow = s / wide / size - up * (3.4 + fk * 1.9) * (0.85 + 0.3 * hash1(id * 3.1 + fk));
    float cell = floor(flow);
    vec2 h = hash2(vec2(cell, id * 7.0 + fk * 31.0));
    float here = step(h.x, (0.42 + energy * 0.3 + rise * 0.5 + treble * 0.2) * bubbles);
    float big = (0.20 + 0.34 * h.y * h.y) * (1.0 - fk * 0.35);
    float side = (h.y * 1.7 - 0.85) * (0.86 - big) + sin(s * 30.0 + h.x * 20.0) * 0.09;
    vec2 q = vec2(x - side, (fract(flow) - 0.5) * size);
    float d = length(q) / big;
    if (here > 0.5 && d < 1.0) {
      float rim = smoothstep(0.55, 0.95, d) * smoothstep(1.0, 0.93, d);
      float spot = exp(-dot(q / big - vec2(-0.3, 0.38), q / big - vec2(-0.3, 0.38)) * 16.0);
      float low = smoothstep(0.1, -0.8, q.y / big) * smoothstep(1.0, 0.6, d);
      col = col * (1.0 - rim * 0.45 + 0.25 * (1.0 - d)) + (hue * 0.55 + 0.45) * (spot * 1.9 + low * 0.7 + rim * 0.12) * (0.25 + body * 0.9);
    }
  }
  // The glass: bright at its edges, and one long highlight down it.
  float fresnel = pow(1.0 - z, 2.5);
  col += (hue * 0.6 + 0.4) * fresnel * (0.10 + body * 0.35);
  col += vec3(0.9, 0.95, 1.0) * (exp(-pow((x + 0.48) * 9.0, 2.0)) * 0.10 + exp(-pow((x - 0.62) * 14.0, 2.0)) * 0.04);
  // Chrome at the foot, and a collar now and then.
  float collar = smoothstep(wide * 1.5, wide * 1.35, s);
  vec3 chrome = mix(vec3(0.03), vec3(0.75, 0.82, 0.85), pow(0.5 + 0.5 * sin(x * 5.0 + 1.0), 3.0)) * (0.35 + 0.65 * z) + hue * body * 0.25;
  col = mix(col, chrome * 0.8, collar);
  return col * edge;
}
vec3 pleats(vec2 p, float r, float an) {
  float folds = an * 30.0;
  float fold = 0.5 + 0.5 * cos(folds);
  float fall = exp(-r * 3.2);
  vec3 col = mix(c, a, 0.5 + 0.5 * sin(an * 5.0 + clock * 0.1)) * (0.16 + 0.84 * fold) * fall * (0.10 + loudness * 0.22 + kick * 0.9 + impact * 1.6);
  col += (b * 0.7 + 0.3) * pow(fold, 6.0) * exp(-r * 7.0) * (0.10 + mid * 0.5 + kick * 0.6);
  return col * grille;
}
vec3 build1(float kind, vec2 p, float px) {
  float n = tubes;
  vec3 col = vec3(0.0);
  if (kind < 0.5) {
    // Arches on straight legs.
    vec2 q = p - vec2(0.0, -0.02);
    float r = q.y > 0.0 ? length(q) : abs(q.x);
    float outer = 0.455, pitch = 0.31 / n, wide = pitch * 0.43;
    float at = (outer - r) / pitch;
    float id = floor(at);
    float legs = 0.44;
    // From the foot up the leg and over to the top.
    float mine = outer - (id + 0.5) * pitch;
    float s = q.y > 0.0 ? legs + mine * (PI * 0.5 - abs(atan(q.x, q.y))) : legs + q.y;
    float x = (fract(at) - 0.5) * pitch / wide;
    float mirrored = q.x < 0.0 ? 1.0 : 0.0;
    float inside = outer - n * pitch;
    if (id >= 0.0 && id < n) {
      // Dark wood between the tubes, warmed by them.
      vec3 own = ramp(0.42 + (id + 0.5) / n * 0.58);
      col = own * 0.035 * (0.3 + heard((id + 0.5) / n * 0.86)) + own * exp(-(abs(x) - 1.0) * 3.0) * 0.05 * step(1.0, abs(x)) * (0.3 + heard((id + 0.5) / n * 0.86) * 2.0);
      if (s > 0.0) col += tube(q.x < 0.0 ? x : -x, s, legs + mine * PI * 0.5, (id + 0.5) / n, id + mirrored * 20.0, px, wide);
    } else if (id >= n) {
      vec2 g = q - vec2(0.0, 0.0);
      col = pleats(g, length(g), atan(g.x, g.y));
      // A chrome lip where the grille is let in.
      float lip = smoothstep(0.008, 0.002, abs(inside - r - 0.006));
      col += vec3(0.7, 0.8, 0.82) * lip * (0.12 + 0.5 * pow(0.5 + 0.5 * sin(atan(q.x, q.y) * 3.0 + 0.6), 4.0)) + a * lip * kick * 0.4;
    } else {
      float out1 = r - outer;
      col = mix(a, c, 0.5) * exp(-out1 * 7.0) * 0.12 * (0.4 + loudness + kick * 0.5);
      float lip = smoothstep(0.007, 0.002, abs(out1 - 0.010));
      col += vec3(0.7, 0.8, 0.82) * lip * (0.10 + 0.6 * pow(0.5 + 0.5 * sin(atan(q.x, q.y) * 2.0 + 1.1), 6.0));
    }
    // The floor it stands on.
    float under = -(p.y + 0.46);
    if (under > 0.0) col *= 0.25 * exp(-under * 10.0);
    return col;
  }
  if (kind < 1.5) {
    // A row of pipes, bass in the middle and tallest there.
    float n2 = n * 2.0 + 1.0;
    float span = 0.5 * res.x / min(res.x, res.y) * 0.9;
    float pitch = 2.0 * span / n2, wide = pitch * 0.40;
    float at = (p.x + span) / pitch, id = floor(at);
    if (id < 0.0 || id >= n2) return col;
    float own = abs((id + 0.5) / n2 * 2.0 - 1.0);
    float x = (fract(at) - 0.5) * pitch / wide;
    float s = p.y + 0.40;
    float high = 0.84 - own * own * 0.34;
    vec3 hue = ramp(0.42 + own * 0.58);
    float level1 = heard(own * 0.86 + 0.03);
    col = hue * 0.03 * (0.4 + level1) * exp(-abs(p.y) * 2.0) + hue * exp(-(abs(x) - 1.0) * 2.0) * 0.06 * step(1.0, abs(x)) * level1 * step(0.0, s);
    // Domed at the top.
    float over = s - high;
    float x2 = over > 0.0 ? length(vec2(x, over / wide)) * sign(x + 0.0001) : x;
    if (s > 0.0) col += tube(x2, min(s, high + wide * 0.8), high, own, id, px, wide);
    if (s < 0.0) col = (col + tube(x, -s * 1.3 + 0.10, high, own, id, px + 0.004, wide) * 0.30) * exp(s * 16.0);
    return col;
  }
  // Whole rings, bubbles running up both sides.
  float r = length(p), outer = 0.47, pitch = 0.33 / n, wide = pitch * 0.43;
  float at = (outer - r) / pitch, id = floor(at);
  if (id >= 0.0 && id < n) {
    float mine = outer - (id + 0.5) * pitch;
    float s = mine * (PI - abs(atan(p.x, p.y))) + wide * 1.6;
    float x = (fract(at) - 0.5) * pitch / wide;
    float own = (id + 0.5) / n;
    vec3 hue = ramp(0.42 + own * 0.58);
    col = hue * exp(-(abs(x) - 1.0) * 3.0) * 0.06 * step(1.0, abs(x)) * (0.3 + heard(own * 0.86) * 2.0);
    col += tube(p.x < 0.0 ? x : -x, s, mine * PI, own, id + (p.x < 0.0 ? 20.0 : 0.0), px, wide);
  } else if (id >= n) col = pleats(p, r, atan(p.x, p.y)) * 1.4;
  else col = mix(a, c, 0.5) * exp(-(r - outer) * 7.0) * 0.12 * (0.4 + loudness + kick * 0.5);
  return col;
}
void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * res) / min(res.x, res.y);
  float px = 1.0 / min(res.x, res.y);
  vec3 col = build1(from, p, px);
  if (turned > 0.0) col = mix(col, build1(to, p, px), turned);
  gl_FragColor = vec4(col, 1.0);
}`;

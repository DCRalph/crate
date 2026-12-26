import { defineVisualiser, landing, mix, pick, type Frame } from "../engine";
import { studio } from "../studio";

/**
 * A tunnel lined with lamps that remember: every ring of panels is the
 * spectrum as it was heard at one moment, running away down the tunnel (or,
 * in a breakdown, coming back). Each section builds it in another shape
 * (round, pentagon, hexagon, octagon, star or round with ribs), each phrase
 * bends it somewhere new, a build speeds it up, a bar's first beat runs down
 * it as a hoop of light, and a drop folds it into a kaleidoscope.
 */
export const tunnel = defineVisualiser({
  id: "tunnel",
  name: "Tunnel",
  about: "A tunnel lined with lamps: each ring is a moment of the spectrum running away into the dark. Sections change its shape, breakdowns run it backwards, drops fold it into a kaleidoscope.",
  dials: {
    speed: { label: "Speed", min: 0.2, max: 3, step: 0.05, value: 1 },
    twist: { label: "Twist", min: 0, max: 1, step: 0.02, value: 0.3 },
    bend: { label: "Bend", min: 0, max: 2, step: 0.05, value: 1 },
    folds: { label: "Drop folds", min: 1, max: 12, step: 1, value: 6 },
    haze: { label: "Haze", min: 0, max: 2, step: 0.05, value: 1 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 1.5e6, rows: 8 });
    const view = gpu.shade(fragment);
    let [drift, spin, folded] = [0, 0, 0];
    const twistOf = (bar: number) => (bar % 2 ? -1 : 1);
    const mouthOf = (phrase: number) => [Math.sin(phrase * 1.9), Math.cos(phrase * 2.6)] as const;
    /** 1 running away, -1 coming back (a breakdown), the next section's way eased in ahead. */
    const wayOf = (f: Frame) => {
      const way = (type?: string) => (type === "breakdown" ? -1 : 1);
      return mix(way(f.section?.type), way(f.next?.type ?? f.section?.type), f.change.p);
    };
    return {
      resize: gpu.resize,
      draw(f, v) {
        gpu.listen(f);
        const direction = mix(twistOf(f.bar), twistOf(f.bar + 1), landing(f.barPhase, 0.25));
        const way = wayOf(f);
        // The walls go by faster than the sound is laid along them when it lifts.
        drift += f.dt * way * v.speed * (0.4 + f.energy * 1.6 + f.rise * 5 + f.impact * 6 + f.kick * 2.2) * (f.stop ? 0.1 : 1);
        spin += f.dt * direction * v.twist * (0.3 + f.energy + f.snare * 1.2 + f.rise);
        const isDrop = f.section?.type === "drop" || f.impact > 0.05;
        folded += ((isDrop ? 1 : 0) - folded) * Math.min(1, f.dt * 8);
        const [here, there] = [mouthOf(f.phrase), mouthOf(f.phrase + 1)];
        const moving = landing(f.phrasePhase, 0.25);
        const shape = pick(f, 6, 3);
        view({
          drift: drift % 1024,
          spin,
          way,
          folds: v.folds,
          folded,
          haze: v.haze,
          mouth: [mix(here[0], there[0], moving) * v.bend, mix(here[1], there[1], moving) * v.bend],
          from: shape.from,
          to: shape.to,
          turned: shape.p,
        });
        gpu.finish({ glow: 0.6 + f.kick * 0.2, vignette: 0.35, fringe: 0.002 + f.rise * 0.006 + f.impact * 0.02 });
      },
      dispose: gpu.dispose,
    };
  },
});

const fragment = `
uniform float drift, spin, way, folds, folded, haze, from, to, turned;
uniform vec2 mouth;

// The tunnel's middle, z ahead.
vec2 middle(float z) { return mouth * 0.016 * z * z * 0.5 + vec2(sin(z * 0.22 + drift * 0.08), cos(z * 0.17 + drift * 0.06)) * 0.05 * z * 0.6; }
// How far out the wall is, for each shape: 1 for a circle, and to a polygon's or star's edge otherwise.
float edge(float kind, float angle) {
  float sides = kind < 0.5 ? 0.0 : kind < 1.5 ? 5.0 : kind < 2.5 ? 6.0 : kind < 3.5 ? 8.0 : kind < 4.5 ? 5.0 : 0.0;
  if (sides < 1.0) return 1.0;
  float wedge = 2.0 * PI / sides;
  float within = mod(angle, wedge) - wedge * 0.5;
  if (kind > 3.5) return 0.74 + 0.42 * pow(abs(within) / (wedge * 0.5), 1.5);
  return cos(PI / sides) / cos(within) * 1.06;
}
float bore(float angle) { float e = edge(from, angle); return turned > 0.0 ? mix(e, edge(to, angle), turned) : e; }

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * res) / min(res.x, res.y);
  // A drop folds the view round its middle.
  if (folded > 0.01 && folds > 1.0) {
    float n = folds, wedge = 2.0 * PI / n;
    float an = mod(atan(uv.y, uv.x) + spin * 0.5, wedge);
    an = abs(an - wedge * 0.5) - spin * 0.25;
    uv = mix(uv, length(uv) * vec2(cos(an), sin(an)), smoothstep(0.35, 0.65, folded));
  }
  float zoom = 0.85 - rise * 0.25 + kick * 0.03;
  vec3 rd = normalize(vec3(uv, zoom));
  float t = 0.25;
  vec3 air = vec3(0.0);
  vec2 q = vec2(0.0);
  float an = 0.0, wall = 0.0, z = 0.0;
  for (int i = 0; i < 48; i++) {
    vec3 p = rd * t;
    z = p.z;
    q = p.xy - middle(z);
    an = atan(q.y, q.x) + spin + z * 0.045 * sin(spin * 0.3);
    wall = bore(an);
    float gap = wall - length(q);
    if (gap < 0.004 || z > 34.0) break;
    // Light hangs in the air near the lamps that are lit.
    if (haze > 0.0) {
      float along = abs(fract(an / (2.0 * PI)) * 2.0 - 1.0);
      float age = way > 0.0 ? z * 2.6 : 60.0 - z * 2.6;
      air += mix(a, b, along) * pow(past(along, age), 3.0) * exp(-gap * 7.0) * 0.022 * (1.0 + z * 0.12);
    }
    t += max(gap * 0.75, 0.012);
  }
  // The wall as panels: 48 round it, a ring of them for each row of sound.
  float round1 = fract(an / (2.0 * PI));
  float along = abs(round1 * 2.0 - 1.0);
  float age = way > 0.0 ? z * 2.6 : max(0.0, 60.0 - z * 2.6);
  float ringAt = z * 2.1 + drift;
  vec2 cell = vec2(round1 * 48.0, ringAt);
  vec2 in1 = fract(cell) - 0.5;
  vec2 id = floor(cell);
  float px = z / min(res.x, res.y) * 1.4;
  vec2 soft = vec2(px * 48.0 / 6.283, px * 2.1 / max(0.03, 1.0 / (1.0 + z * 0.5))) + 0.015;
  vec2 in2 = smoothstep(vec2(0.5), vec2(0.5) - soft - 0.02, abs(in1) * vec2(1.16, 1.12));
  float panel = in2.x * in2.y;
  float bandAt = abs((id.x + 0.5) / 48.0 * 2.0 - 1.0);
  float lit = past(bandAt, age);
  lit = pow(lit, 3.2) * (0.35 + 1.1 * hash(id)) * 1.25;
  vec3 lamp = mix(a, b, smoothstep(0.25, 0.75, bandAt * 0.6 + hash(id + 9.0) * 0.4));
  lamp = mix(lamp, lamp * 0.5 + 0.6, smoothstep(0.8, 1.6, lit));
  // Panels are glass over a lamp: brighter toward the middle.
  float domed = 1.0 - dot(in1, in1) * 1.4;
  float deep = exp(-z * 0.085);
  vec3 col = c * 0.02 + lamp * panel * domed * (lit * 3.4 + 0.012);
  // Ribs between rings, and the hoop a bar's first beat sends down.
  float hoop = downbeat(age) * smoothstep(0.5, 0.42, abs(in1.y));
  col += (a * 0.7 + 0.3) * hoop * 1.6 * panel;
  bool ribs = (from > 4.5 && turned < 0.5) || (to > 4.5 && turned > 0.5);
  if (ribs) col += b * smoothstep(0.40, 0.5, abs(in1.y)) * 0.35 * (0.4 + kick);
  // A wet sheen on the metal between them.
  col += (a + b) * 0.018 * (1.0 - panel) * (0.4 + energy);
  col *= deep * (0.7 + kick * 0.5 + energy * 0.35);
  // The far end.
  col += mix(a, b, 0.4) * smoothstep(20.0, 34.0, z) * (0.12 + rise * 1.6 + impact * 1.2 + kick * 0.15);
  col += air * haze * (0.6 + loudness * 0.6);
  gl_FragColor = vec4(col, 1.0);
}`;

import { defineVisualiser, mix, pick } from "../engine";
import { studio } from "../studio";

const count = 8;

/**
 * Liquid metal in a dark studio: drops of it that run together and pull
 * apart, giving back the coloured lamps around them. Each drop is one band of
 * the spectrum and swells with it, kicks jolt them outward, and treble
 * wrinkles the skin. Each section strings them another way (orbiting, in a
 * column, in a ring, or one body with small ones round it), a build draws
 * them into one shivering ball and a drop throws it apart.
 */
export const mercury = defineVisualiser({
  id: "mercury",
  name: "Mercury",
  about: "Liquid metal in a dark studio, drops that run together and pull apart. Each swells with its band, kicks jolt them, treble wrinkles the skin; builds draw them into one ball, drops throw it apart.",
  dials: {
    size: { label: "Size", min: 0.5, max: 1.6, step: 0.05, value: 1 },
    stick: { label: "Stickiness", min: 0.05, max: 1.5, step: 0.05, value: 0.95 },
    ripple: { label: "Ripple", min: 0, max: 2, step: 0.05, value: 1 },
    speed: { label: "Speed", min: 0.1, max: 3, step: 0.05, value: 1 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 1.1e6 });
    const metal = gpu.shade(fragment);
    const drops = new Float32Array(count * 4);
    let [t, jolt] = [0, 0];
    const place = (way: number, i: number): [number, number, number] => {
      const k = i / count;
      const a = k * Math.PI * 2;
      if (way === 1) return [Math.sin(t * 1.3 + i * 2.1) * 0.22, (k - 0.44) * 2.1, Math.cos(t * 1.1 + i * 1.7) * 0.22];
      if (way === 2) return [Math.cos(a + t * 0.7) * 0.9, Math.sin(a + t * 0.7) * 0.78, Math.sin(a * 2 + t) * 0.28];
      if (way === 3) return i === 0 ? [0, 0, 0] : [Math.cos(a * 1.15 + t * 0.9) * 0.92, Math.sin(t * 0.6 + i * 2.4) * 0.5, Math.sin(a * 1.15 + t * 0.9) * 0.6];
      return [Math.sin(t * 0.9 + i * 1.9) * 0.78, Math.cos(t * 0.75 + i * 2.6) * 0.46, Math.sin(t * 0.6 + i * 1.3) * 0.4];
    };
    return {
      resize: gpu.resize,
      draw(f, v) {
        gpu.listen(f);
        t += f.dt * v.speed * (0.25 + f.energy * 0.8 + f.loudness * 0.2 + f.kick * 0.5 + f.rise * 1.6) * (f.stop ? 0.05 : 1);
        jolt += (f.kick - jolt) * Math.min(1, f.dt * 22);
        const { from, to, p } = pick(f, 4, 71);
        const open = (1 - f.rise * 0.88) * (1 + jolt * 0.10 + f.impact * 0.55);
        for (let i = 0; i < count; i++) {
          const [here, there] = [place(from, i), place(to, i)];
          const band = f.bands[Math.floor(((i + 0.3) / count) * 40)]!;
          const isBig = mix(from === 3 && i === 0 ? 1 : 0, to === 3 && i === 0 ? 1 : 0, p);
          const radius = (0.17 + band * 0.17 + isBig * 0.34 + jolt * (i < 3 ? 0.05 : 0.01) + f.rise * 0.08) * v.size;
          drops.set([mix(here[0], there[0], p) * open, mix(here[1], there[1], p) * open, mix(here[2], there[2], p) * open, radius], i * 4);
        }
        metal({ drops, stick: v.stick * (0.7 + f.rise * 0.6), ripple: v.ripple, swing: f.clock * 0.12 });
        gpu.finish({ glow: 0.5 + f.kick * 0.15, vignette: 0.4, fringe: 0.0015 + f.impact * 0.014 });
      },
      dispose: gpu.dispose,
    };
  },
});

const fragment = `
uniform vec4 drops[8]; uniform float stick, ripple, swing;

float body(vec3 p) {
  float d = 9.0;
  for (int i = 0; i < 8; i++) {
    float own = length(p - drops[i].xyz) - drops[i].w;
    float h = max(stick - abs(d - own), 0.0) / stick;
    d = min(d, own) - h * h * h * stick / 6.0;
  }
  return d;
}
float skin(vec3 p) {
  float w = sin(p.x * 19.0 + clock * 5.0) * sin(p.y * 17.0 - clock * 4.0) * sin(p.z * 18.0 + clock * 3.0);
  return body(p) + w * (treble * 0.006 + snare * 0.007 + rise * 0.012) * ripple;
}
// What the metal has to give back. A bright line at eye level with dark above and below it is what makes chrome
// look like chrome; the lamps are two soft banks in the section's colours and a white one overhead.
vec3 studio1(vec3 d) {
  d.xz = turn(swing) * d.xz;
  float up = d.y, round1 = atan(d.x, d.z);
  vec3 side = mix(a, b, 0.5 + 0.5 * sin(round1 + 0.6));
  vec3 col = up > 0.0 ? mix(side * 0.9 + 0.05, c * 0.10, smoothstep(0.0, 0.42, up)) : mix(vec3(0.0), side * 0.32 + c * 0.2, smoothstep(-0.02, -0.95, up));
  col += (side * 0.4 + 0.6) * exp(-abs(up - 0.03) * 42.0) * 1.1;
  float over = smoothstep(0.55, 0.86, up);
  col += vec3(1.0, 0.98, 0.95) * over * over * (1.1 + hat * 0.9);
  float bank = pow(sat(cos(round1 - 2.2)), 14.0) * smoothstep(0.75, 0.25, abs(up - 0.25));
  float bank2 = pow(sat(cos(round1 + 2.3)), 14.0) * smoothstep(0.75, 0.25, abs(up - 0.20));
  col += a * bank * (4.2 + kick * 3.0 + impact * 5.0) + b * bank2 * (3.8 + snare * 2.4 + impact * 5.0);
  col += side * smoothstep(-0.3, -0.95, up) * kick * 0.4;
  return col;
}
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * res) / min(res.x, res.y);
  vec3 ro = vec3(0.0, 0.1, -3.9 + impact * 0.35), rd = normalize(vec3(uv, 1.42));
  float r = length(uv);
  vec3 col = c * 0.07 * exp(-r * 1.6) + (a * 0.6 + b * 0.4) * 0.07 * exp(-r * r * 5.0) * (0.4 + loudness * 0.6 + kick * 0.8 + impact * 5.0);
  float t = 1.6, near = 9.0;
  bool hit = false;
  for (int i = 0; i < 64; i++) {
    float d = skin(ro + rd * t);
    near = min(near, d / t);
    if (d < 0.0016) { hit = true; break; }
    t += d * 0.86;
    if (t > 7.0) break;
  }
  if (hit) {
    vec3 p = ro + rd * t;
    vec2 e = vec2(0.004, -0.004);
    vec3 n = normalize(e.xyy * skin(p + e.xyy) + e.yyx * skin(p + e.yyx) + e.yxy * skin(p + e.yxy) + e.xxx * skin(p + e.xxx));
    vec3 d = reflect(rd, n);
    float facing = sat(dot(n, -rd));
    // What one drop sees of the others: dark where the way out is blocked.
    float open1 = 1.0;
    for (int i = 1; i <= 4; i++) { float s = float(i) * 0.16; open1 = min(open1, sat(0.25 + 2.6 * body(p + d * s) / s)); }
    vec3 seen = studio1(d);
    vec3 tint = mix(vec3(0.92), mix(a, b, sat(p.x * 0.4 + 0.5)) * 0.6 + 0.4, 0.45);
    col = seen * mix(tint, vec3(1.0), pow(1.0 - facing, 4.0)) * mix(0.10, 1.0, open1) * (0.85 + 0.35 * pow(1.0 - facing, 3.0));
    col += c * 0.03 * open1;
    // Heat inside it as a build squeezes it.
    col += (a * 0.8 + b * 0.4) * pow(facing, 2.0) * (rise * rise * 0.9 + kick * 0.05);
  } else col += (a * 0.7 + b * 0.3) * exp(-near * 38.0) * (0.012 + kick * 0.05 + rise * 0.35);
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}`;

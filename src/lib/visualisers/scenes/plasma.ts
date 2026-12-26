import { defineVisualiser, pick } from "../engine";
import { studio } from "../studio";

/**
 * The demoscene plasma, poured: the same sums of sine waves, taken as the
 * surface of thick lacquer under studio lights, so every wave has a gloss and
 * a slope and its colour turns as it tips away. Each section picks another
 * sum (pools, weave, rings or checker), energy sets the speed, kicks push the
 * surface up, a build draws it fine and a drop spins the colours. The pixel
 * dial makes it a wall of lamps.
 */
export const plasma = defineVisualiser({
  id: "plasma",
  name: "Plasma",
  about: "The demoscene plasma poured as thick lacquer: every wave has gloss, slope and colour that turns as it tips. Sections pick pools, weave, rings or checker; kicks lift the surface.",
  dials: {
    speed: { label: "Speed", min: 0.1, max: 3, step: 0.05, value: 1 },
    scale: { label: "Scale", min: 0.3, max: 3, step: 0.05, value: 1 },
    cycle: { label: "Colour cycle", min: 0, max: 3, step: 0.05, value: 1 },
    gloss: { label: "Gloss", min: 0, max: 2, step: 0.05, value: 1 },
    pixel: { label: "Lamp size", min: 0, max: 40, step: 1, value: 0 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 1.8e6 });
    const pour = gpu.shade(fragment);
    let [time, shift] = [0, 0];
    return {
      resize: gpu.resize,
      draw(f, v) {
        gpu.listen(f);
        time += f.dt * v.speed * (0.2 + f.energy * 0.9 + f.kick * 1.4 + f.rise) * (f.stop ? 0.1 : 1);
        shift += f.dt * v.cycle * (0.03 + f.energy * 0.1 + f.impact * 1.2 + f.snare * 0.6);
        const mode = pick(f, 4, 12);
        pour({ time, shift, scale: v.scale * (1 + f.rise * 0.8 + f.brightness * 0.15), gloss: v.gloss, pixel: v.pixel * (gpu.size[1] / 1000), mode: mode.from, next: mode.to, turned: mode.p });
        gpu.finish({ glow: 0.35 + f.kick * 0.15, vignette: 0.4, fringe: f.impact * 0.012 });
      },
      dispose: gpu.dispose,
    };
  },
});

const fragment = `
uniform float time, shift, scale, gloss, pixel, mode, next, turned;

float pattern(float m, vec2 p) {
  if (m < 0.5) return sin(p.x + time) + sin(p.y * 0.8 - time * 1.3) + sin((p.x + p.y) * 0.6 + time * 0.7) + sin(length(p + vec2(sin(time * 0.5), cos(time * 0.4)) * 2.0) * 1.5);
  if (m < 1.5) return 1.4 * (sin(p.x * 1.1 + sin(p.y * 0.9 + time) * 1.5) + sin(p.y * 1.1 + sin(p.x * 0.9 - time) * 1.5));
  if (m < 2.5) return 1.5 * (sin(length(p - vec2(2.4 * sin(time * 0.4), 0.6)) * 1.9 - time * 2.0) + sin(length(p + vec2(1.4, 2.4 * cos(time * 0.33))) * 1.9 - time * 1.6));
  return 2.0 * sin(p.x * 1.3 + time + sin(p.y * 0.4)) * sin(p.y * 1.3 - time * 0.8) + sin(time + p.x * 0.3 + p.y * 0.5) * 1.2;
}
float lie(vec2 p) {
  // Folded once through itself, so that it runs like something thick.
  p += 0.55 * vec2(sin(p.y * 0.7 + time * 0.6), cos(p.x * 0.6 - time * 0.5));
  float v = pattern(mode, p);
  return turned > 0.0 ? mix(v, pattern(next, p), turned) : v;
}
// A dark studio with coloured walls: brighter overhead, the second colour from one side.
vec3 room(vec3 d) { return mix(c * 0.25, vec3(0.55, 0.6, 0.68), smoothstep(-0.2, 0.95, d.y)) + b * 0.8 * smoothstep(0.2, 0.9, d.x) + a * 0.5 * smoothstep(0.3, 1.0, -d.x); }
// A lamp's highlight on it: a small hot core in a soft bloom.
float gleam(vec3 n, vec3 to, float tight1) { float d = sat(dot(n, normalize(to + vec3(0.0, 0.0, 1.0)))); return pow(d, tight1) + 0.12 * pow(d, tight1 * 0.12); }
void main() {
  vec2 spot = gl_FragCoord.xy;
  float bulb = 1.0;
  if (pixel > 1.0) {
    vec2 in1 = fract(spot / pixel) - 0.5;
    bulb = smoothstep(0.48, 0.30, length(in1)) * (1.4 - dot(in1, in1) * 2.0);
    spot = (floor(spot / pixel) + 0.5) * pixel;
  }
  vec2 uv = (spot - 0.5 * res) / min(res.x, res.y);
  vec2 p = uv * 6.0 * scale;
  float e = 0.03;
  float h = lie(p);
  vec2 g = vec2(lie(p + vec2(e, 0.0)) - h, lie(p + vec2(0.0, e)) - h) / e;
  float tall = 0.34 + kick * 0.16 + bass * 0.06;
  vec3 n = normalize(vec3(-g * tall, 1.0));
  vec3 eye = normalize(vec3(uv * 0.55, -1.0));
  vec3 d = reflect(eye, n);
  float tip = 1.0 - sat(dot(-eye, n));
  float s = 0.5 + 0.5 * sin(h * 1.5 + shift * 6.2832 + tip * 2.6);
  // The lacquer's own colour, deeper in the hollows, turning as it tips away.
  vec3 body = s < 0.5 ? mix(c * 0.6, a, smoothstep(0.05, 0.5, s)) : mix(a, b, smoothstep(0.5, 0.95, s));
  float hollow = smoothstep(-3.2, 3.0, h);
  float day = 0.35 + 0.65 * sat(dot(n, normalize(vec3(-0.35, 0.6, 0.75))));
  vec3 col = body * day * (0.3 + hollow * 0.85) * (0.75 + energy * 0.6 + loudness * 0.35 + kick * 0.35);
  float fresnel = 0.05 + 0.95 * pow(tip, 4.0);
  col += room(d) * fresnel * 1.5 * gloss;
  col += vec3(1.0, 0.97, 0.92) * gleam(n, normalize(vec3(-0.5, 0.75, 0.7)), 900.0) * 3.4 * gloss * (0.7 + hat * 0.8 + kick * 0.3);
  col += (b * 0.7 + 0.3) * gleam(n, normalize(vec3(0.8, -0.2, 0.6)), 420.0) * 1.3 * gloss;
  // Light held in the thin crests.
  col += b * pow(sat(hollow * 1.15 - 0.35), 3.0) * (0.25 + kick * 0.7);
  gl_FragColor = vec4(col * bulb, 1.0);
}`;

import { defineVisualiser, mix, mixHsl, pick } from "../engine";
import { light, studio, type Numbers } from "../studio";

/**
 * Flight between the stars, lit as light would be at that speed: stars ahead
 * crowd toward the centre and burn blue, those going by redden and stretch.
 * Clouds of gas lie along the way. Energy sets the speed, kicks surge it, a
 * build runs up to light speed, where the clouds draw out into a corridor,
 * and a drop breaks through into somewhere new. Each section changes the
 * roll and how much of the gas there is.
 */
export const hyperspace = defineVisualiser({
  id: "hyperspace",
  name: "Hyperspace",
  about: "Flight through stars and lit gas. Kicks surge the ship, builds run up to light speed until space draws out into a corridor, drops break through into somewhere new.",
  dials: {
    stars: { label: "Stars", min: 400, max: 10000, step: 200, value: 4800 },
    speed: { label: "Speed", min: 0.2, max: 3, step: 0.05, value: 1 },
    streak: { label: "Streak", min: 0, max: 3, step: 0.05, value: 1 },
    gas: { label: "Gas", min: 0, max: 2, step: 0.05, value: 1 },
    roll: { label: "Roll", min: 0, max: 1, step: 0.05, value: 0.35 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 2.2e6 });
    const space = gpu.shade(spaceFragment);
    const stars = gpu.shapes(starVertex, starFragment);
    let [angle, velocity, way, held] = [0, 0.3, 0, 0];
    let own: Numbers | null = null;
    let corner: Numbers | null = null;
    /** Each star as two triangles: how far along the way it starts and a number to tell it by, and the corners of its streak. */
    const seed = (count: number) => {
      held = count;
      const lights = Array.from({ length: count }, () => [Math.random(), Math.random() * 100]);
      own = gpu.numbers(new Float32Array(lights.flatMap((star) => Array.from({ length: 6 }, () => star).flat())), 2);
      corner = gpu.numbers(new Float32Array(lights.flatMap(() => [-1, -1, 1, -1, -1, 1, 1, -1, 1, 1, -1, 1])), 2);
    };
    return {
      resize: gpu.resize,
      draw(f, v) {
        gpu.listen(f);
        if (held !== v.stars) seed(v.stars);
        const target = (f.stop ? 0.02 : 0.1 + f.energy * 0.55 + f.rise * f.rise * 2.6 + f.impact * 1.8 + f.loudness * 0.2 + f.kick * 0.9) * v.speed;
        velocity += (target - velocity) * Math.min(1, f.dt * 6);
        const warp = Math.min(1, Math.max(0, (velocity / v.speed - 0.7) / 1.8));
        const roll = pick(f, 3, 8);
        angle += f.dt * mix([0.3, 1, -1][roll.from]!, [0.3, 1, -1][roll.to]!, roll.p) * v.roll * (0.15 + f.energy * 0.6);
        way += velocity * f.dt;
        space({ way, angle, warp, gas: v.gas * mix([0.55, 1, 1.35][pick(f, 3, 9).from]!, [0.55, 1, 1.35][pick(f, 3, 9).to]!, f.change.p), seed: mix(f.change.from, f.change.to, f.change.p > 0.98 ? 1 : 0) * 3.7 });
        stars({ own: own!, corner: corner! }, v.stars * 6, {
          // Whole lengths and the part of one, so that an hour's flight is still exact.
          gone: Math.floor(way) % 64, part: way % 1,
          angle, warp, tail: (0.004 + velocity * 0.055) * v.streak,
          cold: light(mixHsl(f.palette[0], [215, 90, 80], 0.45)),
          warm: light(mixHsl(f.palette[1], [30, 90, 70], 0.3)),
        });
        gpu.finish({ glow: 0.5 + warp * 0.35, vignette: 0.3, fringe: 0.002 + warp * 0.012 + f.impact * 0.02 });
      },
      dispose: gpu.dispose,
    };
  },
});

const starVertex = `
attribute vec2 own, corner;
uniform float gone, part, angle, warp, tail; uniform vec3 cold, warm;
void main() {
  // Each comes toward the eye and, once past, starts again from the far end somewhere else.
  float life = part + own.x;
  float turnNow = mod(gone + floor(life), 64.0);
  float z = 1.03 - fract(life);
  float bright1 = hash(vec2(own.y, turnNow));
  // Even across the view, but none dead ahead.
  float around = hash(vec2(turnNow, own.y + 3.7)) * 2.0 * PI + angle;
  vec2 place = vec2(cos(around), sin(around)) * (0.06 + sqrt(hash(vec2(own.y + 9.1, turnNow + 0.5))) * 1.3);
  // The faster it goes, the more of the sky is drawn in ahead.
  float focal = max(res.x, res.y) * 0.5 * (1.0 - warp * 0.25);
  vec2 head = place / z * focal, foot = place / min(1.4, z + tail) * focal;
  vec2 along = head - foot;
  float far = length(along);
  along = far > 0.01 ? along / far : vec2(1.0, 0.0);
  float out1 = min(1.0, length(head) / (max(res.x, res.y) * 0.5));
  float near = min(1.0, (1.03 - z) * 1.6) * (0.25 + bright1 * bright1 * 1.6);
  float wide = min(res.x, res.y) / 1000.0 * (0.9 + (1.0 - z) * 3.2 * (0.3 + bright1)) * (1.0 + kick * 0.5);
  // The same light, drawn out along its streak.
  float bright = near * (0.8 + hat * 0.8 * step(0.6, bright1)) * min(5.0, 3.2 / (0.55 + far / wide * 0.06));
  float half1 = far / 2.0 + wide * 2.0;
  vec2 spot = (head + foot) / 2.0 + along * corner.x * half1 + vec2(-along.y, along.x) * corner.y * wide * 2.0;
  gl_Position = vec4(spot * 2.0 / res, 0.0, 1.0);
  at = vec2(corner.x * half1 / (wide * 2.0), corner.y);
  ink = vec4(mix(vec3(1.0), mix(cold, warm, pow(out1, 1.4)) * 1.6, 0.35 + warp * 0.6) * bright, half1 / (wide * 2.0));
}`;

const starFragment = `
void main() {
  // A capsule: round at both ends, brightest at its head.
  float along = max(abs(at.x) - (ink.a - 1.0), 0.0);
  float d = length(vec2(along, at.y));
  float head = mix(0.25, 1.0, smoothstep(-ink.a, ink.a, at.x));
  gl_FragColor = vec4(ink.rgb * exp(-d * d * 4.5) * smoothstep(1.0, 0.8, d) * head, 1.0);
}`;

const spaceFragment = `
uniform float way, angle, warp, gas, seed;
void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * res) / min(res.x, res.y);
  p = turn(-angle) * p;
  float r = length(p);
  // Three depths of cloud, each growing as it nears and gone as it passes.
  vec3 col = vec3(0.0);
  if (warp < 0.98) {
    for (int i = 0; i < 3; i++) {
      float z = fract(float(i) / 3.0 - way * 0.12);
      float show = smoothstep(0.0, 0.3, 1.0 - z) * smoothstep(0.0, 0.25, z);
      vec2 q = p * (0.35 + z * 2.4) + float(i) * 13.1 + seed;
      vec2 bend = vec2(fbm(q * 1.3), fbm(q * 1.3 + 4.7));
      float d = fbm(q + bend * 1.7);
      float dust = fbm(q * 2.1 - bend * 1.2 + 9.0);
      float lit = pow(smoothstep(0.38, 0.86, d), 1.7);
      vec3 hue = mix(mix(c * 1.6, a, smoothstep(0.35, 0.7, bend.x)), b, smoothstep(0.5, 0.75, bend.y));
      col += hue * lit * show * (1.0 - smoothstep(0.45, 0.72, dust) * 0.85) * 1.9;
    }
  }
  // Up to light speed the clouds draw out into the walls of a corridor.
  if (warp > 0.02) {
    float turned = atan(p.y, p.x) / PI;
    float deep = 0.16 / max(r, 0.02) + way * 1.6;
    float rays = noise(vec2(turned * 34.0 + 40.0, deep * 0.55)) * noise(vec2(turned * 11.0 + 11.0, deep * 0.25 + 5.0)) * (0.55 + noise(vec2(turned * 90.0 + 90.0, deep * 0.3)));
    float seam = smoothstep(1.0, 0.9, abs(turned));
    vec3 wall = mix(a, b, noise(vec2(turned * 4.0 + 3.0, deep * 0.2))) * pow(rays * 2.2, 2.2) * smoothstep(0.02, 0.5, r) * seam;
    col = mix(col, wall * 1.5, smoothstep(0.0, 0.8, warp));
    col += (a * 0.7 + 0.5) * exp(-r * mix(26.0, 9.0, warp)) * warp * 2.5;
  }
  col *= gas * (0.35 + energy * 0.7 + loudness * 0.35 + kick * 0.45);
  col += b * snare * 0.05 + (a + 0.3) * pow(impact, 14.0) * 1.6;
  gl_FragColor = vec4(col, 1.0);
}`;

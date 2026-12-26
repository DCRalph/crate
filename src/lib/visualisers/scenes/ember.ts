import { defineVisualiser, pick, vary } from "../engine";
import { fluid } from "../fluid";
import { deepOf, studio } from "../studio";

const sparks = 700;

/**
 * Fire: Ink's fluid with its dye as heat, which climbs, cools as it goes and
 * leaves smoke. Each band of the spectrum is a burner along the foot of the
 * screen, kicks throw up a ball of flame, snares gust across it and hats let
 * sparks go. It burns in the section's own colours, white where it is hottest. Each
 * section lays the fire another way (a bed, one bonfire, or two), a build
 * feeds it until it roars and a drop sets off all of it.
 */
export const ember = defineVisualiser({
  id: "ember",
  name: "Ember",
  about: "Fire as a real fluid, burning in the section's colours. Each band is a burner, kicks throw up balls of flame, hats let sparks go; builds feed it until it roars, drops set off all of it.",
  dials: {
    flow: { label: "Flow", min: 0.2, max: 3, step: 0.05, value: 1 },
    curl: { label: "Curl", min: 0, max: 20, step: 0.5, value: 10 },
    fuel: { label: "Fuel", min: 0.2, max: 3, step: 0.05, value: 1 },
    sparks: { label: "Sparks", min: 0, max: 1, step: 0.05, value: 0.7 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 1.6e6 });
    const air = fluid(gpu, { finer: 4, open: true });
    const burn = gpu.shade(burnFragment);
    const flames = gpu.shade(flamesFragment);
    const spark = gpu.shapes(sparkVertex, sparkFragment, "points");
    const seeds = gpu.numbers(Float32Array.from({ length: sparks * 4 }, (_, i) => vary(i, 9973, 141) / 9973), 4);
    let [lastKick, lastSnare, struck, blown] = [0, 0, 0, 0];
    return {
      resize(width, height) {
        gpu.resize(width, height);
        air.resize(width, height);
      },
      draw(f, v) {
        gpu.listen(f);
        const dt = Math.min(0.033, f.dt) * v.flow;
        const { from, to, p } = pick(f, 3, 142);
        if (dt > 0) {
          air.carry(dt, { curl: v.curl * (0.7 + f.energy * 0.6), drag: 0.9 });
          burn({ was: air.dye.read, way: [from, to, p], fuel: f.stop ? 0 : v.fuel * (0.75 + f.energy * 0.55 + f.rise * 0.5 + f.impact * 1.2), dt }, air.dye);
          air.lift(dt, [2.6 + f.energy * 1.2 + f.rise * 1.2, 0.1, 0]);
          if (f.kick > lastKick + 0.3) {
            const x = 0.2 + vary(struck, 7, 143) * 0.1;
            air.push(x, 0.12, 0, 0.9 * f.kick, 0.004);
            air.pour(x, 0.1, [1.1 * f.kick * v.fuel, 0, 0], 0.0035);
            struck++;
          }
          if (f.snare > lastSnare + 0.3) {
            const side = vary(struck, 2, 144) ? 1 : -1;
            air.push(0.5 - side * 0.25, 0.4, side * f.snare * 1.3, 0.2, 0.008);
            struck++;
          }
          [lastKick, lastSnare] = [f.kick, f.snare];
          if (f.impact > 0.9) air.burst(0.5, 0.15, 3 * dt * 60, 0.05);
          air.settle();
          blown += f.dt * (0.6 + f.energy * 0.6 + f.rise);
        }
        flames({ dye: air.dye.read, deep: deepOf(f.palette), climb: blown });
        spark({ seed: seeds }, Math.round(sparks * v.sparks), { flow: air.flow.read, dye: air.dye.read, blown, unit: gpu.size[1] / 720 });
        gpu.finish({ glow: 0.42 + f.kick * 0.14 + f.impact * 0.25, vignette: 0.3 });
      },
      dispose: gpu.dispose,
    };
  },
});

// Dye here is heat and the smoke it leaves. Heat is let in along the foot, and is lost faster the less there is of it, which is what gives a flame its tongue.
const burnFragment = `
uniform sampler2D was; uniform vec3 way; uniform float fuel, dt;
float bed(float x, float kind) {
  if (kind < 0.5) return 1.0;
  if (kind < 1.5) return 1.9 * exp(-pow((x - 0.5) * 4.6, 2.0));
  return 1.7 * (exp(-pow((x - 0.24) * 7.0, 2.0)) + exp(-pow((x - 0.76) * 7.0, 2.0)));
}
void main() {
  vec2 uv = gl_FragCoord.xy / res;
  vec2 now = max(texture2D(was, uv).rg, vec2(0.0));
  float cool = dt * (0.55 + 1.5 / (0.35 + now.x * 2.6));
  float heat = max(now.x - cool * (0.35 + now.x * 0.5), 0.0);
  float smoke = (now.y + (now.x - heat) * 0.30) * exp(-dt * 0.8);
  float band = heard(abs(uv.x - 0.5) * 1.9);
  float lick = 0.45 + 0.8 * noise(vec2(uv.x * 26.0, clock * 2.6)) * noise(vec2(uv.x * 9.0 - clock, clock * 1.3)) * 2.4;
  float foot = smoothstep(0.075, 0.0, uv.y - 0.02 - band * 0.04);
  // Held at a level, not added to: more fuel is a hotter bed, never a flood.
  heat = max(heat, foot * min(mix(bed(uv.x, way.x), bed(uv.x, way.y), way.z) * lick * (0.30 + band * 1.0 + kick * 0.3) * fuel, 1.8));
  gl_FragColor = vec4(heat, smoke, 0.0, 1.0);
}`;
const flamesFragment = `
uniform sampler2D dye; uniform vec3 deep; uniform float climb;
// Deep, then the section's own colour, then its second, then white.
vec3 heatOf(float h) {
  vec3 col = mix(vec3(0.0), mix(deep, a, 0.35) * 0.55, smoothstep(0.02, 0.30, h));
  col = mix(col, a * 1.15, smoothstep(0.25, 0.75, h));
  col = mix(col, mix(b, a, 0.25) * 2.0 + 0.06, smoothstep(0.7, 1.25, h));
  return mix(col, (0.45 + 0.55 * b / max(max(b.r, b.g), max(b.b, 0.01))) * 3.4, smoothstep(1.2, 1.95, h));
}
void main() {
  // The bed itself is just under the edge of the picture.
  vec2 uv = vec2(0.5, 0.055) + (gl_FragCoord.xy / res - vec2(0.5, 0.0)) * vec2(0.965, 0.92);
  vec2 d = max(texture2D(dye, uv).rg, vec2(0.0));
  vec2 e = vec2(1.6 / res.x, 1.6 / res.y) * 1.5;
  // Hot gas is brightest at its skin.
  float skin = length(vec2(texture2D(dye, uv + vec2(e.x, 0.0)).r - texture2D(dye, uv - vec2(e.x, 0.0)).r, texture2D(dye, uv + vec2(0.0, e.y)).r - texture2D(dye, uv - vec2(0.0, e.y)).r));
  // Tongues within it, climbing faster than it does.
  vec2 up = vec2(uv.x * res.x / res.y, uv.y);
  float tongue = noise(up * vec2(9.0, 3.6) - vec2(0.0, climb * 3.4)) * 0.6 + noise(up * vec2(21.0, 8.0) + vec2(3.0, -climb * 5.2)) * 0.4;
  float h = d.x * (0.42 + 0.72 * tongue + 2.0 * min(skin, 0.4));
  vec3 col = heatOf(h);
  // Smoke over it, lit from below by the fire.
  float smoke = 1.0 - exp(-d.y * 0.9);
  float under = max(texture2D(dye, uv - vec2(0.0, 0.10)).r, texture2D(dye, uv - vec2(0.0, 0.2)).r);
  vec3 lit = mix(a, deep, 0.4) * (0.04 + 0.30 * sat(under)) + deep * 0.05 * (1.0 - uv.y);
  col = mix(col, lit, smoke * (1.0 - smoothstep(0.1, 0.5, h)) * 0.85);
  // The ground's glow.
  col += mix(a, b, 0.4) * 0.16 * exp(-uv.y * 5.0) * (0.5 + bass + kick * 0.6);
  gl_FragColor = vec4(col, 1.0);
}`;
// Sparks: each lives a few seconds, rising with the air and wandering, then goes out.
const sparkVertex = `
attribute vec4 seed; uniform sampler2D flow, dye; uniform float blown, unit;
void main() {
  float life = 0.7 + seed.z * 1.1;
  float turns = blown * life * 0.55 + seed.w * 9.0;
  float t = fract(turns), n = floor(turns);
  float x = fract(seed.x + hash1(n + seed.y * 37.0));
  vec2 p = vec2(x, 0.04 + t * (0.55 + seed.y * 0.75));
  p.x += (sin(t * 7.0 + seed.w * 40.0) * 0.02 + sin(t * 17.0 + seed.z * 60.0) * 0.007) * (1.0 + t);
  vec2 v = texture2D(flow, clamp(p, 0.02, 0.98)).xy;
  p += v * vec2(res.y / res.x, 1.0) * 0.035;
  float hot = (1.0 - t) * smoothstep(0.0, 0.04, t);
  float on = step(hash1(n * 3.1 + seed.x * 91.0), 0.18 + energy * 0.35 + hat * 0.35 + rise * 0.3 + impact);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = max(1.5, (2.2 + seed.z * seed.z * 5.0) * unit * (0.6 + hot));
  at = vec2(0.0);
  ink = vec4(mix(a, b, seed.y) * 4.0 + vec3(1.6, 1.3, 1.0) * hot, on * hot * (0.4 + 0.6 * step(0.3, fract(t * 9.0 + seed.y * 7.0))));
}`;
const sparkFragment = `
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float d = sat(1.0 - dot(q, q));
  gl_FragColor = vec4(ink.rgb * d * d * ink.a, 1.0);
}`;

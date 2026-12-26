import { defineVisualiser, pick } from "../engine";
import { studio } from "../studio";

/**
 * Northern lights over a still lake, for music with room in it. The curtains
 * hang in folds whose rays stand as tall as their part of the spectrum, bass
 * at one side and treble at the other, and light runs along them on the kick.
 * The lake gives it all back, broken where the bass moves the water. Each
 * section folds the curtains another way (one long band, a pair, or a crown
 * overhead), a build draws them up and a drop sets the whole sky alight.
 */
export const aurora = defineVisualiser({
  id: "aurora",
  name: "Aurora",
  about: "Northern lights over a still lake, for quieter music. The curtains' rays stand as tall as the spectrum, kicks run along them, and the bass moves the water. A drop sets the whole sky alight.",
  dials: {
    height: { label: "Ray height", min: 0.3, max: 2, step: 0.05, value: 1 },
    flow: { label: "Flow", min: 0.1, max: 3, step: 0.05, value: 1 },
    water: { label: "Ripples", min: 0, max: 2, step: 0.05, value: 1 },
    stars: { label: "Stars", min: 0, max: 2, step: 0.05, value: 1 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 1.2e6, rows: 8 });
    const night = gpu.shade(fragment);
    let flow = 0;
    return {
      resize: gpu.resize,
      draw(f, v) {
        gpu.listen(f);
        flow += f.dt * v.flow * (0.10 + f.energy * 0.28 + f.loudness * 0.08 + f.kick * 0.12 + f.rise * 0.4) * (f.stop ? 0.2 : 1);
        const fold = pick(f, 3, 81);
        night({ flow, tall: v.height, water: v.water, stars: v.stars, from: fold.from, to: fold.to, turned: fold.p });
        gpu.finish({ glow: 0.55 + f.impact * 0.3, vignette: 0.35 });
      },
      dispose: gpu.dispose,
    };
  },
});

const fragment = `
uniform float flow, tall, water, stars, from, to, turned;

// How far a place on the sky's floor is from the curtain, for each way of folding it.
float hang(float kind, vec2 p) {
  vec2 q = p + vec2(noise(p * 0.55 + flow * 0.7) - 0.5, noise(p * 0.55 + 9.0 - flow * 0.6) - 0.5) * 2.4 + (vec2(noise(p * 1.7 - flow), noise(p * 1.7 + 5.0 + flow)) - 0.5) * 0.7;
  float one = q.y - 4.4 - q.x * 0.35;
  if (kind < 0.5) return min(abs(one), abs(one - 3.6) + 0.12);
  if (kind < 1.5) return min(abs(q.y - 3.4 + q.x * 0.5), abs(q.y - 6.0 - q.x * 0.45));
  return abs(length(q - vec2(0.0, 5.0)) - 2.6);
}
vec3 lights(vec3 rd, float jitter) {
  vec3 col = vec3(0.0);
  float up = max(rd.y, 0.02);
  // Up through the curtains, floor to top.
  for (int i = 0; i < 26; i++) {
    float k = (float(i) + jitter) / 26.0;
    float high = 1.0 + k * k * 2.3 * tall * (1.0 + rise * 0.6);
    float t = high / (up + 0.10);
    if (t > 15.0) continue;
    vec2 p = rd.xz * t;
    float d = hang(from, p);
    if (turned > 0.0) d = mix(d, hang(to, p), turned);
    float along = sat(p.x / 13.0 + 0.5);
    float band = abs(along * 2.0 - 1.0) * 0.8 + 0.05;
    float level1 = heard(band);
    float run = past(0.06, abs(p.x) * 2.2);
    // The rays: fine upright threads, each to its own height.
    float ray = noise(vec2(p.x * 3.1 + p.y * 0.8, flow * 2.0)) * 0.55 + noise(vec2(p.x * 9.0 - p.y * 2.0, flow * 3.0 + 4.0)) * 0.45;
    float top = (0.18 + level1 * 0.85 + loudness * 0.15) * (0.45 + ray * 0.95);
    float body = smoothstep(top, top * 0.15, k) * smoothstep(0.0, 0.05, k);
    float sheet = exp(-d * d * 26.0) + exp(-d * 2.2) * 0.10;
    float light1 = sheet * body * (0.35 + ray) * (0.35 + level1 * 1.1 + pow(run, 4.0) * 1.3 + impact * 2.4);
    // Bright and even at the hem, then the main colour, then the second high up where it thins.
    vec3 hue = mix(a * 1.25 + 0.05, mix(a, b, 0.75), smoothstep(0.08, 0.45, k));
    hue = mix(hue, b * 0.8 + c * 0.6, smoothstep(0.4, 0.95, k));
    hue += (b * 0.6 + 0.25) * exp(-k * 34.0) * 0.6;
    col += hue * light1 * exp(-t * 0.10) * 0.27;
  }
  return col;
}
vec3 sky(vec3 rd, float jitter) {
  vec3 col = mix(c * 0.11 + a * 0.015, c * 0.018, smoothstep(0.0, 0.7, rd.y));
  col += lights(rd, jitter) * smoothstep(0.0, 0.10, rd.y);
  return col;
}
float ridge(float x, float f, float h, float s) { return h * (noise(vec2(x * f + s, 1.0)) * 0.62 + noise(vec2(x * f * 2.7 + s, 5.0)) * 0.26 + noise(vec2(x * f * 7.0 + s, 9.0)) * 0.12); }
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * res) / min(res.x, res.y);
  float shore = -0.17;
  float y = uv.y - shore;
  float jitter = hash(gl_FragCoord.xy + fract(clock) * 61.0);
  bool isLake = y < 0.0;
  vec2 q = vec2(uv.x, abs(y));
  float px = 1.0 / min(res.x, res.y);
  vec2 stir = vec2(0.0);
  if (isLake) {
    // The lake: the same sky the other way up, shaken by the water, more so the nearer it is.
    float near = 0.05 / (0.02 - y);
    float deep = 1.0 / (0.03 - y);
    vec2 w = vec2(uv.x * deep * 0.55, deep * 1.7);
    float wave1 = noise(w * vec2(1.6, 2.6) + vec2(clock * 0.12, clock * 0.55)) - 0.5 + (noise(w * vec2(4.1, 7.0) - vec2(clock * 0.2, clock * 0.9)) - 0.5) * 0.5;
    stir = vec2(wave1 * 0.12, wave1 * 0.30) * (0.12 + bass * 0.35 + kick * 0.5) * water * (0.05 - y) * 2.6;
    q = abs(q + stir);
  }
  vec3 rd = normalize(vec3(q.x, q.y + 0.02, 0.92));
  vec3 col = sky(rd, jitter);
  // Stars, not in the lights nor low down.
  if (!isLake) {
    for (int k = 0; k < 2; k++) {
      float s = 70.0 + float(k) * 55.0;
      vec2 id = floor(uv * s);
      vec2 o = hash2(id + float(k) * 9.0);
      float d = length(fract(uv * s) - 0.2 - o * 0.6);
      col += vec3(0.8, 0.9, 1.0) * step(0.93, o.y) * exp(-d * d * (90.0 - float(k) * 30.0)) * smoothstep(0.03, 0.3, y) * (0.25 + 0.5 * hash(id + floor(clock * 4.0)) * hat + 0.35 * o.x) * stars;
    }
  }
  // Two ranges of hills, the near one dark and wooded.
  float far = ridge(q.x, 2.1, 0.150, 3.0);
  float near2 = ridge(q.x, 3.4, 0.095, 21.0) * smoothstep(-0.15, 0.55, abs(q.x + 0.08)) + 0.010 + abs(fract(q.x * 62.0 + noise(vec2(q.x * 30.0, 2.0))) - 0.5) * 0.014 * hash1(floor(q.x * 62.0 + noise(vec2(q.x * 30.0, 2.0))));
  float soft = px * 1.5 + (isLake ? 0.004 : 0.0);
  vec3 air = c * 0.10 + a * 0.035 * (0.5 + loudness * 0.8 + impact * 3.0);
  col = mix(col, air, smoothstep(soft, -soft, q.y - far) * 0.92);
  col = mix(col, c * 0.012, smoothstep(soft, -soft, q.y - near2));
  if (isLake) {
    col *= mix(0.80, 0.34, smoothstep(0.0, 0.34, -y));
    // Mist lying along the far shore.
    col += (a * 0.35 + c) * 0.06 * exp(y * 60.0) * (0.5 + loudness * 0.6);
  } else col += (a * 0.35 + c) * 0.06 * exp(-y * 40.0) * (0.5 + loudness * 0.6);
  gl_FragColor = vec4(col, 1.0);
}`;

import { defineVisualiser, mix, pick, type Frame } from "../engine";
import { rgb, studio } from "../studio";

const side = 44;

/**
 * The record's own cover, broken into a block of lamps and pulled up out of
 * itself by the music. Quiet, it lies nearly flat and reads as the sleeve;
 * loud, each block stands as high as its brightness and its band of the
 * spectrum. Kicks run out from the middle as a wave, a build presses it flat
 * and lights it from within, and a drop throws the blocks up. Each section
 * moves the eye. Its colours are the cover's.
 */
export const sleeve = defineVisualiser({
  id: "sleeve",
  name: "Sleeve",
  about: "The album's own cover as a block of lit columns, pulled up out of itself by the music. Quiet, it lies flat and reads as the sleeve; kicks run out through it and drops throw it up.",
  dials: {
    height: { label: "Height", min: 0.2, max: 2, step: 0.05, value: 1 },
    wave: { label: "Kick wave", min: 0, max: 2, step: 0.05, value: 1 },
    glow: { label: "Inner light", min: 0, max: 2, step: 0.05, value: 1 },
    drift: { label: "Camera drift", min: 0, max: 2, step: 0.05, value: 1 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 1.3e6, rows: 8 });
    const blocks = gpu.shade(fragment);
    let art: WebGLTexture | null = null;
    let shown: Frame["cover"] = null;
    // Height of the eye, how far, and its turn round the cover.
    const eyes = [[1.3, 1.1, 0.5], [2.0, 0.3, 0.02], [0.78, 1.5, -0.62]];
    return {
      resize: gpu.resize,
      draw(f, v) {
        gpu.listen(f);
        if (!art || f.cover !== shown) {
          if (art) gpu.drop(art);
          shown = f.cover;
          art = gpu.picture(shown ?? plain(f));
        }
        const eye = pick(f, 3, 95);
        const camera = eyes[eye.from]!.map((value, i) => mix(value, eyes[eye.to]![i]!, eye.p));
        camera[2]! += Math.sin(f.clock * 0.13) * 0.3 * v.drift;
        camera[0]! += Math.sin(f.clock * 0.1) * 0.08 * v.drift;
        blocks({ art, camera, tall: v.height * (0.16 + f.energy * 0.75 + f.loudness * 0.3 + f.impact * 0.7) * (1 - f.rise * 0.8), ripple: v.wave, inner: v.glow });
        gpu.finish({ glow: 0.4 + f.kick * 0.2 + f.rise * 0.3, vignette: 0.4, fringe: f.impact * 0.01 });
      },
      dispose: gpu.dispose,
    };
  },
});

/** What stands in for a cover until it arrives: the section's colours, lightest in the middle. */
function plain({ palette }: Frame) {
  const [main, second, deep] = palette.map((colour) => [...rgb(colour).map((channel) => channel * 255), 255]) as [number[], number[], number[]];
  return { width: 3, height: 3, data: new Uint8Array([deep, main, deep, main, second, main, deep, main, deep].flat()) };
}

const fragment = `
uniform sampler2D art; uniform vec3 camera; uniform float tall, ripple, inner;
const float n = ${side}.0;

vec3 paint(vec2 id) { vec3 s = texture2D(art, (id + 0.5) / n).rgb; return s * s * (s * 0.3 + 0.7); }
float height(vec2 id) {
  if (id.x < 0.0 || id.y < 0.0 || id.x >= n || id.y >= n) return -1.0;
  vec3 s = paint(id);
  float bright = dot(s, vec3(0.3, 0.55, 0.15));
  vec2 p = (id + 0.5) / n - 0.5;
  float r = length(p);
  float own = hash(id);
  // Its band: bass in the middle of the cover, treble at the edges, no two neighbours quite alike.
  float level1 = heard(sat(r * 1.25 + (own - 0.5) * 0.22));
  float wave1 = pow(past(0.05, r * 13.0), 4.0) * ripple;
  return 0.012 + (0.16 + bright * 0.75 + own * 0.12) * level1 * tall * 0.42 + wave1 * 0.07 * (0.4 + tall) + impact * own * own * 0.22;
}
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * res) / min(res.x, res.y);
  float s1 = sin(camera.z), k1 = cos(camera.z);
  vec3 aim = vec3(0.0, 0.03, 0.0);
  vec3 ro = vec3(-s1 * camera.y, camera.x, -k1 * camera.y);
  vec3 ahead = normalize(aim - ro), right = normalize(vec3(ahead.z, 0.0, -ahead.x)), up = cross(ahead, right);
  vec3 rd = normalize(ahead * 1.75 + right * uv.x + up * uv.y);
  float px = 1.0 / (min(res.x, res.y) * 1.75);
  // In cells of the cover, one across: walk from cell to cell along the line of sight.
  vec3 o = vec3((ro.x + 0.5) * n, ro.y, (ro.z + 0.5) * n), d = vec3(rd.x * n, rd.y, rd.z * n);
  float roof = 0.75;
  float t = max(0.0, (roof - o.y) / d.y);
  // To the edge of the cover, if the line comes down outside it.
  vec2 inv = 1.0 / (d.xz + vec2(0.00001));
  vec2 t0 = -o.xz * inv, t1 = (vec2(n) - o.xz) * inv;
  float enter = max(max(min(t0.x, t1.x), min(t0.y, t1.y)), t), leave = min(max(t0.x, t1.x), max(t0.y, t1.y));
  vec3 col = c * 0.0;
  float ground = -o.y / d.y;
  vec3 floor1 = ro + rd * ground;
  vec2 over = max(abs(floor1.xz) - 0.5, vec2(0.0));
  // The table: dark, lit by what stands on it.
  vec2 beside = clamp(floor1.xz + 0.5, vec2(0.02), vec2(0.98));
  vec3 spill = vec3(0.0);
  for (int i = 0; i < 8; i++) { float a1 = float(i) * 0.785; spill += texture2D(art, clamp(beside + vec2(cos(a1), sin(a1)) * 0.10, vec2(0.0), vec2(1.0))).rgb; }
  spill = spill * spill / 64.0;
  col = spill * exp(-length(over) * 7.0) * (0.10 + loudness * 0.12 + kick * 0.22) * (0.4 + inner * 0.6) + vec3(0.004);
  if (leave > enter) {
    t = enter + 0.0001;
    vec3 p = o + d * t;
    vec2 id = floor(p.xz), way = sign(d.xz);
    vec2 step1 = abs(inv);
    vec2 next = (id + max(way, vec2(0.0)) - o.xz) * inv;
    // Come in at the side of the cover, the first face met is the side of a block.
    vec2 door = min(t0, t1);
    vec3 normal = max(door.x, door.y) < (roof - o.y) / d.y ? vec3(0.0, 1.0, 0.0) : door.x > door.y ? vec3(-way.x, 0.0, 0.0) : vec3(0.0, 0.0, -way.y);
    bool hit = false;
    float h = 0.0;
    for (int i = 0; i < 100; i++) {
      h = height(id);
      if (h < 0.0) break;
      float out1 = min(next.x, next.y);
      float low = o.y + d.y * out1;
      if (o.y + d.y * t < h) { hit = true; break; }
      if (low < h) { t = (h - o.y) / d.y; normal = vec3(0.0, 1.0, 0.0); hit = true; break; }
      t = out1;
      if (next.x < next.y) { id.x += way.x; next.x += step1.x; normal = vec3(-way.x, 0.0, 0.0); }
      else { id.y += way.y; next.y += step1.y; normal = vec3(0.0, 0.0, -way.y); }
    }
    if (hit && o.y + d.y * t >= 0.0) {
      p = o + d * t;
      vec3 hue = paint(id);
      vec2 in1 = fract(p.xz) - 0.5;
      float r = length((id + 0.5) / n - 0.5);
      float wave1 = pow(past(0.05, r * 13.0), 4.0) * ripple;
      vec3 light1 = normalize(vec3(-0.45, 0.8, -0.35));
      float day = sat(dot(normal, light1));
      float top = normal.y;
      // A bevel round the top of each block, and dark down between them.
      vec2 e = abs(in1);
      float edge = max(e.x, e.y);
      float wide = px * t * n;
      float rim = smoothstep(0.40, 0.47, edge) * top * smoothstep(0.35, 0.05, wide);
      float down = top > 0.5 ? 1.0 : exp(-(h - p.y) * 5.0);
      float gap = top > 0.5 ? smoothstep(0.5, 0.475 - wide, edge) : 1.0;
      float glowing = (0.10 + tall * 0.10 + wave1 * 1.4 + rise * 0.7 + impact * 1.2 + loudness * 0.10) * inner;
      col = hue * (0.34 + day * 0.9) * down * mix(0.35, 1.0, gap);
      col += hue * glowing * mix(1.0, 0.7, top) * down * 1.5;
      col += (hue * 1.6 + 0.10) * rim * (0.16 + 0.35 * sat(dot(normalize(vec3(in1.x, 0.6, in1.y)), light1)) + hat * 0.12);
      // Shaded by a taller neighbour toward the light.
      float tallest = max(height(id + vec2(-1.0, 0.0)), height(id + vec2(0.0, -1.0)));
      col *= 1.0 - 0.5 * sat((tallest - p.y) * 9.0) * top;
      vec3 half1 = normalize(light1 - rd);
      col += vec3(1.0, 0.95, 0.9) * pow(sat(dot(normal, half1)), 40.0) * 0.18 * down;
    }
  }
  gl_FragColor = vec4(col, 1.0);
}`;

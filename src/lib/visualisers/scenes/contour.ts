import { defineVisualiser, mix, pick } from "../engine";
import { studio } from "../studio";

/**
 * The spectrum as land: new ground is laid down with the beat at the near
 * edge and carries off into the distance. It is black, and seen only by the
 * lines drawn on it. Each section draws and views it another way (ridgelines
 * from the front, a map's lines of equal height from the corner, a net from
 * low down, or the map from straight above), the camera moving there ahead of
 * it. The ground of each bar's first beat is lit in colour, and a stop lays
 * it flat.
 */
export const contour = defineVisualiser({
  id: "contour",
  name: "Contour",
  about: "The spectrum as black land, seen only by the lines drawn on it. Sections move the camera and change the lines: ridges, contours of equal height, a net, or a map from above. Downbeats glow.",
  dials: {
    lines: { label: "Lines", min: 10, max: 60, step: 1, value: 30 },
    height: { label: "Height", min: 0.2, max: 2, step: 0.05, value: 1 },
    drift: { label: "Camera drift", min: 0, max: 1, step: 0.05, value: 0.5 },
    weight: { label: "Line weight", min: 0.5, max: 3, step: 0.1, value: 1.2 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 1.8e6, rows: 6 });
    const land = gpu.shade(fragment);
    // For each way: ridgelines, contours, net lines; then the camera's height, distance, aim and turn.
    const ways = [
      { lines: [1, 0, 0], camera: [1.35, 2.3, 0.05, 0] },
      { lines: [0, 1, 0], camera: [1.9, 2.0, -0.05, 0.62] },
      { lines: [0.7, 0, 1], camera: [0.72, 2.25, 0.18, -0.4] },
      { lines: [0.12, 1, 0], camera: [3.6, 0.25, 0, 0.3] },
    ];
    return {
      resize: gpu.resize,
      draw(f, v) {
        gpu.listen(f);
        const way = pick(f, ways.length, 7);
        const [from, to] = [ways[way.from]!, ways[way.to]!];
        const camera = from.camera.map((value, i) => mix(value, to.camera[i]!, way.p));
        camera[3]! += Math.sin(f.clock * 0.13) * 0.28 * v.drift;
        camera[0]! += Math.sin(f.clock * 0.09) * 0.15 * v.drift - f.rise * 0.35;
        camera[1]! -= f.kick * 0.03 + f.impact * 0.25;
        land({ kinds: from.lines.map((value, i) => mix(value, to.lines[i]!, way.p)), camera, lines: v.lines, tall: v.height * (0.75 + f.loudness * 0.3 + f.impact * 0.5), weight: v.weight });
        gpu.finish({ glow: 0.45 + f.kick * 0.2, vignette: 0.35, fringe: 0.0015 + f.impact * 0.01 });
      },
      dispose: gpu.dispose,
    };
  },
});

const fragment = `
uniform vec3 kinds; uniform vec4 camera; uniform float lines, tall, weight;
const float long1 = 3.4;

float land(vec2 p) {
  float side = abs(p.x) / 1.7;
  float age = p.y * 18.0;
  // Bass down the middle, treble out at the sides, uneven the way ground is.
  float band = 0.07 + side * 0.8;
  float h = past(band, age);
  float rough = noise(vec2(p.x * 5.5 + 20.0, (travel - age) * 0.35)) * 0.75 + noise(vec2(p.x * 13.0, (travel - age) * 0.6 + 9.0)) * 0.35;
  float shore = smoothstep(1.0, 0.72, side) * smoothstep(0.0, 0.12, p.y) * smoothstep(long1, long1 - 0.9, p.y);
  return (h * h * (0.3 + rough) * mix(0.72, 0.42, side) + rough * 0.03) * shore * tall;
}
float stroke(float x, float wide) { float d = abs(fract(x) - 0.5); return smoothstep(wide, wide * 0.35, 0.5 - d); }

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * res) / min(res.x, res.y);
  vec3 mid = vec3(0.0, 0.10 + camera.z, 0.0);
  float s = sin(camera.w), k = cos(camera.w);
  vec3 ro = vec3(-s * camera.y, camera.x, -k * camera.y);
  vec3 ahead = normalize(mid - ro), right = normalize(vec3(ahead.z, 0.0, -ahead.x) + vec3(0.0001, 0.0, 0.0)), up = cross(ahead, right);
  vec3 rd = normalize(ahead * 1.35 + right * uv.x + up * uv.y);
  float lift = long1 * 0.5;
  vec3 col = c * 0.05 * (1.0 - abs(uv.y)) ;
  // Down to the tallest the land can be, then along it.
  float roof = 0.85 * max(1.0, tall);
  float t = rd.y < -0.001 ? max(0.0, (roof - ro.y) / rd.y) : 99.0;
  bool hit = false;
  if (ro.y < roof) t = 0.05;
  vec3 p = ro;
  float was = t;
  for (int i = 0; i < 96; i++) {
    p = ro + rd * t;
    if (p.y < -0.02 || t > 9.0) break;
    float gap = p.y - land(vec2(p.x, p.z + lift));
    if (gap < 0.0015) { hit = true; break; }
    was = t;
    t += clamp(gap * 0.4, 0.006, 0.09);
  }
  if (hit) {
    // Back a little and forward by halves, for a clean line where it was stepped over.
    float near = was, far = t;
    for (int i = 0; i < 5; i++) { float m = 0.5 * (near + far); vec3 q = ro + rd * m; if (q.y < land(vec2(q.x, q.z + lift))) far = m; else near = m; }
    t = far;
    p = ro + rd * t;
  }
  vec2 g = vec2(p.x, p.z + lift);
  if (hit && abs(g.x) < 1.72 && g.y > 0.0 && g.y < long1) {
    float e = 0.008;
    float h = land(g);
    vec2 slope = vec2(land(g + vec2(e, 0.0)) - h, land(g + vec2(0.0, e)) - h) / e;
    vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));
    float px = t / (min(res.x, res.y) * 1.35);
    float lean = max(0.12, abs(dot(n, rd)));
    float age = g.y * 18.0;
    // How fast each count runs along the ground sets how wide its line must be to look one width from here.
    float rowsAt = lines / long1;
    float moving = (g.y * 18.0 - fract(travel)) / 18.0;
    float ridge = stroke(moving * rowsAt, min(0.45, weight * px * rowsAt / max(0.2, sqrt(lean))));
    float levels = lines * 0.62;
    float steep = length(slope);
    float level1 = stroke(h * levels + 0.25, min(0.42, weight * px * levels * max(steep, 0.05) / sqrt(lean) * 1.1)) * smoothstep(0.010, 0.03, h);
    float netX = stroke(g.x * lines * 0.32, min(0.45, weight * px * lines * 0.32));
    float drawn = max(max(ridge * kinds.x, level1 * kinds.y), netX * kinds.z);
    float up1 = smoothstep(0.0, 0.42 * tall, h);
    float first = downbeat(age);
    vec3 pen = mix(mix(a * 0.55 + 0.05, a * 0.6 + 0.4, up1), b * 0.7 + 0.5, smoothstep(0.55, 1.0, up1));
    pen = mix(pen, a * 1.8 + 0.12, first * 0.85);
    float off = exp(-g.y * 0.42);
    // The ground itself: black, with a little of the light that is on it, and lit from under where it stands tall.
    float day = sat(dot(n, normalize(vec3(-0.5, 0.6, -0.4))));
    vec3 ground = c * (0.02 + 0.10 * day) + a * up1 * up1 * (0.10 + kick * 0.25) + mix(c, a, up1) * kinds.y * 0.10 * up1;
    col = ground * off + pen * drawn * (0.25 + 1.15 * up1 + first * 0.8 + kick * 0.4 * exp(-g.y * 2.0)) * off;
    col += a * first * 0.06 * off;
    // It gives out into the dark rather than ending at an edge.
    float shore = smoothstep(1.7, 1.45, abs(g.x)) * smoothstep(0.0, 0.10, g.y) * smoothstep(long1, long1 - 0.7, g.y);
    col = mix(c * 0.05 * (1.0 - abs(uv.y)), col, shore);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

import { defineVisualiser, pick } from "../engine";
import { studio } from "../studio";

/**
 * The spectrum analyser as a lit display behind glass: columns of segments
 * that burn from colour toward white the higher they go, with the unlit ones
 * just showing, and caps that hang and fall. It stands on black lacquer that
 * gives it back, with the last beats' columns standing dim behind it. Each
 * section lays it out another way: a row, a pair from the middle, or a ring.
 */
export const spectrum = defineVisualiser({
  id: "spectrum",
  name: "Spectrum",
  about: "Lit segments behind glass on black lacquer, unlit ones just showing, caps that hang and fall, and the last beats standing dim behind. Sections lay it out as a row, a pair or a ring.",
  dials: {
    bars: { label: "Bars", min: 16, max: 64, step: 4, value: 40 },
    height: { label: "Height", min: 0.3, max: 1.5, step: 0.05, value: 1 },
    segments: { label: "Segments", min: 8, max: 60, step: 2, value: 26 },
    echo: { label: "Echo", min: 0, max: 2, step: 0.05, value: 1 },
    gap: { label: "Gap", min: 0.05, max: 0.7, step: 0.05, value: 0.25 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 2.4e6, rows: 4 });
    const display = gpu.shade(fragment);
    return {
      resize: gpu.resize,
      draw(f, v) {
        gpu.listen(f);
        const layout = pick(f, 3, 14);
        display({ bars: v.bars, tall: v.height, segments: v.segments, echo: v.echo, gap: v.gap, from: layout.from, to: layout.to, turned: layout.p });
        gpu.finish({ glow: 0.6 + f.kick * 0.25, vignette: 0.35, fringe: f.impact * 0.01 });
      },
      dispose: gpu.dispose,
    };
  },
});

const fragment = `
uniform float bars, tall, segments, echo, gap, from, to, turned;

// One column's light at a height up it (0 to 1): x across the column (-0.5 to 0.5), px a pixel in each.
vec3 column(float along, float x, float up, vec2 px, float age, float strength) {
  if (up < 0.0 || up > 1.05) return vec3(0.0);
  float n = floor(up * segments), in1 = fract(up * segments) - 0.5;
  float side = smoothstep(0.5 - gap * 0.5, 0.5 - gap * 0.5 - px.x * 1.5, abs(x));
  float seg = smoothstep(0.40, 0.40 - px.y * segments * 1.5, abs(in1));
  float level1 = age > 0.0 ? past(along, age) : heard(along);
  float on = smoothstep(-0.5, 0.5, level1 * segments - n);
  float hit = along < 0.22 ? kick : along > 0.78 ? hat : along > 0.33 && along < 0.7 ? snare : 0.0;
  float high = (n + 0.5) / segments;
  vec3 hue = mix(a, b, smoothstep(0.15, 0.85, along * 0.55 + high * 0.55));
  hue = mix(hue, hue * 0.6 + 0.55, smoothstep(0.55, 1.0, high));
  // A segment is a little lamp: brighter in its middle, and at the top of the column.
  float dome = 1.0 - 1.1 * x * x - 0.5 * in1 * in1;
  float crest = exp(-max(0.0, level1 * segments - n - 1.0) * 0.55);
  vec3 col = hue * on * (0.75 + high * 0.9 + crest * 1.3 + hit * 1.1) * dome;
  if (age <= 0.0) {
    col += mix(c, hue, 0.4) * 0.030 * (1.0 - on);
    float peak = floor(cap(along) * segments);
    col += (hue * 0.4 + 0.75) * step(abs(n - peak), 0.4) * step(0.5, peak) * 1.7;
  }
  return col * side * seg * strength;
}
vec3 row(vec2 p, float wide, float base, float high, float px, float age, float strength) {
  float x = (p.x / wide * 0.5 + 0.5);
  if (x < 0.0 || x > 1.0) return vec3(0.0);
  float at = x * bars, id = floor(at);
  return column((id + 0.5) / bars, fract(at) - 0.5, (p.y - base) / high, vec2(px * bars / (2.0 * wide), px / high), age, strength);
}
vec3 stand(vec2 p, float kind, float px) {
  float half1 = 0.5 * res.x / min(res.x, res.y);
  vec3 col = vec3(0.0);
  if (kind < 0.5) {
    float floor1 = -0.24, wide = half1 * 0.88, high = 0.62 * tall;
    // Its echoes stand behind, smaller and higher the older they are.
    for (int i = 3; i >= 1; i--) {
      float k = float(i);
      col = max(col, row(vec2(p.x, p.y), wide * (1.0 - k * 0.075), floor1 + k * 0.035, high * (1.0 - k * 0.09), px, k * 2.0, 0.16 * echo / k));
    }
    vec3 front = row(p, wide, floor1, high, px, 0.0, 1.0);
    col = max(col, front) + front * 0.2;
    if (p.y < floor1) {
      float down = floor1 - p.y;
      // Lacquer: the reflection, softer and fainter the further from the foot, over a sheen.
      vec3 back = vec3(0.0);
      for (int i = -2; i <= 2; i++) back += row(vec2(p.x + float(i) * down * 0.012, floor1 + down * 1.1 + float(i) * down * 0.03), wide, floor1, high, px + down * 0.03, 0.0, 0.2);
      col = back * 0.42 * exp(-down * 5.0) + c * 0.03 * exp(-down * 3.0);
    }
    return col;
  }
  if (kind < 1.5) {
    float wide = half1 * 0.92;
    float x = abs(p.x) / wide;
    // Bass at the middle and out both ways, up and down alike.
    vec2 q = vec2(x * 2.0 - 1.0, abs(p.y) - 0.012);
    if (x > 1.0) return col;
    float n = floor(bars * 0.62), at = x * n;
    float along = (floor(at) + 0.5) / n;
    col = column(along, fract(at) - 0.5, q.y / (0.44 * tall), vec2(px * n / wide, px / (0.44 * tall)), 0.0, p.y < 0.0 ? 0.6 : 1.0);
    for (int i = 1; i <= 2; i++) col = max(col, column(along, fract(at) - 0.5, q.y / (0.44 * tall), vec2(px * n / wide, px / (0.44 * tall)), float(i) * 2.0, 0.14 * echo / float(i)));
    col += mix(a, b, x) * smoothstep(px * 2.0, 0.0, abs(p.y)) * 0.9 * (0.3 + kick);
    return col;
  }
  float r = length(p), round1 = fract(atan(p.x, p.y) / (2.0 * PI) + clock * 0.012);
  float along = abs(round1 * 2.0 - 1.0);
  float inner = 0.17 + kick * 0.012, high = 0.32 * tall;
  float n = bars * 1.8, at = round1 * n;
  float mid = abs((floor(at) + 0.5) / n * 2.0 - 1.0);
  float arc = 2.0 * PI * max(r, 0.05) / n;
  col = column(mid, fract(at) - 0.5, (r - inner) / high, vec2(px / arc, px / high), 0.0, 1.0);
  for (int i = 1; i <= 2; i++) col = max(col, column(mid, fract(at) - 0.5, (r - inner) / high, vec2(px / arc, px / high), float(i) * 2.0, 0.14 * echo / float(i)));
  // The hub: a lens lit by the kick.
  float hub = smoothstep(inner * 0.86, inner * 0.86 - px * 2.0, r);
  col += hub * (a * (0.05 + kick * 0.5 + impact) * (1.0 - r / inner * 0.8) + (b * 0.5 + 0.3) * pow(sat(1.0 - length(p - vec2(-0.05, 0.06)) * 9.0), 2.0) * 0.35);
  col += mix(a, b, along) * smoothstep(px * 2.0, 0.0, abs(r - inner * 0.93)) * (0.5 + kick * 1.4);
  return col;
}
void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * res) / min(res.x, res.y);
  float px = 1.0 / min(res.x, res.y);
  vec3 col = stand(p, from, px);
  if (turned > 0.0) col = mix(col, stand(p, to, px), turned);
  col += c * 0.035 * exp(-dot(p, p) * 2.0) * (0.5 + loudness + impact * 5.0);
  gl_FragColor = vec4(col, 1.0);
}`;

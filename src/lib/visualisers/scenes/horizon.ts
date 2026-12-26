import { defineVisualiser, pick } from "../engine";
import { studio } from "../studio";

/**
 * The neon horizon, built as a place: a wet black road with the grid drawn
 * in light under it, ranges on both sides that rise with the spectrum (bass
 * by the road, treble far out), and a sun that lies long on the wet. The
 * road moves a line a beat, a build pulls the camera low, and a drop flares
 * the sun. Each section picks the sun (banded, a ring or an eclipse).
 */
export const horizon = defineVisualiser({
  id: "horizon",
  name: "Horizon",
  about: "A wet neon road toward a low sun, between ranges that rise with the spectrum. The road moves a line each beat, builds pull the camera down to it, drops flare the sun.",
  dials: {
    sun: { label: "Sun size", min: 0.1, max: 0.5, step: 0.01, value: 0.27 },
    peaks: { label: "Mountains", min: 0, max: 2, step: 0.05, value: 1 },
    wet: { label: "Wet road", min: 0, max: 1, step: 0.05, value: 0.75 },
    grid: { label: "Grid light", min: 0, max: 2, step: 0.05, value: 1 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 1.5e6, rows: 4 });
    const view = gpu.shade(fragment);
    let road = 0;
    return {
      resize: gpu.resize,
      draw(f, v) {
        gpu.listen(f);
        // A row a beat, eased across the beat so that it glides; on its own clock where there is no beat.
        road = f.beat >= 0 ? f.beat + (f.stop ? 0 : 1 - (1 - f.beatPhase) ** 1.8) : road + f.dt * 2 * (0.4 + f.loudness);
        const sun = pick(f, 3, 15);
        view({ road: road % 512, size: v.sun, peaks: v.peaks, wet: v.wet, grid: v.grid, from: sun.from, to: sun.to, turned: sun.p });
        gpu.finish({ glow: 0.5 + f.kick * 0.15 + f.impact * 0.5, vignette: 0.4, fringe: 0.0015 + f.impact * 0.01 });
      },
      dispose: gpu.dispose,
    };
  },
});

const fragment = `
uniform float road, size, peaks, wet, grid, from, to, turned;

// The sun's face at a place on it (its edge at 1): a disc cut by bands, a ring, or a disc eclipsed.
float face(float kind, vec2 s, float soft) {
  float r = length(s);
  float disc = smoothstep(1.0 + soft, 1.0 - soft, r);
  if (kind < 0.5) {
    float down = -s.y * 5.0 + clock * 0.35;
    float cut = smoothstep(0.0, 0.08, abs(fract(down) - 0.5) - 0.5 + 0.5 * sat(0.92 - max(0.0, 0.15 - s.y) * 0.62));
    return disc * mix(1.0, cut, step(s.y, 0.2));
  }
  if (kind < 1.5) return disc * smoothstep(0.76 - soft, 0.76 + soft, r) * 1.6;
  vec2 moon = s - vec2(0.16 * sin(clock * 0.15) + 0.1, 0.1);
  return disc * smoothstep(0.93 - soft, 0.93 + soft, length(moon)) * 2.6 + smoothstep(0.3, 0.0, abs(r - 1.0)) * 0.12 * step(0.95, length(moon));
}
vec3 sky(vec2 d, float soft) {
  vec3 col = mix(c * 0.55, c * 0.03, smoothstep(0.0, 0.75, d.y)) + a * 0.28 * exp(-max(d.y, 0.0) * 9.0);
  col += c * snare * 0.12 * exp(-d.y * 3.0);
  float big = size * (1.0 + barPulse * 0.03 + kick * 0.035 + impact * 0.16);
  vec2 s = (d - vec2(0.0, big * 0.55)) / big;
  float r = length(s);
  col += mix(a, b, 0.35) * (0.13 / (0.3 + r * r)) * (0.55 + loudness * 0.5 + kick * 0.45 + impact * 2.6) * smoothstep(5.0, 1.0, r);
  // An eclipse's moon is dark against the glow.
  float dark = (from > 1.5 ? 1.0 - turned : 0.0) + (to > 1.5 ? turned : 0.0);
  vec2 moon = s - vec2(0.16 * sin(clock * 0.15) + 0.1, 0.1);
  col *= 1.0 - dark * 0.94 * smoothstep(0.95 + soft, 0.95 - soft, length(moon)) * step(r, 1.08);
  float shown = face(from, s, soft);
  if (turned > 0.0) shown = mix(shown, face(to, s, soft), turned);
  vec3 hot = mix(a * 1.5, b * 2.0 + 0.35, smoothstep(-0.9, 0.9, s.y));
  col += hot * shown * (1.0 + kick * 0.35 + impact * 1.6);
  // Stars, where the glow leaves room for them.
  vec2 cell = floor(d * 90.0);
  float star = step(0.985, hash(cell)) * smoothstep(0.42, 0.05, length(fract(d * 90.0) - 0.5 - (hash2(cell + 3.0) - 0.5) * 0.5));
  col += star * smoothstep(0.12, 0.5, d.y) * (0.25 + 0.6 * hash(cell + floor(clock * 3.0)) * (0.4 + hat)) * step(1.05, r);
  return col;
}
// The ground's height: flat road, then ridges that stand still on the ground and rise with their part of the spectrum.
float land(vec2 p, float t) {
  float out1 = abs(p.x) - 2.6;
  if (out1 < 0.0) return 0.0;
  float along = sat(out1 / 11.0);
  vec2 q = vec2(p.x, p.y + road) * 0.42 + 37.0;
  float crag = 1.0 - abs(noise(q) * 2.0 - 1.0);
  crag = crag * crag * 0.75 + (1.0 - abs(noise(q * 2.3 + 7.0) * 2.0 - 1.0)) * 0.3 * smoothstep(26.0, 6.0, t);
  return smoothstep(0.0, 3.4, out1) * crag * (0.35 + heard(along * 0.9) * 2.4) * (0.7 + along * 1.3) * peaks;
}
float wire(float x, float w) { float d = abs(fract(x + 0.5) - 0.5); return exp(-d * d / (w * w)); }

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * res) / min(res.x, res.y);
  float high = 1.15 - rise * 0.55;
  vec3 ro = vec3(0.0, high, 0.0);
  vec2 d = vec2(uv.x, uv.y + 0.13 + rise * 0.03);
  vec3 rd = normalize(vec3(d.x, d.y, 1.15));
  vec2 seen = d / 1.15;
  float t = 0.4;
  bool hit = false;
  if (seen.y < 0.62) {
    for (int i = 0; i < 90; i++) {
      vec3 p = ro + rd * t;
      float gap = p.y - land(p.xz, t);
      if (gap < 0.002 * t) { hit = true; break; }
      if (t > 46.0 || p.y > 5.5) break;
      t += max(0.012 * t, gap * 0.36);
    }
  }
  vec3 col;
  float soft = 3.0 / (min(res.x, res.y) * size);
  if (hit && t < 46.0) {
    vec3 p = ro + rd * t;
    float e = 0.03 + t * 0.012;
    vec3 n = normalize(vec3(land(p.xz - vec2(e, 0.0), t) - land(p.xz + vec2(e, 0.0), t), 2.0 * e, land(p.xz - vec2(0.0, e), t) - land(p.xz + vec2(0.0, e), t)));
    float px = t / min(res.x, res.y);
    float flat1 = smoothstep(2.9, 2.3, abs(p.x));
    // Lines as wide as they'd look from here, and as faint once they are finer than a pixel.
    float wx = 0.016 + px * 1.1, wz = 0.016 + px * 1.1 / max(0.05, -rd.y + 0.02) * 0.6;
    float lx = wire(p.x, wx) * min(1.0, 0.03 / wx + 0.25);
    float lz = wire(p.z + road, wz) * min(1.0, 0.03 / wz + 0.06);
    float barLine = wire((p.z + road) / 4.0, wz / 4.0 * 1.6);
    float lines = lx + lz + barLine * 0.8;
    float rim = pow(1.0 - sat(dot(n, -rd)), 3.0);
    vec3 neon = mix(a, b, sat((abs(p.x) - 2.0) / 11.0));
    vec3 toSun = normalize(vec3(0.0, 0.16, 1.0));
    col = c * 0.05 * (1.0 - flat1) + neon * rim * 0.35 * (1.0 - flat1);
    // Ridges catch the sun from behind.
    col += mix(a, b, 0.5) * pow(sat(dot(n, toSun)), 2.0) * 0.5 * (1.0 - flat1) * (0.5 + loudness * 0.5);
    col += neon * lines * grid * (0.55 + kick * 0.9 + energy * 0.5 + hat * 0.3) * mix(0.75, 1.15, flat1);
    // The wet road gives the sky back, broken up lengthways.
    float rough = (noise(vec2(p.x * 5.0, (p.z + road) * 1.4)) - 0.5) * 0.05 + (noise(vec2(p.x * 17.0, (p.z + road) * 5.0)) - 0.5) * 0.02;
    float fresnel = 0.06 + 0.94 * pow(1.0 - sat(-rd.y), 5.0);
    vec3 back = sky(vec2(seen.x + rough * 0.6, -seen.y + abs(rough) * 1.5), soft * 9.0 + 0.05);
    col += back * fresnel * flat1 * wet;
    float haze = 1.0 - exp(-t * t * 0.0009);
    col = mix(col, sky(vec2(seen.x, max(seen.y, 0.0) * 0.4), 0.2) * 0.55, haze);
  } else col = sky(vec2(seen.x, max(seen.y, 0.0)), soft);
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}`;

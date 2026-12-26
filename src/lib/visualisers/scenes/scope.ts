import { blend, defineVisualiser, landing, mix, waveLength } from "../engine";
import { light, studio } from "../studio";

/** The wave's samples are drawn as this many runs of the beam each. */
const finer = 3;
const count = waveLength * finer;

/**
 * An oscilloscope drawn by its beam: the brighter where the beam lingers and
 * the fainter where it races, on phosphor that burns white, then the
 * section's colour, then dies away slowly in its deep one. Each section
 * switches the display (an XY figure, a ring, or stacked traces); kicks drive
 * the beam harder and a drop splits it in three.
 */
export const scope = defineVisualiser({
  id: "scope",
  name: "Scope",
  about: "The sound wave as a real beam on phosphor: bright where it lingers, faint where it races, with a slow afterglow. Sections switch between an XY figure, a ring and stacked traces.",
  dials: {
    gain: { label: "Gain", min: 0.2, max: 2, step: 0.05, value: 0.9 },
    afterglow: { label: "Afterglow", min: 0, max: 0.98, step: 0.01, value: 0.9 },
    lag: { label: "XY lag", min: 1, max: 128, step: 1, value: 28 },
    focus: { label: "Beam width", min: 0.5, max: 4, step: 0.1, value: 1.4 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 2.6e6 });
    const phosphor = gpu.shade(phosphorFragment);
    const beam = gpu.shapes(beamVertex, beamFragment);
    // The beam's straight runs: which, which end of it, and which side.
    const spot = gpu.numbers(new Float32Array(Array.from({ length: count }, (_, i) => [[0, -1], [1, -1], [0, 1], [1, -1], [1, 1], [0, 1]].flatMap(([end, side]) => [i, end!, side!])).flat()), 3);
    let level = 0.1;
    return {
      resize: gpu.resize,
      draw(f, v) {
        gpu.listen(f);
        const source = f.wave;
        const n = source.length;
        // Gain follows the wave's recent level, so quiet and loud masters both fill the screen; a soft clip keeps hits in their lane.
        let sum = 0;
        for (let i = 0; i < n; i++) sum += source[i]! ** 2;
        const rms = Math.sqrt(sum / n);
        level += (rms - level) * (1 - Math.exp(-f.dt / (rms > level ? 0.05 : 0.12)));
        const gain = (v.gain * 0.36) / Math.max(0.01, level);
        const unit = Math.min(...gpu.size);
        const size = unit * 0.46 * (1 + f.kick * 0.04 + f.impact * 0.15);
        const radius = (unit / 1000) * v.focus * (1 + f.kick * 0.5) * 2.4;
        const laneOf = (copy: number, bar: number) => ((copy + bar) % 3) - 1;
        const gliding = landing(f.barPhase, 0.25);
        const keep = v.afterglow ** Math.min(3, f.dt * 60);
        phosphor({ keep: f.dt ? keep : 0 });
        const shared = { gain, size, radius, drive: 0.95 + f.loudness * 0.5 + f.kick * 0.9 + f.impact * 0.8 };
        blend(f, 3, 13, (display, weight) => {
          const copies = display === 2 || f.impact > 0.1 ? 3 : 1;
          const last = display === 1 ? count : display === 0 ? count - v.lag * finer - 1 : count - 1;
          for (let copy = 0; copy < copies; copy++) {
            const strength = weight * (copy === 1 && display === 2 ? 1 : copies > 1 ? 0.7 : 1);
            beam({ spot }, last * 6, {
              ...shared,
              display,
              turned: display === 0 ? (copy * Math.PI * 2) / 3 + f.clock * 0.1 + Math.PI / 4 : f.clock * 0.2,
              // How far along the wave its other hand reads.
              ahead: (display === 0 ? v.lag : copy * 37) * finer,
              lane: display === 1 ? copy - (copies - 1) / 2 : mix(laneOf(copy, f.bar), laneOf(copy, f.bar + 1), gliding),
              hue: light(f.palette[copy === 2 ? 1 : 0]!).map((channel) => channel * strength),
            });
          }
        });
        gpu.finish({ glow: 0.8 + f.kick * 0.4, vignette: 0.55, fringe: 0.001 });
      },
      dispose: gpu.dispose,
    };
  },
});

// The glass: last frame's glow dying away, its light colours first, and a graticule etched where the glow just shows it.
const phosphorFragment = `
uniform float keep;
void main() {
  vec2 uv = gl_FragCoord.xy / res;
  vec3 was = last(uv);
  float lit = dot(was, vec3(0.333));
  // Fast at first, then slowly: hot phosphor falls to its colour, and its colour to the deep one.
  float dies = mix(keep, keep * keep * keep, smoothstep(0.04, 0.8, lit));
  vec3 col = mix(was, (c * 0.8 + a * 0.35) * lit * 2.2, 0.05) * dies;
  vec2 p = (gl_FragCoord.xy - 0.5 * res) / (min(res.x, res.y) * 0.115);
  vec2 g = abs(fract(p + 0.5) - 0.5);
  float w = 1.1 / (min(res.x, res.y) * 0.115);
  float lines = smoothstep(w * 1.5, w * 0.5, min(g.x, g.y));
  vec2 t = abs(fract(p * 5.0 + 0.5) - 0.5) / 5.0;
  float ticks = smoothstep(w * 1.5, w * 0.5, t.x) * step(abs(p.y), 0.09) + smoothstep(w * 1.5, w * 0.5, t.y) * step(abs(p.x), 0.09);
  col += (1.0 - keep) * (c * 0.4 + a * 0.12) * (lines * 0.10 + ticks * 0.2 + 0.022);
  gl_FragColor = vec4(max(col - 0.0002, vec3(0.0)), 1.0);
}`;

const beamVertex = `
attribute vec3 spot;
uniform float gain, size, radius, display, turned, ahead, lane; uniform vec3 hue;
const float count = ${count}.0;
float sample1(float k) { return wave((clamp(k, 0.0, ${waveLength - 1}.0) + 0.5) / ${waveLength}.0); }
// The wave at a place along it: a curve through the samples rather than corners between them, softly clipped.
float height(float i) {
  float x = mod(i, count) / ${finer}.0, k = floor(x), t = x - k;
  float p0 = sample1(k - 1.0), p1 = sample1(k), p2 = sample1(k + 1.0), p3 = sample1(k + 2.0);
  float y = p1 + 0.5 * t * (p2 - p0 + t * (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3 + t * (3.0 * (p1 - p2) + p3 - p0)));
  float e = exp(-2.0 * clamp(y * gain * 1.5, -9.0, 9.0));
  return (1.0 - e) / (1.0 + e) / 1.5;
}
vec2 place(float i) {
  if (display < 0.5) return turn(turned) * vec2(height(i), height(i + ahead)) * size * 1.35;
  if (display < 1.5) {
    float along = i / count, angle = along * 2.0 * PI + turned;
    // The wave's ends are eased together so that the ring closes.
    float close = min(1.0, min(along, 1.0 - along) * 12.0);
    return vec2(cos(angle), sin(angle)) * size * (0.62 + lane * 0.16 + height(i) * 0.42 * close);
  }
  return vec2((i / (count - 1.0) - 0.5) * res.x * 1.02, (lane * 0.26 + height(i + ahead) * 0.2) * res.y);
}
void main() {
  // Along the run and across it, in beam widths; its length is the spare number.
  vec2 from = place(spot.x), to = place(spot.x + 1.0), run = to - from;
  float far = max(0.0001, length(run));
  vec2 u = run / far * radius;
  vec2 p = (spot.y > 0.5 ? to + u : from - u) + vec2(-u.y, u.x) * spot.z;
  gl_Position = vec4(p * 2.0 / res, 0.0, 1.0);
  at = vec2(spot.y > 0.5 ? far / radius + 1.0 : -1.0, spot.z);
  ink = vec4(hue, far / radius);
}`;

// The light one straight run of the beam leaves: a round spot swept along it, spread over the time that took.
const beamFragment = `
uniform float drive;
float erf1(float x) { float s = sign(x), k = abs(x); k = 1.0 + (0.278393 + (0.230389 + 0.078108 * k * k) * k) * k; k *= k; return s - s / (k * k); }
void main() {
  float s = 0.32;
  float along = erf1(at.x / (1.4142 * s)) - erf1((at.x - ink.a) / (1.4142 * s));
  float light1 = along * exp(-at.y * at.y / (2.0 * s * s)) / max(ink.a, 0.02) * 0.05;
  light1 = min(light1, 1.4);
  gl_FragColor = vec4((ink.rgb * 1.5 + 0.10) * light1 * drive, 1.0);
}`;

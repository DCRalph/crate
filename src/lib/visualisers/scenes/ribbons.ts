import { blend, defineVisualiser, landing, pick } from "../engine";
import { studio } from "../studio";

/**
 * Silk ribbons of light turning in space, each woven of fine threads that
 * gather and shine where the silk turns edge on. Each section gives them a
 * new knot and a new symmetry (one, mirrored, four ways, or strung with
 * beads); the spectrum sets how wide the silk is along its length, kicks
 * swell it, snares shiver it, bars turn it, builds wind it tight and drops
 * throw it open. The next knot, turn and place all ease in ahead.
 */
export const ribbons = defineVisualiser({
  id: "ribbons",
  name: "Ribbons",
  about: "Silk ribbons of light, woven of fine threads, turning in space. Each section ties a new knot and symmetry, bars turn it, builds wind it tight, drops throw it open.",
  dials: {
    count: { label: "Ribbons", min: 1, max: 6, step: 1, value: 3 },
    trail: { label: "Trail", min: 0, max: 0.98, step: 0.01, value: 0.72 },
    swell: { label: "Beat swell", min: 0, max: 1.5, step: 0.05, value: 0.7 },
    flow: { label: "Flow", min: 0.1, max: 3, step: 0.05, value: 1 },
    width: { label: "Width", min: 0.2, max: 2, step: 0.05, value: 1 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 2.6e6 });
    const fade = gpu.shade(fadeFragment);
    const silk = gpu.shapes(silkVertex, silkFragment);
    const knots = [[1, 2, 3], [2, 1, 3], [2, 3, 1], [3, 2, 1], [1, 3, 2], [3, 1, 2], [2, 1, 1]] as const;
    const steps = 260;
    // Six ribbons at most, twice over on a drop: how far along, which edge and which ribbon each corner is.
    const spot = gpu.numbers(
      new Float32Array(
        Array.from({ length: 12 * steps }, (_, i) => {
          const [s, r] = [i % steps, Math.floor(i / steps)];
          return [[s, -1], [s, 1], [s + 1, -1], [s, 1], [s + 1, 1], [s + 1, -1]].flatMap(([step, side]) => [step! / steps, side!, r]);
        }).flat(),
      ),
      3,
    );
    let [spin, lastBar, t] = [0, -1, 0];
    const barTurn = (bar: number, rise: number) => (bar % 2 ? 0.4 : -0.4) * (1 + rise * 2);
    return {
      resize: gpu.resize,
      draw(f, v) {
        gpu.listen(f);
        // Each bar's turn swings in over the last beat of the bar before, so it lands on the downbeat.
        if (f.bar !== lastBar) {
          if (lastBar >= 0) spin += barTurn(f.bar, f.rise);
          lastBar = f.bar;
        }
        const turn = spin + barTurn(f.bar + 1, f.rise) * landing(f.barPhase, 0.25);
        t += f.dt * v.flow * (0.16 + f.energy * 0.3 + f.rise * 0.7 + f.loudness * 0.12 + f.kick * 0.5) * (f.stop ? 0.1 : 1);
        const unit = Math.min(...gpu.size);
        const knot = pick(f, knots.length, 1);
        const count = Math.max(1, (v.count + f.energy) * (1 + f.impact * 0.5));
        const size = (0.72 + f.energy * 0.22 + f.impact * 0.12 + (f.pulse * 0.02 + f.kick * 0.08) * v.swell) * (1 - f.rise * 0.35);
        const tip = 0.5 * Math.sin(t * 0.6);
        const keep = v.trail ** Math.min(3, f.dt * 60);
        fade({ keep: f.dt ? keep : 0 });
        const shared = {
          knotA: knots[knot.from]!, knotB: knots[knot.to]!, tied: knot.p, t, count, size, swell: v.swell, width: v.width,
          turned: [Math.cos(turn), Math.sin(turn), Math.cos(tip), Math.sin(tip)],
          amount: (1 - v.trail * 0.8) * (0.75 + f.loudness * 0.4 + f.kick * 0.5 * v.swell + f.impact * 0.8),
          scale: unit / 1000,
        };
        blend(f, 4, 2, (symmetry, weight) => {
          const copies = symmetry === 2 ? 4 : symmetry === 1 ? 2 : 1;
          // Four ways at once is plenty of silk: fewer ribbons in it.
          const strung = Math.min(12, Math.ceil(copies === 4 ? Math.max(2, count / 2) : count), Math.ceil(count));
          for (let copy = 0; copy < copies; copy++) {
            const crossed = copies === 4 && copy > 1 ? 1 : 0;
            silk({ spot }, strung * steps * 6, { ...shared, laid: [copy % 2 ? -1 : 1, crossed, copies === 4 ? 0.8 : 1], weight: (weight * (symmetry === 3 ? -1 : 1)) / Math.max(1, copies * 0.6) });
          }
        });
        gpu.finish({ glow: 0.55 + f.kick * 0.25, vignette: 0.3, fringe: f.impact * 0.01 });
      },
      dispose: gpu.dispose,
    };
  },
});

const fadeFragment = `
uniform float keep;
void main() {
  vec2 uv = gl_FragCoord.xy / res;
  vec3 was = last((uv - 0.5) * (0.994 - impact * 0.02) + 0.5) * keep;
  float r = length((uv - 0.5) * vec2(res.x / res.y, 1.0));
  gl_FragColor = vec4(max(was - 0.0004, vec3(0.0)) + c * 0.012 * exp(-r * 2.2) * (1.0 - keep), 1.0);
}`;

// A place on a ribbon: its knot, the silk's width across it, then the turn and tip of the whole.
const silkVertex = `
attribute vec3 spot;
uniform vec3 knotA, knotB, laid; uniform vec4 turned; uniform float tied, t, count, size, swell, width, weight;
vec3 edge(float side) {
  float round1 = spot.x * 2.0 * PI, off = spot.z / ceil(count) * 2.0 * PI;
  vec3 lag = t * vec3(1.0, 1.3, 0.8) + off * vec3(1.0, 0.5, 0.75);
  vec3 q = mix(sin(knotA * round1 + lag), sin(knotB * round1 + lag), tied) * size;
  // The spectrum runs along the ribbon and back, so that its ends meet.
  float band = heard(1.0 - abs(1.0 - spot.x * 2.0));
  float wide = 0.02 + (0.03 + band * 0.11 + kick * 0.03 * swell) * width * (1.0 - rise * 0.4) + snare * 0.02 * sin(spot.x * 234.0 + t * 40.0);
  float twist = round1 * 2.0 + t * 1.4 + spot.z;
  q = q * vec3(1.0, 1.0, 0.7) + vec3(cos(twist), sin(twist) * 0.8, sin(twist + 1.2) * 0.7) * wide * side;
  q.xy = vec2(q.x * turned.x - q.y * turned.y, q.x * turned.y + q.y * turned.x);
  q.yz = vec2(q.y * turned.z - q.z * turned.w, q.y * turned.w + q.z * turned.z);
  float near = 2.6 / (2.6 + q.z);
  return vec3(q.xy * vec2(0.62, 0.5) * near * min(res.x, res.y), near);
}
void main() {
  vec3 q = edge(spot.y), other = edge(-spot.y);
  vec2 p = q.xy * vec2(laid.x, 1.0) * laid.z;
  if (laid.y > 0.5) p = vec2(-p.y, p.x);
  gl_Position = vec4(p * 2.0 / res, 0.0, 1.0);
  at = spot.xy;
  float third = mod(spot.z, 3.0);
  vec3 hue = third < 0.5 ? a : third < 1.5 ? b : c * 2.4;
  ink = vec4(hue * min(1.0, count - spot.z) * weight * q.z * q.z, length(q.xy - other.xy) / 2.0);
}`;

// Threads across the silk; where it turns edge on they close up and the same light falls in less room.
const silkFragment = `
uniform float amount, scale;
void main() {
  bool beads = ink.r < 0.0 || ink.g < 0.0 || ink.b < 0.0;
  float gauge = ink.a * 2.0 / 14.0;
  float threads = pow(0.5 + 0.5 * cos(at.y * 14.0 * PI), 5.0) * 2.6;
  float weave = mix(0.75, threads, smoothstep(1.2 * scale, 3.5 * scale, gauge));
  float hem = exp(-(1.0 - abs(at.y)) * ink.a / (1.6 * scale));
  float tight = min(6.0, 24.0 * scale / max(ink.a, 2.5 * scale));
  float shine = 0.55 + 0.9 * pow(0.5 + 0.5 * sin(at.x * PI * 6.0 + clock * 0.9), 3.0);
  if (beads) weave = pow(0.5 + 0.5 * cos(at.x * PI * 520.0), 3.0) * threads * 2.2;
  float glint = step(0.965, hash(vec2(floor(at.x * 420.0), floor((at.y + 1.0) * 11.0)) + floor(clock * 12.0))) * hat * 9.0;
  vec3 col = abs(ink.rgb) * ((weave * (0.35 + shine * 0.65) + glint * threads) * tight * 0.4 + hem * 0.9);
  gl_FragColor = vec4(col * amount, 1.0);
}`;

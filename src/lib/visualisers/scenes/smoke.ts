import { defineVisualiser, mix, pick, vary } from "../engine";
import { fluid } from "../fluid";
import { deepOf, studio } from "../studio";

/**
 * White smoke in a dark hall, lit from two sides by coloured lamps: Ink's
 * fluid with the heat left in it, so it climbs, rolls over itself and thins.
 * Each fold shades the ones behind it. Kicks send up a puff, snares push it
 * across, and the lamps burn with the bass and the treble. Each section sends
 * it up another way (one column, a row of them, or in from both sides), a
 * build packs the hall with it, and a drop blows it clear.
 */
export const smoke = defineVisualiser({
  id: "smoke",
  name: "Smoke",
  about: "White smoke in a dark hall, a real fluid lit from both sides by the section's colours. Kicks send up puffs and light the lamps, snares push it across; builds pack the hall, drops blow it clear.",
  dials: {
    flow: { label: "Flow", min: 0.2, max: 3, step: 0.05, value: 1 },
    curl: { label: "Curl", min: 0, max: 14, step: 0.5, value: 7 },
    pour: { label: "Pour", min: 0.2, max: 3, step: 0.05, value: 1 },
    lamps: { label: "Lamps", min: 0.2, max: 3, step: 0.05, value: 1 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 1.6e6 });
    const air = fluid(gpu, { finer: 4, open: true });
    const hall = gpu.shade(hallFragment);
    let [lastSnare, struck, clear, slim, room] = [0, 0, 0, 1, 1];
    return {
      resize(width, height) {
        // A phone held upright has half the room to fill: it gets fewer, thinner jets, and the smoke clears sooner.
        slim = Math.min(1, width / height);
        room = (1 + slim) / 2;
        gpu.resize(width, height);
        air.resize(width, height);
      },
      draw(f, v) {
        gpu.listen(f);
        const dt = Math.min(0.033, f.dt) * v.flow;
        if (dt > 0) {
          clear += ((f.impact > 0.55 ? 1 : 0) - clear) * Math.min(1, f.dt * 14);
          air.carry(dt, { curl: v.curl * (0.7 + f.energy * 0.6), drag: 0.7, keep: Math.exp((-dt * (0.5 - f.rise * 0.3)) / room) * (1 - clear * 0.2), thin: (dt * (0.05 - f.rise * 0.03)) / room });
          air.lift(dt, [1.5 + f.energy * 0.6, 0, 0]);
          const way = pick(f, 3, 131);
          const kind = f.change.p > 0.5 ? way.to : way.from;
          const jets = (slim < 0.7 ? [0, 3] : [0, 1, 2, 3, 4]).map((i): [number, number, number, number, number] => {
            const sway = Math.sin(f.clock * 0.7 + i * 1.9);
            const band = f.bands[3 + i * 8]!;
            if (kind === 0) return [0.5 + sway * 0.05 + (i - 2) * 0.02, 0.05, sway * 0.5, 1, band * 0.5];
            if (kind === 1) return [0.14 + i * 0.18 + sway * 0.02, 0.05, sway * 0.3, 0.8, band];
            return [i % 2 ? 0.04 : 0.96, 0.16 + (i >> 1) * 0.16, i % 2 ? 1 : -1, 0.35 + sway * 0.3, band * 0.8];
          });
          const pour = v.pour * (0.7 + f.energy * 0.5 + f.rise * 1.6);
          if (!f.stop)
            for (const [x, y, dx, dy, band] of jets) {
              const force = (0.2 + band * 0.5 + f.kick * 3.4) * dt * 9;
              air.push(x, y, dx * force, dy * force, (0.0014 + f.kick * 0.002) * room);
              air.pour(x, y, [(0.35 + band * 1.1 + f.kick * 4) * pour * room * dt * 2.1, 0, 0], (0.0007 + f.kick * 0.0016) * room);
            }
          if (f.snare > lastSnare + 0.3) {
            const [side, y] = [vary(struck, 2, 132) ? 1 : -1, 0.3 + vary(struck, 5, 133) * 0.1];
            air.push(0.5 - side * 0.3, y, side * f.snare * 1.6, 0.1, 0.006);
            struck++;
          }
          lastSnare = f.snare;
          if (f.impact > 0.9) air.burst(0.5, 0.35, 3 * dt * 60, 0.06);
          air.settle();
        }
        // The lamps: low and to either side, the bass's and the treble's.
        const swing = Math.sin(f.clock * 0.23) * 0.25;
        hall({ dye: air.dye.read, deep: deepOf(f.palette), left: [-0.62, 0.35 + swing], right: [0.62, 0.35 - swing], lamps: [v.lamps * (0.55 + f.bass * 0.6 + f.kick * 1.1 + f.impact), v.lamps * (0.45 + f.treble * 0.7 + f.snare * 0.9 + f.impact)], wide: air.wide, haze: mix(0.012, 0.07, f.rise) });
        gpu.finish({ glow: 0.35 + f.kick * 0.15, vignette: 0.45 });
      },
      dispose: gpu.dispose,
    };
  },
});

const hallFragment = `
uniform sampler2D dye; uniform vec3 deep; uniform vec2 left, right, lamps; uniform float wide, haze;
float thick(vec2 uv) { return max(texture2D(dye, uv).r, 0.0); }
// How much of a lamp's light gets to here through the smoke on the way, each step longer than the last.
float reaches(vec2 uv, vec2 way, float grain) {
  float sum = 0.0, go = 0.006, at = go * grain;
  for (int i = 0; i < 9; i++) { sum += thick(uv + way * at * vec2(1.0 / wide, 1.0)) * go; at += go; go *= 1.42; }
  return 0.05 + 0.95 * exp(-sum * 15.0);
}
void main() {
  vec2 uv = 0.5 + (gl_FragCoord.xy / res - 0.5) * 0.965;
  vec2 p = (uv - 0.5) * vec2(wide, 1.0);
  float d = thick(uv);
  float body = 1.0 - exp(-d * (0.7 + d * 0.9));
  float grain = 0.4 + hash(gl_FragCoord.xy);
  // Each lamp stands past its side of the picture.
  vec2 toLeft = left * vec2(wide * 0.9, 1.0) - p, toRight = right * vec2(wide * 0.9, 1.0) - p;
  float l = lamps.x * reaches(uv, normalize(toLeft), grain) / (0.5 + dot(toLeft, toLeft) * 1.6);
  float r = lamps.y * reaches(uv, normalize(toRight), grain) / (0.5 + dot(toRight, toRight) * 1.6);
  // Its own slope, so that a fold has a lit side.
  vec2 e = vec2(0.0035 / wide, 0.0035);
  vec2 slope = vec2(thick(uv - vec2(e.x, 0.0)) - thick(uv + vec2(e.x, 0.0)), thick(uv - vec2(0.0, e.y)) - thick(uv + vec2(0.0, e.y)));
  float fold = length(slope);
  l *= 1.0 + 0.8 * dot(slope, -normalize(toLeft)) / (0.35 + fold);
  r *= 1.0 + 0.8 * dot(slope, -normalize(toRight)) / (0.35 + fold);
  vec3 warm = mix(a, vec3(dot(a, vec3(0.4))), 0.22) * 4.6, cool = mix(b, vec3(dot(b, vec3(0.4))), 0.22) * 4.6;
  vec3 col = (warm * max(l, 0.0) + cool * max(r, 0.0)) * body;
  // The light in the empty air, and the dark at the back.
  col += (warm * lamps.x / (0.6 + dot(toLeft, toLeft) * 5.0) + cool * lamps.y / (0.6 + dot(toRight, toRight) * 5.0)) * haze * (1.0 - body * 0.7);
  col += deep * 0.05 * (1.0 - body);
  gl_FragColor = vec4(col, 1.0);
}`;

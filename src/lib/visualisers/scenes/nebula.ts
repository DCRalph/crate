import { defineVisualiser, pick, vary } from "../engine";
import { studio, type Numbers } from "../studio";

/**
 * A cloud of stars seen through a lens: thousands of motes in space, sharp
 * where the eye is and soft discs of light nearer and farther. They gather
 * into a new body each section (a galaxy, a ringed world, spiral arms, a
 * globe or a double helix) and are on their way there before it starts. A
 * kick is a wave out from the middle, a build draws the cloud in until it
 * burns, and a drop flings it past the eye.
 */
export const nebula = defineVisualiser({
  id: "nebula",
  name: "Nebula",
  about: "Thousands of stars through a real lens, sharp in the middle distance and soft either side. Each section gathers them into a galaxy, a ringed world, spiral arms, a globe or a helix.",
  dials: {
    motes: { label: "Motes", min: 2000, max: 40000, step: 1000, value: 18000 },
    breath: { label: "Kick wave", min: 0, max: 3, step: 0.05, value: 1 },
    spin: { label: "Spin", min: 0.1, max: 3, step: 0.05, value: 1 },
    lens: { label: "Lens blur", min: 0, max: 2, step: 0.05, value: 0.8 },
    gas: { label: "Gas", min: 0, max: 2, step: 0.05, value: 1 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 2.2e6 });
    const gas = gpu.shade(gasFragment);
    const motes = gpu.shapes(moteVertex, moteFragment, "points");
    /** Every mote's place in each of the five bodies, and its own brightness and colour. */
    let bodies: Numbers[] = [];
    let own: Numbers | null = null;
    let held = 0;
    let [turn, t] = [0, 0];
    const kicks = new Float32Array(48);
    let written = 0;
    const seed = (count: number) => {
      held = count;
      const places = Array.from({ length: 5 }, () => new Float32Array(count * 3));
      const lights = new Float32Array(count * 2);
      const soft = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
      for (let i = 0; i < count; i++) {
        const [u, w] = [Math.random(), Math.random()];
        const a = w * Math.PI * 2;
        const put = (body: number, x: number, y: number, z: number) => places[body]!.set([x, y, z], i * 3);
        // A galaxy: a thin disc with a bright bulge.
        const r = i % 5 === 0 ? Math.abs(soft()) * 0.22 : 0.08 + Math.sqrt(u) * 0.95;
        put(0, Math.cos(a) * r, Math.sin(a) * r, soft() * (0.05 + 0.16 * Math.exp(-r * 6)));
        // A ringed world: a small globe, and rings with gaps in them.
        if (i % 4 === 0) {
          const y = u * 2 - 1;
          const s = Math.sqrt(1 - y * y) * 0.34;
          put(1, Math.cos(a) * s, Math.sin(a) * s, y * 0.34);
        } else {
          const band = [0.52, 0.64, 0.7, 0.86, 1.02][vary(i, 5, 31)]!;
          put(1, Math.cos(a) * (band + soft() * 0.035), Math.sin(a) * (band + soft() * 0.035), soft() * 0.008);
        }
        // Two spiral arms, ragged at their edges.
        const far = 0.06 + u ** 0.7;
        const arm = (i % 2) * Math.PI + Math.log(far + 0.12) * 2.6 + soft() * (0.35 + 0.3 * (1 - far));
        put(2, Math.cos(arm) * far, Math.sin(arm) * far, soft() * 0.06);
        // A globe, its motes on lines of latitude.
        const level = Math.round((u * 2 - 1) * 14) / 14;
        const lat = Math.asin(Math.max(-1, Math.min(1, i % 3 ? level : u * 2 - 1)));
        put(3, Math.cos(lat) * Math.cos(a) * 0.72, Math.sin(lat) * 0.72, Math.cos(lat) * Math.sin(a) * 0.72);
        // A double helix with rungs.
        const along = u * 2 - 1;
        const phase = along * 8 + (i % 2) * Math.PI;
        const rung = i % 6 === 0 ? w * 2 - 1 : 1;
        const at = i % 6 === 0 ? Math.round(along * 22) / 22 : along;
        const turned = i % 6 === 0 ? at * 8 : phase;
        put(4, at * 1.35, Math.sin(turned) * 0.36 * rung + soft() * 0.03, Math.cos(turned) * 0.36 * rung + soft() * 0.03);
        lights.set([0.3 + Math.random() ** 11 * 6, Math.random()], i * 2);
      }
      bodies = places.map((each) => gpu.numbers(each, 3));
      own = gpu.numbers(lights, 2);
    };
    /** How each body turns and leans, as the three rows of a matrix. */
    const stance = (body: number) => {
      const spin = turn * [0.5, 0.35, 0.55, 0.6, 1.3][body]!;
      const lean = [1.12, 1.3, 0.95, 0.35, 0][body]! + Math.sin(t * 0.23) * 0.1;
      const [cs, ss, cl, sl] = [Math.cos(spin), Math.sin(spin), Math.cos(lean), Math.sin(lean)];
      // The globe turns about its upright, the helix along its length, the rest flat in their plane; then all lean back.
      const m = body === 3 ? [cs, 0, ss, 0, 1, 0, -ss, 0, cs] : body === 4 ? [1, 0, 0, 0, cs, -ss, 0, ss, cs] : [cs, -ss, 0, ss, cs, 0, 0, 0, 1];
      const roll = [0.35, 0.3, -0.25, 0.3, 0.35][body]!;
      const [cr, sr] = [Math.cos(roll), Math.sin(roll)];
      const row = (y: number, z: number, k: number) => m[k]! * 0 + m[3 + k]! * y + m[6 + k]! * z;
      const [x, y, z] = [[m[0]!, m[1]!, m[2]!], [0, 1, 2].map((k) => row(cl, -sl, k)), [0, 1, 2].map((k) => row(sl, cl, k))] as const;
      return [x.map((value, k) => value * cr - y[k]! * sr), x.map((value, k) => value * sr + y[k]! * cr), z] as const;
    };
    return {
      resize: gpu.resize,
      draw(f, v) {
        gpu.listen(f);
        if (held !== v.motes) seed(v.motes);
        turn += f.dt * v.spin * (0.12 + f.energy * 0.5 + f.loudness * 0.12 + f.kick * 0.35 + f.rise * 1.2) * (f.stop ? 0.2 : 1);
        t += f.dt * (0.2 + f.energy * 0.5);
        // The kick as it was over the last half second, for its wave to run out along.
        written += f.dt * 80;
        while (written >= 1) {
          kicks.copyWithin(1, 0);
          kicks[0] = f.stop ? 0 : f.kick * 0.85 + f.pulse * 0.15;
          written--;
        }
        const { from, to, p } = pick(f, 5, 4);
        const [here, there] = [stance(from), stance(to)];
        gas({ spun: turn * 0.2, gas: v.gas });
        motes({ here: bodies[from]!, there: bodies[to]!, own: own! }, v.motes, {
          hereX: here[0], hereY: here[1], hereZ: here[2], thereX: there[0], thereY: there[1], thereZ: there[2],
          kicks, p, t, breath: v.breath, lens: v.lens,
          swell: 1 - f.rise * 0.42 + f.impact * 0.9,
          stir: 0.012 + f.snare * 0.02 + f.rise * 0.02,
          bright: (0.2 + f.loudness * 0.22 + f.rise * 0.45 + f.impact * 0.3) * (18000 / v.motes) ** 0.5,
        });
        gpu.finish({ glow: 0.9 + f.kick * 0.3 + f.rise * 0.4, exposure: 1.15, vignette: 0.3, fringe: 0.002 + f.impact * 0.012 });
      },
      dispose: gpu.dispose,
    };
  },
});

const moteVertex = `
attribute vec3 here, there; attribute vec2 own;
uniform vec3 hereX, hereY, hereZ, thereX, thereY, thereZ;
uniform float kicks[48], p, t, breath, lens, swell, stir, bright;
const float focus = 2.35;
void main() {
  float mag = own.x, tint = own.y;
  vec3 q = vec3(dot(hereX, here), dot(hereY, here), dot(hereZ, here));
  if (p > 0.0) {
    // Each leaves a little after the last, and takes the long way round.
    float gone = sat(p * 1.5 - tint * 0.5);
    vec3 next = vec3(dot(thereX, there), dot(thereY, there), dot(thereZ, there));
    q = mix(q, next, gone) + vec3(-q.y, q.x, 0.0) * sin(gone * PI) * 0.35;
  }
  float r = length(q);
  float wave1 = kicks[int(min(47.0, r * 34.0))] * breath;
  q *= swell * (1.0 + wave1 * 0.075);
  q.x += sin(q.y * 5.0 + t * 2.0 + tint * 6.0) * stir;
  q.y += cos(q.x * 5.0 - t * 1.7 + tint * 6.0) * stir;
  float deep = focus + q.z, unit = min(res.x, res.y);
  if (deep < 0.15) { gl_Position = vec4(9.0, 9.0, 0.0, 1.0); gl_PointSize = 1.0; return; }
  float sharp = unit / 1000.0 * (1.25 + mag * 0.4) * (focus / deep);
  // The lens: a mote off the plane of focus is a disc as wide as it is far off, its light spread over it.
  float blur = abs(q.z + 0.1) * lens * 17.0 * unit / 1000.0 / deep;
  float size = sharp + blur;
  float power = bright * mag * (0.55 + wave1 * 1.6 + (tint > 0.8 ? hat * 1.5 : 0.0)) * sharp * sharp / (size * size);
  float white = min(0.4, mag * 0.025 + exp(-r * 6.0) * 0.3);
  vec3 hue = tint < 0.5 ? a : tint < 0.82 ? b : c * 2.2;
  gl_Position = vec4(q.xy * 3.24 * unit / deep / res, 0.0, 1.0);
  gl_PointSize = max(1.5, size * 2.0);
  at = vec2(blur / size, 0.0);
  ink = vec4(mix(hue, vec3(0.8), white) * power, 1.0);
}`;

const moteFragment = `
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = length(p);
  // A point of light, or a lens's disc of it, a little brighter at its rim.
  float point = exp(-d * d * 4.0);
  float disc = smoothstep(1.0, 0.86, d) * (0.55 + 0.5 * d * d);
  gl_FragColor = vec4(ink.rgb * mix(point * 1.6, disc, smoothstep(0.35, 0.75, at.x)), 1.0);
}`;

const gasFragment = `
uniform float spun, gas;
void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * res) / min(res.x, res.y);
  float r = length(p);
  float s = sin(spun + r * 1.4), k = cos(spun + r * 1.4);
  vec2 q = mat2(k, -s, s, k) * p * 1.7 + 11.0;
  vec2 bend = vec2(fbm(q), fbm(q + 5.3));
  float d = fbm(q * 1.3 + bend * 2.0 + clock * 0.02);
  float lit = pow(smoothstep(0.34, 0.8, d), 2.0) * exp(-r * r * 2.4);
  vec3 col = mix(c * 1.4, mix(a, b, smoothstep(0.4, 0.65, bend.y)), smoothstep(0.35, 0.7, bend.x)) * lit * (0.3 + energy * 0.55 + kick * 0.3 + rise * 0.6);
  col += a * exp(-r * 7.0) * (0.10 + kick * 0.10 + rise * 0.5 + impact);
  gl_FragColor = vec4(col * gas, 1.0);
}`;

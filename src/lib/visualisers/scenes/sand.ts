import { defineVisualiser, vary } from "../engine";
import { studio, type Buffer, type Numbers } from "../studio";

/**
 * Sand on a ringing plate, as Chladni did it with a violin bow: wherever the
 * plate shakes the grains are thrown about, and they come to rest along the
 * lines that stay still. The figure is the sound's: brighter music rings a
 * finer one, it changes every two bars, and kicks throw the sand up off the
 * plate. A build climbs through finer and finer figures, and a stop lets it
 * all come to rest.
 */
export const sand = defineVisualiser({
  id: "sand",
  name: "Sand",
  about: "Grains on a ringing plate, thrown about where it shakes and settling along the lines that stay still. Brighter music rings finer figures, a new one every two bars; kicks throw the sand up.",
  dials: {
    grains: { label: "Grains", min: 4000, max: 60000, step: 2000, value: 30000 },
    shake: { label: "Shake", min: 0.2, max: 3, step: 0.05, value: 1 },
    toss: { label: "Kick toss", min: 0, max: 3, step: 0.05, value: 1 },
    tilt: { label: "Tilt", min: 0, max: 1, step: 0.05, value: 0.6 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 2.4e6 });
    const plate = gpu.shade(plateFragment);
    const shaken = gpu.shade(shakeFragment);
    const sands = gpu.shapes(grainVertex, grainFragment, "points");
    const figures = [[1, 2], [1, 3], [2, 3], [1, 4], [2, 5], [3, 4], [3, 5], [1, 6], [4, 5], [2, 7], [3, 7], [5, 6], [4, 7], [5, 8]] as const;
    // Where each grain is, one to a pixel: across the plate, up off it, and how fast it is rising.
    let grains: Buffer | null = null;
    let cell: Numbers | null = null;
    let held = 0;
    let [n, m, way, sway] = [2, 3, -1, 0];
    let lastKick = 0;
    return {
      resize: gpu.resize,
      draw(f, v) {
        gpu.listen(f);
        const fresh = held !== v.grains;
        if (fresh) {
          held = v.grains;
          const across = Math.ceil(Math.sqrt(held));
          grains?.dispose();
          grains = gpu.buffer(across, across);
          cell = gpu.numbers(new Float32Array(Array.from({ length: held }, (_, i) => [i % across, Math.floor(i / across)]).flat()), 2);
        }
        // Which figure: about as fine as the section is lively, one step or two about that every two bars.
        const reach = Math.min(figures.length - 1, Math.floor(1 + f.energy * 9 + f.rise * 5 + vary(f.bar >> 1, 5, 51)));
        const [a, b] = figures[reach]!;
        // Half the figures are the other way up: crossed through the middle, or ringed round it.
        way += ((vary(f.bar >> 1, 2, 52) ? 1 : -1) - way) * Math.min(1, f.dt * 9);
        // The plate slides from one note to the next.
        const slide = Math.min(1, f.dt * 9);
        n += (a - n) * slide;
        m += (b - m) * slide;
        const [pn, pm] = [n * Math.PI, m * Math.PI];
        const shake = (f.stop ? 0.02 : 0.25 + f.loudness * 0.6 + f.kick * 1.4 + f.impact * 2) * v.shake * 0.06 * Math.sqrt(Math.max(0.0001, f.dt * 60));
        const hit = f.kick > lastKick + 0.25 ? f.kick * v.toss : 0;
        lastKick = f.kick;
        sway += f.dt * (0.05 + f.energy * 0.1);
        const turn = Math.PI / 4 + Math.sin(sway) * 0.5;
        const lean = v.tilt * 1.15;
        const rings = [pn, pm, way];
        const turned = [Math.cos(turn), Math.sin(turn), Math.cos(lean), Math.sin(lean)];
        shaken({ grains: grains!.read, rings, shake, hit, dt: f.dt, seed: Math.random() * 50, fresh: fresh ? 1 : 0 }, grains!);
        plate({ rings, turned });
        sands({ cell: cell! }, held, { grains: grains!.read, across: grains!.width, rings, turned });
        gpu.finish({ glow: 0.45 + f.kick * 0.2, vignette: 0.45, fringe: 0.0015 + f.impact * 0.01 });
      },
      dispose: gpu.dispose,
    };
  },
});

/** The figure the plate rings in, at a place on it from 0 to 1; and a grain's own number, by its pixel. */
const figure = `
uniform vec3 rings;
const float size = 0.94;
float ringing(vec2 p) { return cos(rings.x * p.x) * cos(rings.y * p.y) + rings.z * cos(rings.y * p.x) * cos(rings.x * p.y); }
float ownOf(vec2 cell) { return hash(cell * 0.731 + 3.1); }
`;

// One frame of shaking for every grain. Places are kept from the middle of the plate, where half-floats are finest.
const shakeFragment = `${figure}
uniform sampler2D grains; uniform float shake, hit, dt, seed, fresh;
void main() {
  vec2 cell = floor(gl_FragCoord.xy);
  vec2 chance = hash2(cell * 0.317 + seed);
  if (fresh > 0.5) { gl_FragColor = vec4(chance - 0.5, 0.0, 0.0); return; }
  vec4 grain = texture2D(grains, gl_FragCoord.xy / res);
  vec2 p = grain.xy + 0.5;
  float ring = ringing(p), loud = abs(ring);
  // Thrown further the harder the plate shakes there, and down the slope toward where it is still.
  vec2 slope = -vec2(
    rings.x * sin(rings.x * p.x) * cos(rings.y * p.y) + rings.z * rings.y * sin(rings.y * p.x) * cos(rings.x * p.y),
    rings.y * cos(rings.x * p.x) * sin(rings.y * p.y) + rings.z * rings.x * cos(rings.y * p.x) * sin(rings.x * p.y));
  p += (chance - 0.5) * (loud + 0.085) * shake - slope * ring * shake * 0.3 / (4.0 + length(slope));
  p = 1.0 - abs(1.0 - abs(p));
  float up = grain.z, speed = grain.w;
  if (hit > 0.0) speed += hit * loud * (0.3 + pow(ownOf(cell), 3.0) * 2.2) * 0.9;
  if (up > 0.0 || speed > 0.0) {
    speed -= dt * 5.5;
    up += speed * dt;
    if (up <= 0.0) { up = 0.0; speed = 0.0; }
  }
  gl_FragColor = vec4(p - 0.5, up, speed);
}`;

const grainVertex = `${figure}
attribute vec2 cell;
uniform sampler2D grains; uniform float across; uniform vec4 turned;
void main() {
  vec4 grain = texture2D(grains, (cell + 0.5) / across);
  float own = ownOf(cell), up = grain.z, unit = min(res.x, res.y);
  vec2 p = grain.xy * size;
  vec2 q = vec2(p.x * turned.x - p.y * turned.y, p.x * turned.y + p.y * turned.x);
  float deep = 2.2 + q.y * turned.w - up * turned.z;
  gl_Position = vec4(vec2(q.x, q.y * turned.z + up * turned.w + 0.03) * 4.1 * unit / deep / res, 0.0, 1.0);
  gl_PointSize = unit / 1000.0 * 1.9 * (0.7 + own * 0.9) * (2.2 / deep) * 1.25;
  float lit = (0.22 + own * 0.5) * (0.55 + loudness * 0.35) * (1.0 + up * 7.0);
  float tint = min(1.0, 0.35 + up * 5.0 + abs(ringing(grain.xy + 0.5)) * 0.5);
  at = vec2(0.0);
  ink = vec4(mix(vec3(1.0, 0.93, 0.8), (own > 0.7 ? b : a) * 1.3 + 0.12, tint) * lit, 1.0);
}`;

const grainFragment = `
void main() { vec2 p = gl_PointCoord * 2.0 - 1.0; float d = dot(p, p); gl_FragColor = vec4(ink.rgb * smoothstep(1.0, 0.35, d) * (0.75 + 0.35 * (p.x * -0.5 - p.y * 0.6)), 1.0); }`;

// The plate: black metal, its shaking just seen in the light that slides over it.
const plateFragment = `${figure}
uniform vec4 turned;
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * res) / min(res.x, res.y) / 2.05;
  uv.y -= 0.03 / 2.2;
  // Back from the screen to the place on the plate.
  float cl = turned.z, sl = turned.w;
  float ry = uv.y * 2.2 / (cl - uv.y * sl);
  float deep = 2.2 + ry * sl;
  float rx = uv.x * deep;
  vec2 p = vec2(rx * turned.x + ry * turned.y, -rx * turned.y + ry * turned.x) / size + 0.5;
  vec2 d = abs(p - 0.5);
  float px = deep / (min(res.x, res.y) * 2.05) / size;
  float on = smoothstep(px, -px, max(d.x, d.y) - 0.512);
  float ring = ringing(p);
  float shaking = ring * ring;
  float brushed = noise(vec2(p.x * 3.0, p.y * 420.0)) * 0.5 + noise(vec2(p.x * 9.0, p.y * 900.0)) * 0.5;
  float shine = exp(-pow((rx * 0.8 + ry * 0.4 - 0.25 + ring * 0.05 * (0.4 + kick)) * 2.4, 2.0));
  vec3 col = c * 0.020 + vec3(0.010) + (vec3(0.030, 0.034, 0.036) + a * 0.05) * shine * (0.6 + brushed * 0.8);
  col += mix(c, a, 0.55) * shaking * (0.014 + kick * 0.10 + loudness * 0.02 + impact * 0.25);
  float edge = smoothstep(0.500 - px, 0.500 + px, max(d.x, d.y));
  col = mix(col, a * 0.35 * (0.4 + kick) + 0.08, edge);
  vec3 dark = c * 0.03 * exp(-dot(uv, uv) * 8.0) + a * 0.012 * exp(-max(0.0, max(d.x, d.y) - 0.51) * 9.0) * (1.0 + kick * 3.0);
  gl_FragColor = vec4(mix(dark, col, on), 1.0);
}`;

import { defineVisualiser, mix, pick, type Frame } from "../engine";
import { deepOf, studio, type Buffer } from "../studio";

const count = 9;
/** One piece of glass: where its middle is, half its width and height, and how round its corners are. The screen is 1 high, with 0 in the middle. */
type Piece = [x: number, y: number, wide: number, high: number, round: number];

/**
 * Pieces of clear, liquid glass over a bright wallpaper. Each bends what is
 * behind it as real glass does, more toward its edge and red less than blue,
 * and catches a light on its rim; near each other they run together. They
 * move on springs, so a kick leaves them wobbling. Each section lays them out
 * another way (a lens with drops round it, bars that stand as high as their
 * bands, tiles, or a long island that drops leave), a build draws them into
 * one shivering lens and a drop bursts it. The sheets of the wallpaper ride
 * the sound itself.
 */
export const glass = defineVisualiser({
  id: "glass",
  name: "Glass",
  about: "Clear liquid glass over a bright wallpaper, bending what is behind it and running together where it meets. Kicks leave it wobbling; builds draw it into one lens, drops burst it.",
  dials: {
    bend: { label: "Bend", min: 0, max: 2.5, step: 0.05, value: 1 },
    frost: { label: "Frost", min: 0, max: 1, step: 0.05, value: 0.12 },
    stick: { label: "Stickiness", min: 0.01, max: 0.3, step: 0.01, value: 0.1 },
    wobble: { label: "Wobble", min: 0, max: 2, step: 0.05, value: 1 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 2.4e6 });
    const paper = gpu.shade(paperFragment);
    const blur = gpu.shade(blurFragment);
    const pane = gpu.shade(glassFragment);
    let behind: { sharp: Buffer; soft: Buffer; softer: Buffer } | null = null;
    // Each number of each piece on a spring of its own: where it is and how fast it is going.
    const at = new Float32Array(count * 5);
    const speed = new Float32Array(count * 5);
    const [boxes, corners, glow] = [new Float32Array(count * 4), new Float32Array(count), new Float32Array(count)];
    let isPlaced = false;
    let [lastKick, lastSnare, turn] = [0, 0, 0];

    /** Where a piece belongs in one of the four layouts. `w` and `h` are how far the screen goes from its middle, `unit` its shorter side. */
    const place = (layout: number, i: number, f: Frame, w: number, h: number, unit: number): Piece => {
      const band = f.bands[Math.floor(((i + 0.4) / count) * 38)]!;
      const isTall = h > w;
      const k = (i - (count - 1) / 2) / count;
      if (layout === 1) {
        const [across, along] = [isTall ? h : w, isTall ? w : h];
        const half = (across * 1.2) / count / 2;
        const long = along * (0.1 + band * band * 0.9) + half;
        return isTall ? [0, k * across * 1.8, long, half, half] : [k * across * 1.8, 0, half, long, half];
      }
      if (layout === 2) {
        const half = unit * (0.105 + band * 0.045);
        const [column, line] = [(i % 3) - 1, Math.floor(i / 3) - 1];
        // Afloat, each on its own time.
        const [dx, dy] = [Math.sin(f.clock * 0.9 + i * 1.7) * unit * 0.016, Math.cos(f.clock * 0.8 + i * 2.3) * unit * 0.016];
        return [column * Math.min(w * 0.62, unit * 0.42) + dx, line * Math.min(h * 0.62, unit * 0.42) + dy, half, half, half * 0.52];
      }
      if (layout === 3) {
        if (i === 0) return [0, 0, Math.min(w * 0.7, unit * 0.62) * (1 + f.loudness * 0.12), unit * 0.105, unit * 0.105];
        const a = f.clock * 0.55 + (i / (count - 1)) * Math.PI * 2;
        const size = unit * (0.04 + band * 0.05);
        return [Math.cos(a) * Math.min(w * 0.74, unit * 0.68), Math.sin(a) * unit * 0.27 * (1 + f.kick * 0.25), size, size, size];
      }
      if (i === 0) return [0, 0, unit * (0.215 + f.loudness * 0.025), unit * (0.215 + f.loudness * 0.025), unit * 0.24];
      const a = f.clock * (i % 2 ? 0.42 : 0.3) + i * 2.4;
      const far = unit * (0.33 + 0.09 * Math.sin(f.clock * 0.5 + i * 1.9));
      const size = unit * (0.045 + (i % 3) * 0.018 + band * 0.045);
      return [Math.cos(a) * Math.min(far * 1.35, w * 0.86), Math.sin(a) * far, size, size, size];
    };

    const move = (f: Frame, wobble: number) => {
      const [width, height] = gpu.size;
      const [w, h] = [width / height / 2, 0.5];
      const unit = Math.min(w, h) * 2;
      const { from, to, p } = pick(f, 4, 125);
      const dt = Math.min(0.033, f.dt);
      const [isKick, isSnare] = [f.kick > lastKick + 0.3, f.snare > lastSnare + 0.3];
      [lastKick, lastSnare] = [f.kick, f.snare];
      if (isSnare) turn += 0.5;
      const together = f.rise * f.rise;
      for (let i = 0; i < count; i++) {
        const [here, there] = [place(from, i, f, w, h, unit), place(to, i, f, w, h, unit)];
        const goal = here.map((value, n) => mix(value, there[n]!, p));
        // A build: all of it into one lens, which can't keep still.
        const a = (i / count) * Math.PI * 2 + f.clock * 2;
        const lens = [Math.cos(a) * unit * 0.07, Math.sin(a * 1.3) * unit * 0.07, unit * 0.2, unit * 0.2, unit * 0.2];
        for (let n = 0; n < 5; n++) {
          const j = i * 5 + n;
          const target = mix(goal[n]!, lens[n]!, together);
          if (!isPlaced) at[j] = target;
          // A soft spring lets it swing past and come back. The corners follow without.
          const [pull, drag] = n === 4 ? [160, 25] : [110 + i * 9, mix(20, 7, Math.min(1, wobble * 0.7))];
          speed[j]! += ((target - at[j]!) * pull - speed[j]! * drag) * dt;
          at[j]! += speed[j]! * dt;
        }
        const j = i * 5;
        if (isKick) {
          // Pressed flat, and a little outward.
          speed[j + 2]! += at[j + 2]! * 3.4 * f.kick * wobble;
          speed[j + 3]! -= at[j + 3]! * 2.6 * f.kick * wobble;
          speed[j]! += at[j]! * 1.1 * f.kick * wobble;
          speed[j + 1]! += at[j + 1]! * 1.1 * f.kick * wobble;
        }
        if (f.impact > 0.92) {
          const out = i * 2.399;
          speed[j]! += Math.cos(out) * w * 70 * dt;
          speed[j + 1]! += Math.sin(out) * h * 70 * dt;
        }
        // What moves fast is drawn out along the way it goes.
        const [vx, vy] = [Math.min(0.35, Math.abs(speed[j]!) * 0.16), Math.min(0.35, Math.abs(speed[j + 1]!) * 0.16)];
        const [wide, high] = [Math.max(0.004, at[j + 2]! * (1 + vx - vy * 0.6)), Math.max(0.004, at[j + 3]! * (1 + vy - vx * 0.6))];
        boxes.set([at[j]!, at[j + 1]!, wide, high], i * 4);
        corners[i] = Math.min(at[j + 4]!, wide, high);
        glow[i] = f.bands[Math.floor(((i + 0.4) / count) * 38)]!;
      }
      isPlaced = true;
    };

    return {
      resize(width, height) {
        gpu.resize(width, height);
        isPlaced = false;
        speed.fill(0);
      },
      draw(f, v) {
        gpu.listen(f);
        const [w, h] = gpu.size;
        if (behind?.sharp.width !== w || behind.sharp.height !== h) {
          if (behind) for (const each of Object.values(behind)) each.dispose();
          behind = { sharp: gpu.buffer(w, h), soft: gpu.buffer(w >> 2, h >> 2), softer: gpu.buffer(w >> 4, h >> 4) };
        }
        move(f, v.wobble);
        const { from, to, p } = pick(f, 3, 122);
        // Bars are kept apart, so that each stands as high as its own band.
        const layout = pick(f, 4, 125);
        const apart = mix(layout.from === 1 ? 1 : 0, layout.to === 1 ? 1 : 0, layout.p);
        paper({ way: [from, to, p], deep: deepOf(f.palette) }, behind.sharp);
        blur({ from: behind.sharp.read, step1: [1.6 / w, 1.6 / h] }, behind.soft);
        blur({ from: behind.soft.read, step1: [6 / w, 6 / h] }, behind.softer);
        const lamp = 2.2 + f.clock * 0.13 + turn;
        pane({ sharp: behind.sharp.read, soft: behind.soft.read, softer: behind.softer.read, boxes, corners, glow, bend: v.bend * (1 + f.rise * 0.7 + f.kick * 0.15), frost: v.frost, stick: v.stick * (1 + f.rise) * mix(1, 0.45, apart), lamp: [Math.cos(lamp), Math.sin(lamp)] });
        gpu.finish({ glow: 0.22 + f.kick * 0.08, vignette: 0.22, fringe: f.impact * 0.01 });
      },
      dispose: gpu.dispose,
    };
  },
});

// The wallpaper: sheets of colour laid one over the next, each with a crisp edge that the glass has something to bend.
const paperFragment = `
uniform vec3 way, deep;
// How high the edge of one sheet is at x.
float edge(float x, float i, float kind) {
  float t = clock * (0.10 + i * 0.012);
  float slow = sin(x * (1.5 + i * 0.13) + t * 2.0 + i * 0.9) * 0.13 + sin(x * (3.1 - i * 0.2) - t * 2.7 + i * 2.1) * 0.05;
  if (kind > 1.5) slow = (abs(fract(x * 0.45 + t * 0.35 + i * 0.09) * 2.0 - 1.0) - 0.5) * 0.42;
  else if (kind > 0.5) slow = slow * 0.45 + x * 0.34 * sin(t + i * 0.25);
  float sound = heard(sat(0.02 + i * 0.105 + abs(x) * 0.10));
  return slow * (0.7 + energy * 0.7) + (sound - 0.35) * 0.17 * (0.5 + 0.5 * sin(x * 5.0 + i * 1.7 + t * 5.0));
}
vec3 sheet(float i) {
  float at = i / 8.0;
  vec3 col = at < 0.45 ? mix(deep, a, at / 0.45) : mix(a, b, (at - 0.45) / 0.55);
  // The furthest are deep, the nearest nearly white with light.
  col = mix(col * (0.22 + at * 1.5) * (mod(i, 2.0) < 0.5 ? 0.82 : 1.12), col + 0.55, pow(at, 4.0) * 0.45);
  return col;
}
void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * res) / min(res.x, res.y);
  float tall = max(res.y / res.x, 1.0);
  float lean = 0.32 + 0.1 * sin(clock * 0.05);
  p = turn(lean) * p;
  vec3 col = sheet(0.0) * 0.6;
  float px = 1.4 / min(res.x, res.y);
  for (float i = 0.0; i < 8.0; i += 1.0) {
    float y = mix(edge(p.x, i, way.x), edge(p.x, i, way.y), way.z) + (0.5 - i / 7.0) * 1.05 * mix(1.0, tall, 0.55);
    float under = y - p.y;
    // Its shadow on the sheet behind it, then itself, lit along the edge.
    col *= 1.0 - 0.55 * exp(-max(-under, 0.0) * 16.0) * step(under, 0.0);
    vec3 own = sheet(i + 1.0) * (0.66 + 0.5 * exp(-max(under, 0.0) * 4.0));
    own += sheet(i + 1.0) * exp(-max(under, 0.0) * 90.0) * (0.35 + heard(i / 8.0) * 1.1);
    col = mix(col, own, smoothstep(-px, px, under));
  }
  gl_FragColor = vec4(col * (0.62 + 0.25 * loudness + kick * 0.12), 1.0);
}`;

const blurFragment = `
uniform sampler2D from; uniform vec2 step1;
void main() {
  vec2 uv = gl_FragCoord.xy / res;
  vec3 s = vec3(0.0);
  for (float y = -1.5; y < 2.0; y += 1.0) for (float x = -1.5; x < 2.0; x += 1.0) s += texture2D(from, uv + vec2(x, y) * step1).rgb;
  gl_FragColor = vec4(s / 16.0, 1.0);
}`;

const glassFragment = `
uniform sampler2D sharp, soft, softer; uniform vec4 boxes[${count}]; uniform float corners[${count}], glow[${count}]; uniform float bend, frost, stick; uniform vec2 lamp;
// How far from the edge of the glass, less than 0 inside it. Pieces near each other run together.
float field(vec2 p) {
  float d = 9.0;
  for (int i = 0; i < ${count}; i++) {
    vec2 q = abs(p - boxes[i].xy) - boxes[i].zw + corners[i];
    float own = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - corners[i];
    float h = max(stick - abs(d - own), 0.0) / stick;
    d = min(d, own) - h * h * stick * 0.25;
  }
  return d;
}
vec3 behind(vec2 uv, float cloud) {
  uv = 1.0 - abs(1.0 - abs(uv));
  vec3 col = mix(texture2D(sharp, uv).rgb, texture2D(soft, uv).rgb, sat(cloud * 3.0));
  return mix(col, texture2D(softer, uv).rgb, sat(cloud * 1.6 - 0.5));
}
// The studio the glass is in: a dim room with a long lamp over it and another low behind.
vec3 room(vec3 r) {
  float over = dot(r.xy, lamp);
  return vec3(0.10) + vec3(2.6) * smoothstep(0.55, 0.95, over) + mix(a, b, 0.5) * 1.4 * smoothstep(0.5, 0.95, -over) + 0.25 * sat(r.y);
}
void main() {
  vec2 uv = gl_FragCoord.xy / res;
  float px = 1.0 / res.y;
  vec2 p = (gl_FragCoord.xy - 0.5 * res) * px;
  float d = field(p);
  vec3 col = texture2D(sharp, uv).rgb;
  // Outside: the glass's shadow, away from the lamp, and the light it gathers and throws there.
  float shade = field(p + lamp * 0.022);
  col *= 1.0 - 0.42 * exp(-max(shade, 0.0) * 26.0) * smoothstep(-0.03, 0.0, d);
  col += behind(uv, 0.6) * exp(-pow((shade + 0.004) * 75.0, 2.0)) * 0.55 * step(0.0, d);
  if (d < px * 1.5) {
    vec2 e = vec2(px * 1.5, 0.0);
    vec2 g = vec2(field(p + e.xy) - field(p - e.xy), field(p + e.yx) - field(p - e.yx)) / (2.0 * e.x);
    g /= max(length(g), 0.001);
    float deep = max(-d, 0.0);
    // Flat on top and round at the edge, over a slight dome: a squircle's side.
    const float bevel = 0.062;
    float in1 = 1.0 - sat(deep / bevel);
    float side = in1 * in1 * in1 * pow(max(1.0 - in1 * in1 * in1 * in1, 0.02), -0.75);
    float high = bevel * pow(1.0 - in1 * in1 * in1 * in1, 0.25);
    // Each piece is a slight lens round its own middle, lit from within by its band.
    vec2 lean = vec2(0.0);
    float lit = 0.0, all1 = 0.0;
    for (int i = 0; i < ${count}; i++) {
      vec2 q = (p - boxes[i].xy) / (max(boxes[i].z, boxes[i].w) + 0.02);
      float w = exp(-dot(q, q) * 2.0);
      lean += q * w;
      lit += w * glow[i];
      all1 += w;
    }
    lean /= max(all1, 0.5);
    lit /= max(all1, 0.5);
    vec3 n = normalize(vec3(g * min(side, 5.0) + lean * 0.75, 1.0));
    // The light bends going in, and each colour by its own amount.
    float cloud = frost * (0.35 + 0.65 * (1.0 - in1));
    vec3 seen;
    float way1 = (high * 1.8 + 0.06) * bend;
    vec3 r1 = refract(vec3(0.0, 0.0, -1.0), n, 1.0 / 1.40), g1 = refract(vec3(0.0, 0.0, -1.0), n, 1.0 / 1.46), b1 = refract(vec3(0.0, 0.0, -1.0), n, 1.0 / 1.53);
    vec2 scale = vec2(res.y / res.x, 1.0) * way1;
    seen.r = behind(uv + r1.xy / -r1.z * scale, cloud).r;
    seen.g = behind(uv + g1.xy / -g1.z * scale, cloud).g;
    seen.b = behind(uv + b1.xy / -b1.z * scale, cloud).b;
    // Thick glass takes a little of the light.
    seen *= 0.94 + 0.14 * (1.0 - in1);
    seen += mix(a, b, 0.4) * 0.35 * lit * lit;
    // Its surface: the room, more of it the more it turns away, then the lamp along the rim on two sides.
    float away = pow(1.0 - n.z, 3.0);
    seen = mix(seen, room(reflect(vec3(0.0, 0.0, -1.0), n)), 0.03 + 0.55 * away);
    float facing = dot(g, lamp);
    float rim = smoothstep(px * 4.5, 0.0, abs(deep - px * 2.0));
    seen += vec3(1.0) * rim * (0.10 + 2.3 * pow(sat(facing), 3.0) + 1.1 * pow(sat(-facing), 4.0));
    seen += vec3(1.0) * 0.20 * pow(in1, 5.0) * (0.35 + sat(facing));
    seen *= 1.0 - 0.28 * pow(in1, 2.0) * sat(-facing) * (1.0 - rim);
    col = mix(col, seen, smoothstep(px * 1.0, -px * 1.0, d));
  }
  gl_FragColor = vec4(col, 1.0);
}`;

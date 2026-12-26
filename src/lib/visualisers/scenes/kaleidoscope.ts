import { defineVisualiser, landing, pick } from "../engine";
import { studio } from "../studio";

/**
 * A kaleidoscope with real glass in it: two layers of cut pieces, bevelled
 * and leaded, lit from behind, the front one bending what is seen through it.
 * Each piece holds one band of the spectrum. Each section sets the number of
 * mirrors and what is in the glass (shards, rosettes or beads), every bar
 * turns it a step that lands on the downbeat, kicks send light out from the
 * middle, and a drop doubles the mirrors.
 */
export const kaleidoscope = defineVisualiser({
  id: "kaleidoscope",
  name: "Kaleidoscope",
  about: "Cut, bevelled glass lit from behind, each piece holding a band of the spectrum. Sections change the mirrors and what tumbles in the glass, bars turn it, drops double the mirrors.",
  dials: {
    turn: { label: "Bar turn", min: 0, max: 1, step: 0.05, value: 0.4 },
    tumble: { label: "Tumble", min: 0.1, max: 3, step: 0.05, value: 1 },
    size: { label: "Glass size", min: 0.4, max: 2, step: 0.05, value: 1 },
    bevel: { label: "Bevel", min: 0, max: 2, step: 0.05, value: 1 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 1.5e6, rows: 8 });
    const glass = gpu.shade(fragment);
    let [turned, lastBar, nudge, nudged, t, lastSnare] = [0, -1, 0, 0, 0, 0];
    return {
      resize: gpu.resize,
      draw(f, v) {
        gpu.listen(f);
        const barTurn = (Math.PI / 4) * v.turn;
        if (f.bar !== lastBar) {
          if (lastBar >= 0) turned += barTurn;
          lastBar = f.bar;
        }
        if (f.snare > lastSnare + 0.3) nudge += barTurn * 0.15;
        lastSnare = f.snare;
        nudged += (nudge - nudged) * Math.min(1, f.dt * 8);
        t += f.dt * v.tumble * (0.12 + f.energy * 0.35 + f.loudness * 0.15 + f.kick * 0.5 + f.rise * 0.8) * (f.stop ? 0.1 : 1);
        const doubled = f.impact > 0.1 ? 2 : 1;
        const mirrors = pick(f, 4, 10);
        const motif = pick(f, 3, 11);
        glass({
          spin: turned + barTurn * landing(f.barPhase, 0.25) + nudged,
          tumble: t,
          size: v.size,
          bevel: v.bevel,
          mirrors: [3, 4, 5, 6][mirrors.from]! * doubled,
          mirrorsTo: [3, 4, 5, 6][mirrors.to]! * doubled,
          mirrorsBy: mirrors.p,
          motif: motif.from,
          motifTo: motif.to,
          motifBy: motif.p,
        });
        gpu.finish({ glow: 0.5 + f.kick * 0.2, vignette: 0.45, fringe: 0.003 + f.impact * 0.015 });
      },
      dispose: gpu.dispose,
    };
  },
});

const fragment = `
uniform float spin, tumble, size, bevel, mirrors, mirrorsTo, mirrorsBy, motif, motifTo, motifBy;

// A piece of glass: which way its face leans (xy), how far its edge is (z), and its own number (w).
vec4 shard(vec2 p) {
  vec2 n = floor(p), f = fract(p), near = vec2(0.0), way = vec2(0.0);
  float best = 9.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j));
    vec2 o = 0.5 + 0.42 * sin(tumble * 1.3 + 6.283 * hash2(n + g));
    vec2 r = g + o - f;
    float d = dot(r, r);
    if (d < best) { best = d; way = r; near = g; }
  }
  float edge = 9.0;
  vec2 lean = vec2(0.0);
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    vec2 g = near + vec2(float(i), float(j));
    vec2 o = 0.5 + 0.42 * sin(tumble * 1.3 + 6.283 * hash2(n + g));
    vec2 r = g + o - f;
    if (dot(way - r, way - r) > 0.0001) {
      float d = dot(0.5 * (way + r), normalize(r - way));
      if (d < edge) { edge = d; lean = normalize(r - way); }
    }
  }
  return vec4(lean, edge, hash(n + near));
}
vec4 rosette(vec2 p) {
  vec2 n = floor(p), f = fract(p) - 0.5;
  float own = hash(n + 3.0);
  float an = atan(f.y, f.x) + tumble * (own - 0.5) * 3.0, r = length(f);
  float petals = 5.0 + floor(own * 3.0);
  float wedge = 6.283 / petals;
  float in1 = mod(an, wedge) - wedge * 0.5;
  float leaf = 0.30 + 0.17 * cos(in1 * petals);
  float d = leaf - r;
  if (r < 0.13) return vec4(f / max(r, 0.001), 0.13 - r, fract(own * 7.7));
  if (d > 0.0) return vec4(normalize(vec2(-sin(an), cos(an)) * sign(in1) + f * 2.0), min(d, (wedge * 0.5 - abs(in1)) * r), fract(own + floor(an / wedge) * 0.31));
  return vec4(-f / r, min(-d, 0.5 - max(abs(f.x), abs(f.y))), fract(own * 3.3 + 0.5));
}
vec4 bead(vec2 p) {
  p *= 1.25;
  vec2 s = vec2(1.0, 1.7320508);
  vec2 g1 = mod(p, s) - s * 0.5, g2 = mod(p + s * 0.5, s) - s * 0.5;
  vec2 g = dot(g1, g1) < dot(g2, g2) ? g1 : g2;
  float own = hash(floor((p - g) * 2.0 + 0.5));
  float wide = 0.24 + 0.22 * heard(own * 0.9);
  float r = length(g);
  return r < wide ? vec4(g / wide * 1.4, wide - r, own) : vec4(0.0, 0.0, (r - wide) * 0.5, fract(own * 5.5));
}
vec4 piece(float kind, vec2 p) { return kind < 0.5 ? shard(p) : kind < 1.5 ? rosette(p) : bead(p); }

vec3 stained(float own) { return own < 0.4 ? a : own < 0.72 ? b : own < 0.94 ? c * 2.4 : vec3(0.85); }

vec3 pane(float kind, vec2 p, float r, float px) {
  vec2 q = turn(tumble * 0.22) * p * 3.9 / size + vec2(tumble * 0.4 + 0.37, 0.21);
  vec4 front = piece(kind, q);
  float aa = px * 3.9 / size;
  float slope = smoothstep(0.13, 0.03, front.z) * bevel;
  // The front glass bends what lies behind it, most at its bevels.
  vec2 bent = p + front.xy * (0.012 + 0.04 * slope);
  vec4 rear = piece(kind, turn(-tumble * 0.31 + 0.7) * bent * 2.3 / size + vec2(3.7, tumble * 0.3));
  float lead = smoothstep(0.012, 0.012 + aa * 1.5 + 0.008, front.z);
  float leadRear = smoothstep(0.01, 0.05, rear.z);
  // Light from behind: a lamp in the middle, and each kick running outward from it.
  float lamp = 0.30 + 1.1 * exp(-r * 2.4) + 1.5 * pow(past(0.05, r * 7.0), 4.0) * (1.0 - r * 0.45);
  float litFront = (0.16 + 1.7 * pow(heard(front.w), 2.4)) * (0.7 + 0.6 * smoothstep(0.0, 0.4, front.z));
  float litRear = 0.3 + 1.3 * pow(heard(rear.w), 2.0);
  vec3 through = mix(vec3(0.5), stained(rear.w) * 1.5, 0.85) * litRear * (0.35 + 0.65 * leadRear);
  vec3 col = stained(front.w) * through * litFront * lamp * 3.2;
  // The bevels catch two lamps in front.
  vec2 lampA = vec2(cos(clock * 0.3), sin(clock * 0.3));
  float facet = pow(sat(dot(front.xy, lampA)), 5.0) * slope + 0.5 * pow(sat(dot(front.xy, -lampA.yx)), 7.0) * slope;
  col += (stained(front.w) * 0.5 + 0.5) * facet * (0.3 + hat * 0.8 + energy * 0.3) * lamp * 0.8;
  col += stained(front.w) * smoothstep(0.05, 0.012, front.z) * 0.12 * lamp;
  return col * lead;
}
vec2 fold(vec2 p, float n) {
  float wedge = PI / n;
  float an = atan(p.y, p.x) + spin;
  an = abs(mod(an, 2.0 * wedge) - wedge);
  return length(p) * vec2(cos(an), sin(an));
}
vec3 view(vec2 p, float n) {
  float r = length(p), px = 1.0 / min(res.x, res.y);
  vec2 q = fold(p, n);
  vec3 col = pane(motif, q, r, px);
  if (motifBy > 0.0) col = mix(col, pane(motifTo, q, r, px), motifBy);
  return col;
}
void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * res) / min(res.x, res.y);
  p *= 1.0 - kick * 0.03 + rise * 0.35 - impact * 0.2;
  vec3 col = view(p, mirrors);
  if (mirrorsBy > 0.0) col = mix(col, view(p, mirrorsTo), mirrorsBy);
  col += (a * 0.5 + 0.5) * exp(-dot(p, p) * 160.0) * (kick * 0.6 + rise * 1.5 + impact * 2.0);
  gl_FragColor = vec4(col, 1.0);
}`;

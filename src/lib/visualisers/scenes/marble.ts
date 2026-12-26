import { defineVisualiser, pick, vary, type Hsl } from "../engine";
import { deepOf, light, studio, type Buffer } from "../studio";

/** A drop still spreading: where it fell, how wide it will be, its colour (0 is the bath itself, 1 to 3 the inks), and how much of it is out. */
type Drop = { x: number; y: number; size: number; ink: number; out: number };
const most = 6;
/** How long the widest drops take to spread, and a comb to be drawn through, in seconds. */
const [spread, stroke] = [0.42, 0.55];

/**
 * Paper marbling: inks floated on a bath, which never mix. A drop pushes what
 * is there out of its way, so drops in one place make rings, and combs drawn
 * through it pull those into feathers. Kicks let the drops fall, hats spatter
 * small ones, and snares draw a comb across. Each section lets them fall
 * another way (rings in the middle, stones all over, or in rows), a build
 * combs finer and faster, and a drop floods the bath to start again.
 */
export const marble = defineVisualiser({
  id: "marble",
  name: "Marble",
  about: "Paper marbling: inks floated on a bath that never mix. Kicks let drops fall and spread into rings, snares draw a comb through them, hats spatter; builds comb it finer, drops flood it.",
  dials: {
    drops: { label: "Drops", min: 0.4, max: 2, step: 0.05, value: 1 },
    comb: { label: "Comb", min: 0, max: 2.5, step: 0.05, value: 1 },
    drift: { label: "Drift", min: 0, max: 3, step: 0.05, value: 1 },
    veins: { label: "Veins", min: 0, max: 1.5, step: 0.05, value: 0.8 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 2.4e6 });
    const stir = gpu.shade(stirFragment);
    const page = gpu.shade(pageFragment);
    let bath: Buffer | null = null;
    let drops: Drop[] = [];
    let comb = { angle: 0, gap: 0.1, left: 0, phase: 0 };
    let [lastKick, lastSnare, lastHat, struck, isFlooded] = [0, 0, 0, 0, false];
    const falling = new Float32Array(most * 4);
    return {
      resize(width, height) {
        gpu.resize(width, height);
        bath?.dispose();
        const wide = width / height;
        const rows = wide > 1 ? 900 : Math.min(1500, Math.round(900 / wide));
        bath = gpu.buffer(Math.round(rows * wide), rows);
      },
      draw(f, v) {
        if (!bath) return;
        gpu.listen(f);
        const dt = Math.min(0.033, f.dt);
        const wide = bath.width / bath.height;
        if (dt > 0) {
          const way = pick(f, 3, 151);
          const kind = f.change.p > 0.5 ? way.to : way.from;
          const room = Math.min(1, wide);
          const fall = (x: number, y: number, size: number, ink: number) => {
            // One that falls in another ends it, so that each is a ring of its own.
            drops = drops.filter((drop) => Math.hypot(drop.x - x * wide, drop.y - y) > drop.size);
            if (drops.length < most) drops.push({ x: x * wide, y, size: size * v.drops, ink, out: 0 });
          };
          if (f.kick > lastKick + 0.3) {
            struck++;
            const ink = struck % 4;
            const size = room * (0.12 + f.kick * 0.06 + f.energy * 0.04);
            // Kept to one place for a bar or two, so that they ring each other.
            const spot = Math.floor(f.bar / 2);
            if (kind === 0) fall(0.5 + Math.sin(spot * 2.4) * 0.16, 0.5 + Math.cos(spot * 1.7) * 0.14, size * 1.25, ink);
            else if (kind === 1) for (const i of [0, 1]) fall(0.08 + vary(struck * 2 + i, 22, 152) * 0.04, 0.1 + vary(struck * 2 + i, 17, 153) * 0.05, size * (i ? 0.7 : 1), (struck + i) % 4);
            else for (const i of [0, 1, 2]) fall(0.2 + i * 0.3, 0.2 + (((spot + i) % 3) + 0.5) * 0.2, size * 0.8, (struck + i) % 4);
          }
          if (f.hat > lastHat + 0.3) {
            struck++;
            for (const i of [0, 1]) fall(0.05 + vary(struck + i * 31, 31, 154) * 0.03, 0.05 + vary(struck + i * 31, 31, 155) * 0.03, room * (0.018 + vary(struck + i, 4, 156) * 0.007), (struck + i) % 4);
          }
          if (f.snare > lastSnare + 0.3 && comb.left <= 0) {
            struck++;
            // Across, then up, then aslant, one after another.
            comb = { angle: [0, Math.PI / 2, 0.6, Math.PI, -Math.PI / 2, 2.5][vary(struck, 6, 157)]!, gap: room * (0.2 - f.rise * 0.12 - f.energy * 0.04), left: stroke * (1 - f.rise * 0.5), phase: vary(struck, 10, 158) / 10 };
          }
          [lastKick, lastSnare, lastHat] = [f.kick, f.snare, f.hat];
          const isLanding = f.impact > 0.85;
          if (isLanding && !isFlooded) drops = [{ x: wide / 2, y: 0.5, size: Math.hypot(wide, 1) * 0.62, ink: 0, out: 0 }];
          isFlooded = isLanding;

          // What each lets out in this frame: a share of its area, more at first.
          falling.fill(-1);
          drops.forEach((drop, i) => {
            const next = Math.min(1, drop.out + dt / (spread * Math.min(1.6, drop.size * 6)));
            const area = drop.size ** 2 * (next * (2 - next) - drop.out * (2 - drop.out));
            falling.set([drop.x, drop.y, area, drop.ink], i * 4);
            drop.out = next;
          });
          drops = drops.filter(({ out }) => out < 1);
          const pull = comb.left > 0 ? Math.sin((comb.left / stroke) * Math.PI) * v.comb * dt * 0.62 : 0;
          comb.left -= dt;
          stir({ was: bath.read, falling, comb: [Math.cos(comb.angle), Math.sin(comb.angle), comb.gap, pull], phase: comb.phase, drift: f.stop ? 0 : v.drift * dt * (0.022 + f.energy * 0.03 + f.bass * 0.03), firm: dt * 5, wide }, bath);
        }
        const strong = ([hue, s]: Hsl, l: number) => light([hue, Math.min(76, Math.max(60, s)), l]);
        page({ bath: bath.read, one: strong(f.palette[0], 45), two: strong(f.palette[1], 47), deep: deepOf(f.palette), veins: v.veins, texel: [1 / bath.width, 1 / bath.height] });
        gpu.finish({ glow: 0.06 + f.kick * 0.05, vignette: 0.2 });
      },
      dispose: gpu.dispose,
    };
  },
});

// Where each point of the bath came from this frame, worked out rather than felt for: nothing flows, everything is moved.
const stirFragment = `
uniform sampler2D was; uniform vec4 falling[${most}]; uniform vec4 comb; uniform float phase, drift, firm, wide;
// Read back sharper than the GPU reads it, or it would blur a little every frame.
vec3 crisp(vec2 uv) {
  vec2 at = uv * res - 0.5, f = fract(at), i = floor(at) + 0.5;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2, t0 = (i - 1.0) / res, t3 = (i + 2.0) / res, t12 = (i + w2 / w12) / res;
  vec4 s = vec4(texture2D(was, vec2(t12.x, t0.y)).rgb, 1.0) * w12.x * w0.y + vec4(texture2D(was, vec2(t0.x, t12.y)).rgb, 1.0) * w0.x * w12.y
    + vec4(texture2D(was, t12).rgb, 1.0) * w12.x * w12.y + vec4(texture2D(was, vec2(t3.x, t12.y)).rgb, 1.0) * w3.x * w12.y + vec4(texture2D(was, vec2(t12.x, t3.y)).rgb, 1.0) * w12.x * w3.y;
  return s.rgb / s.a;
}
vec3 inkOf(float n) { return vec3(step(0.5, n) * step(n, 1.5), step(1.5, n) * step(n, 2.5), step(2.5, n)); }
void main() {
  vec2 p = gl_FragCoord.xy / res * vec2(wide, 1.0);
  // The comb: each tooth takes what is by it along, and less the further off.
  float off = abs(fract(dot(p, vec2(-comb.y, comb.x)) / comb.z + phase) - 0.5) * comb.z;
  p -= comb.xy * comb.w * exp(-off * 26.0 * 0.2 / comb.z);
  // The bath is never quite still.
  vec2 q = p * 2.1;
  float t = clock * 0.12, e = 0.05;
  float here = noise(q + t);
  p += vec2(noise(q + vec2(0.0, e) + t) - here, here - noise(q + vec2(e, 0.0) + t)) / e * drift;
  vec4 landed = vec4(0.0);
  for (int i = 0; i < ${most}; i++) {
    if (falling[i].z <= 0.0) continue;
    vec2 d = p - falling[i].xy;
    float far = dot(d, d), edge = 1.5 / res.y;
    float in1 = smoothstep(edge, -edge, sqrt(far) - sqrt(falling[i].z));
    landed = mix(landed, vec4(inkOf(falling[i].w), 1.0), in1 * (1.0 - landed.a));
    p = falling[i].xy + d * sqrt(max(1.0 - falling[i].z / max(far, 0.000001), 0.0));
  }
  vec4 now = vec4(clamp(crisp(p / vec2(wide, 1.0)), 0.0, 1.0), 0.0);
  now.a = max(1.0 - now.r - now.g - now.b, 0.0);
  // Inks don't mix: where two have run together, the stronger takes it back.
  vec4 firmed = pow(now, vec4(1.0 + firm));
  now = firmed / max(dot(firmed, vec4(1.0)), 0.0001);
  gl_FragColor = vec4(mix(now.rgb, landed.rgb, landed.a), 1.0);
}`;
const pageFragment = `
uniform sampler2D bath; uniform vec3 one, two, deep; uniform vec2 texel; uniform float veins;
vec4 inks(vec2 uv) { vec3 d = texture2D(bath, uv).rgb; return vec4(d, max(1.0 - d.r - d.g - d.b, 0.0)); }
void main() {
  vec2 uv = 0.5 + (gl_FragCoord.xy / res - 0.5) * 0.99;
  // Softened a little before it is made crisp, so that an edge is a line and not steps.
  vec2 e = texel * 0.8;
  vec4 d = inks(uv) * 0.36 + (inks(uv + e) + inks(uv - e) + inks(uv + vec2(e.x, -e.y)) + inks(uv + vec2(-e.x, e.y))) * 0.16;
  vec4 share = pow(d, vec4(4.0));
  share /= max(dot(share, vec4(1.0)), 0.0001);
  vec2 grain = gl_FragCoord.xy / res.y * 900.0;
  float tooth = noise(grain * 0.55) * 0.5 + noise(grain * 1.4) * 0.5;
  // Pigment lies unevenly, thicker in some places than others.
  vec2 lay1 = uv * vec2(res.x / res.y, 1.0);
  float lie = (fbm(lay1 * 4.0) - 0.47) * 0.8 + (noise(lay1 * 90.0) - 0.5) * 0.16;
  vec3 ivory = vec3(0.86, 0.77, 0.60);
  vec3 col = one * share.r * (1.0 + lie * 0.7) + two * share.g * (1.0 - lie * 0.7) + ivory * share.b * (1.0 + lie * 0.16) + deep * 0.52 * share.a * (1.0 + lie * 0.9);
  // Gold runs along the seams, and shines as the light goes over it.
  float seam = smoothstep(0.86, 0.5, max(max(d.r, d.g), max(d.b, d.a)));
  e = texel * 2.0;
  vec4 across = inks(uv + vec2(e.x, 0.0)) - inks(uv - vec2(e.x, 0.0)), up = inks(uv + vec2(0.0, e.y)) - inks(uv - vec2(0.0, e.y));
  vec2 lay = vec2(dot(across, vec4(1.0, 0.4, 0.8, -0.6)), dot(up, vec4(1.0, 0.4, 0.8, -0.6)));
  float shine = pow(sat(0.5 + 0.5 * sin(atan(lay.y, lay.x + 0.0001) * 2.0 + uv.x * 5.0 - uv.y * 3.0 + clock * 0.5)), 3.0);
  col = mix(col, vec3(0.80, 0.52, 0.18) * (0.35 + shine * (2.0 + kick * 2.5)), seam * sat(veins));
  col *= 0.95 + tooth * 0.08;
  col = -log(max(1.0 - col * 0.93, vec3(0.03))) * 0.86;
  gl_FragColor = vec4(col, 1.0);
}`;

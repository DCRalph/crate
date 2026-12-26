import { defineVisualiser, mix, pick, vary, type Hsl } from "../engine";
import { fluid } from "../fluid";
import { light, studio } from "../studio";

/**
 * Ink dropped into water on ivory paper: a real fluid, worked out afresh each
 * frame, that curls and folds and carries its colours along. Kicks push jets
 * of it in, snares set it turning and hats let single drops fall. Each
 * section sends it in another way (from the sides, from below, or round a
 * ring), a build pours until the page is nearly dark, and a drop washes it
 * clean and starts again. The one light visualiser.
 */
export const ink = defineVisualiser({
  id: "ink",
  name: "Ink",
  about: "Ink in water on ivory paper, a real fluid that curls and carries its colours along. Kicks push jets in, snares set it turning; builds pour until the page is dark, drops wash it clean.",
  dials: {
    flow: { label: "Flow", min: 0.2, max: 3, step: 0.05, value: 1 },
    curl: { label: "Curl", min: 0, max: 12, step: 0.5, value: 4 },
    pour: { label: "Pour", min: 0.2, max: 3, step: 0.05, value: 1 },
    fade: { label: "Fade", min: 0.05, max: 1.5, step: 0.05, value: 0.55 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 2e6 });
    const water = fluid(gpu);
    const page = gpu.shade(pageFragment);
    let [lastKick, lastSnare, lastHat, struck, wash] = [0, 0, 0, 0, 0];
    return {
      resize(width, height) {
        gpu.resize(width, height);
        water.resize(width, height);
      },
      draw(f, v) {
        gpu.listen(f);
        const dt = Math.min(0.033, f.dt) * v.flow;
        if (dt > 0) {
          water.carry(dt, { curl: v.curl * (1 + f.energy + f.snare), keep: Math.exp(-dt * v.fade * (0.5 + f.loudness * 0.3)) * (1 - wash * 0.22) });
          /** A push of the water at a place, and ink let in with it: how much of each of the section's three. */
          const jet = (x: number, y: number, dx: number, dy: number, size: number, amounts: readonly number[]) => {
            water.push(x, y, dx, dy, size);
            water.pour(x, y, amounts, size * 0.75);
          };
          const way = pick(f, 3, 91);
          const kind = f.change.p > 0.5 ? way.to : way.from;
          const pour = v.pour * (0.55 + f.energy * 0.5 + f.rise * 1.4);
          // The nozzles: where the ink comes from in this section, all turning slowly.
          const nozzles = [0, 1, 2, 3].map((i): [number, number, number, number] => {
            const sway = Math.sin(f.clock * 0.6 + i * 1.7);
            if (kind === 0) return i % 2 ? [0.03, 0.3 + 0.2 * i * 0.6 + sway * 0.06, 1, sway * 0.5] : [0.97, 0.7 - i * 0.18 + sway * 0.06, -1, sway * 0.5];
            if (kind === 1) return [0.2 + i * 0.2 + sway * 0.04, 0.03, sway * 0.45, 1];
            const a = (i / 4) * Math.PI * 2 + f.clock * 0.25;
            return [0.5 + (Math.cos(a) * 0.3) / water.wide, 0.5 + Math.sin(a) * 0.3, -Math.sin(a + 0.5), Math.cos(a + 0.5)];
          });
          nozzles.forEach(([x, y, dx, dy], i) => {
            const amounts = [0, 1, 2].map((k) => (k === (i + (f.bar % 3)) % 3 ? 1 : 0.04) * pour);
            // A thread all the time, as loud as its band; the kick drives it.
            const band = f.bands[4 + i * 9]!;
            const force = (0.5 + band * 0.9 + f.kick * 3.4 + f.impact * 3) * dt * 13;
            if (!f.stop) jet(x, y, dx * force, dy * force, 0.0011 + f.kick * 0.0016, amounts.map((value) => value * (0.35 + band * 1.3 + f.kick * 6) * dt * 6));
          });
          if (f.snare > lastSnare + 0.3) {
            // A pair of pushes past each other: a turn.
            const [x, y] = [0.25 + vary(struck, 6, 92) * 0.1, 0.25 + vary(struck, 6, 93) * 0.1];
            const force = f.snare * 1.5;
            jet(x, y + 0.05, force, 0, 0.003, [0, 0, 0]);
            jet(x, y - 0.05, -force, 0, 0.003, [0, 0.35 * pour, 0]);
            struck++;
          }
          if (f.hat > lastHat + 0.35) {
            const at = [0.1 + vary(struck, 17, 94) * 0.05, 0.1 + vary(struck, 17, 95) * 0.05] as const;
            jet(at[0], at[1], 0, 0, 0.00025, [0, 0, 0].map((_, k) => (k === struck % 3 ? 1.1 * pour : 0)));
            struck++;
          }
          if (f.kick > lastKick + 0.4) struck++;
          [lastKick, lastSnare, lastHat] = [f.kick, f.snare, f.hat];
          // The drop: everything is pushed out from the middle and washed away.
          wash += ((f.impact > 0.55 ? 1 : 0) - wash) * Math.min(1, f.dt * 14);
          if (f.impact > 0.9) water.burst(0.5, 0.5, 2.6 * dt * 60, 0.05);
          water.settle();
        }
        // Inks are stronger and deeper than the section's lights.
        const strong = ([hue, s]: Hsl, l: number) => light([hue, Math.max(78, s), hue > 30 && hue < 75 ? l + 9 : l]);
        page({ dye: water.dye.read, one: strong(f.palette[0], 48), two: strong(f.palette[1], 48), three: strong(f.palette[2], 30), full: 2.1 + f.rise * 1.2, texel: [1 / water.dye.width, 1 / water.dye.height], dusk: mix(0, 0.35, f.rise * f.rise) });
        gpu.finish({ glow: 0.03, vignette: 0.16 });
      },
      dispose: gpu.dispose,
    };
  },
});

const pageFragment = `
uniform sampler2D dye; uniform vec3 one, two, three; uniform vec2 texel; uniform float dusk, full;
void main() {
  // In from the glass a little, where nothing moves.
  vec2 uv = 0.5 + (gl_FragCoord.xy / res - 0.5) * 0.965;
  vec3 d = max(texture2D(dye, uv).rgb, vec3(0.0));
  float all1 = d.r + d.g + d.b;
  // Water only holds so much ink, and where two meet the stronger one shows: it stays a colour however long it is poured.
  vec3 share = pow(d / max(all1, 0.0001), vec3(1.7));
  d = share / max(share.r + share.g + share.b, 0.0001) * full * (1.0 - exp(-pow(all1, 1.5) * 1.1 / full));
  float l = dot(texture2D(dye, uv - vec2(texel.x * 1.5, 0.0)).rgb, vec3(1.0)), r = dot(texture2D(dye, uv + vec2(texel.x * 1.5, 0.0)).rgb, vec3(1.0));
  float u = dot(texture2D(dye, uv + vec2(0.0, texel.y * 1.5)).rgb, vec3(1.0)), b1 = dot(texture2D(dye, uv - vec2(0.0, texel.y * 1.5)).rgb, vec3(1.0));
  // Paper: ivory, with a tooth to it.
  vec2 grain = gl_FragCoord.xy / res.y * 900.0;
  float tooth = noise(grain * 0.55) * 0.5 + noise(grain * 1.4) * 0.3 + noise(grain * vec2(0.08, 0.5)) * 0.2;
  vec3 paper = vec3(0.905, 0.825, 0.655) * (0.965 + tooth * 0.06) * (1.0 - dusk);
  // Each ink takes away what isn't its colour, so where two lie over each other they mix as inks do; it gathers at an edge.
  float edge = sat(length(vec2(r - l, u - b1)) * 0.9);
  float thick = 1.35 * (0.9 + tooth * 0.2);
  vec3 take = (1.0 - one) * d.r + (1.0 - two) * d.g + (1.0 - three) * 1.15 * d.b;
  vec3 col = paper * exp(-take * thick * (1.0 + edge * 0.35));
  // The wet surface over it catches a window.
  vec3 n = normalize(vec3((l - r) * 0.5, (b1 - u) * 0.5, 1.0));
  col += pow(sat(dot(n, normalize(vec3(-0.45, 0.6, 0.72)))), 60.0) * 0.16 * sat(all1);
  // Back out of the film curve this is developed through, so that paper lands as paper.
  col = -log(max(1.0 - col, vec3(0.03)));
  col *= 0.80;
  gl_FragColor = vec4(col, 1.0);
}`;

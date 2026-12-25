import { defineVisualiser, mix, pick } from "../engine";
import { rgb, shading } from "../shader";

/**
 * Soft fields of colour that fold through each other, drawn by a shader:
 * noise warped by noise, in the section's three colours. Each section picks
 * a pattern (soft clouds, ripples or marbled bands) and a scale. The
 * section's energy sets how fast it flows, the bass swells it, each bar's
 * first beat sends a ring of light out, a build draws it tight toward the
 * centre, and a drop blooms it open.
 */
export const bloom = defineVisualiser({
  id: "bloom",
  name: "Bloom",
  about: "Folding fields of colour from a shader. Each section picks clouds, ripples or marbled bands; downbeats ring out, builds draw it in, drops bloom it open.",
  dials: {
    flow: { label: "Flow", min: 0.1, max: 2, step: 0.05, value: 0.6 },
    warp: { label: "Warp", min: 0, max: 3, step: 0.05, value: 1.4 },
    pulse: { label: "Beat pulse", min: 0, max: 1, step: 0.05, value: 0.35 },
    grain: { label: "Grain", min: 0, max: 0.15, step: 0.005, value: 0.04 },
  },
  create(canvas) {
    const shade = shading(canvas, fragment);
    let time = 0;
    return {
      resize: shade.resize,
      draw(f, v) {
        time += f.dt * v.flow * (0.3 + f.energy * 1.4 + f.loudness * 0.5) * (f.stop ? 0.2 : 1);
        // This section's field and zoom melting into the next one's through the lead-in.
        const mode = pick(f, 3, 5);
        const zoom = pick(f, 3, 6);
        const zooms = [1.1, 1.6, 2.4];
        shade.draw({
          time,
          energy: f.energy,
          // Kicks push the field out, hats sparkle in the grain, a brighter sound folds it harder.
          pulse: (f.pulse * 0.3 + f.kick) * v.pulse,
          bass: f.bass,
          rise: f.rise,
          impact: f.impact,
          warp: v.warp * (1 + f.brightness * 0.5),
          grain: v.grain * (1 + f.hat * 3),
          mode: mode.from,
          next: mode.to,
          change: mode.p,
          zoom: mix(zooms[zoom.from]!, zooms[zoom.to]!, zoom.p),
          // The ring's reach through the bar: out from the centre over its first beat, gone by its second.
          ring: f.barBeat === 0 ? f.beatPhase : -1,
          a: rgb(f.palette[0]),
          b: rgb(f.palette[1]),
          c: rgb(f.palette[2]),
        });
      },
      dispose: shade.dispose,
    };
  },
});

const fragment = `
precision highp float;
uniform vec2 res;
uniform float time, energy, pulse, bass, rise, impact, warp, grain, mode, next, change, zoom, ring;
uniform vec3 a, b, c;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, amp = 0.5;
  for (int i = 0; i < 5; i++) { v += amp * noise(p); p = p * 2.03 + 11.7; amp *= 0.5; }
  return v;
}

// Clouds: the field itself. Ripples: rings round the centre, bent by the field. Bands: stripes across it, marbled.
float shape(float m, float n, float r, vec2 uv) {
  if (m > 0.5 && m < 1.5) return 0.5 + 0.5 * sin(r * 18.0 - time * 3.0 + n * 6.0);
  if (m > 1.5) return 0.5 + 0.5 * sin((uv.x + uv.y * 0.4) * 9.0 + n * 7.0 + time);
  return n;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * res) / min(res.x, res.y);
  float r = length(uv);
  // A build draws the field toward the centre; a drop and each beat push it out.
  uv *= 1.0 + rise * 0.6 - impact * 0.35 - pulse * 0.08;
  vec2 q = vec2(fbm(uv * zoom + time * 0.12), fbm(uv * zoom - time * 0.1 + 5.2));
  vec2 s = vec2(fbm(uv * zoom + warp * q + vec2(1.7, 9.2) + time * 0.15), fbm(uv * zoom + warp * q + vec2(8.3, 2.8) - time * 0.13));
  float field = fbm(uv * zoom + warp * s);
  float n = shape(mode, field, r, uv);
  if (change > 0.0) n = mix(n, shape(next, field, r, uv), change);
  vec3 col = mix(c, a, smoothstep(0.25, 0.75, n));
  col = mix(col, b, smoothstep(0.45, 0.95, length(s)) * (0.5 + 0.5 * energy));
  col *= 0.55 + 0.6 * energy + 0.35 * bass + 0.5 * pulse + 0.6 * impact;
  col *= 1.0 - smoothstep(0.55, 1.25, r) * (0.8 - impact * 0.5);
  if (ring >= 0.0) col += a * smoothstep(0.06, 0.0, abs(r - ring * 1.3)) * (1.0 - ring) * 0.9;
  col += (hash(gl_FragCoord.xy + time) - 0.5) * grain;
  gl_FragColor = vec4(col, 1.0);
}
`;

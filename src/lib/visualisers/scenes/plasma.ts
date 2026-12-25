import { defineVisualiser, pick } from "../engine";
import { rgb, shading } from "../shader";

/**
 * The demoscene plasma: sums of sine waves over the screen, run through the
 * section's colours, the palette cycling as it flows. Each section picks a
 * different sum (rippling pools, diagonal weave, interference rings, a
 * tight checker), energy sets the speed, beats brighten it and a drop
 * cycles the colours fast.
 */
export const plasma = defineVisualiser({
  id: "plasma",
  name: "Plasma",
  about: "The demoscene sine-wave plasma in the section's colours. Each section picks pools, weave, rings or checker; energy sets the speed, beats brighten it, drops spin the colours.",
  dials: {
    speed: { label: "Speed", min: 0.1, max: 3, step: 0.05, value: 1 },
    scale: { label: "Scale", min: 0.3, max: 3, step: 0.05, value: 1 },
    cycle: { label: "Colour cycle", min: 0, max: 3, step: 0.05, value: 1 },
    pixel: { label: "Pixel size", min: 1, max: 12, step: 1, value: 1 },
  },
  create(canvas) {
    const shade = shading(canvas, fragment);
    let time = 0;
    let shift = 0;
    return {
      resize: shade.resize,
      draw(f, v) {
        // Kicks shove the field along, snares turn the colours, a brighter sound draws it finer.
        time += f.dt * v.speed * (0.3 + f.energy * 1.5 + f.kick * 2) * (f.stop ? 0.1 : 1);
        shift += f.dt * v.cycle * (0.05 + f.energy * 0.2 + f.impact * 2 + f.snare * 1.5);
        // This section's pattern melting into the next one's through the lead-in.
        const mode = pick(f, 4, 12);
        shade.draw({
          time,
          shift,
          glow: 0.5 + f.energy * 0.45 + f.loudness * 0.3 + f.kick * 0.35,
          scale: v.scale * (1 + f.rise * 1.5 + f.brightness * 0.4),
          mode: mode.from,
          next: mode.to,
          change: mode.p,
          pixel: v.pixel,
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
uniform float time, shift, glow, scale, mode, next, change, pixel;
uniform vec3 a, b, c;

float pattern(float m, vec2 p) {
  if (m < 0.5) return sin(p.x + time) + sin(p.y * 0.8 - time * 1.3) + sin((p.x + p.y) * 0.6 + time * 0.7) + sin(length(p + vec2(sin(time * 0.5), cos(time * 0.4)) * 2.0) * 1.5);
  if (m < 1.5) return sin(p.x * 1.4 + sin(p.y * 0.9 + time) * 1.5) + sin(p.y * 1.4 + sin(p.x * 0.9 - time) * 1.5);
  if (m < 2.5) return sin(length(p - vec2(2.0 * sin(time * 0.6), 0.0)) * 2.2 - time * 2.0) + sin(length(p + vec2(0.0, 2.0 * cos(time * 0.5))) * 2.2 - time * 1.6);
  return sin(p.x * 2.0 + time) * sin(p.y * 2.0 - time * 0.8) * 2.0 + sin(time + p.x * 0.3);
}

void main() {
  vec2 cell = floor(gl_FragCoord.xy / pixel) * pixel;
  vec2 p = (cell - 0.5 * res) / min(res.x, res.y) * 6.0 * scale;
  float v = pattern(mode, p);
  if (change > 0.0) v = mix(v, pattern(next, p), change);
  float s = 0.5 + 0.5 * sin(v * 1.6 + shift * 6.2832);
  vec3 col = s < 0.5 ? mix(c, a, s * 2.0) : mix(a, b, s * 2.0 - 1.0);
  gl_FragColor = vec4(col * glow, 1.0);
}
`;

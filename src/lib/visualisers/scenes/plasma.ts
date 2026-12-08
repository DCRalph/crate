import { defineVisualiser, pick, type Hsl } from "../engine";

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
    const gl = canvas.getContext("webgl", { antialias: false })!;
    const shader = (type: number, source: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
      return s;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, shader(gl.VERTEX_SHADER, "attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }"));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fragment));
    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const at = (name: string) => gl.getUniformLocation(program, name);
    const u = { res: at("res"), time: at("time"), shift: at("shift"), glow: at("glow"), scale: at("scale"), mode: at("mode"), next: at("next"), change: at("change"), pixel: at("pixel"), a: at("a"), b: at("b"), c: at("c") };
    let time = 0;
    let shift = 0;
    return {
      resize(w, h) {
        gl.viewport(0, 0, w, h);
        gl.uniform2f(u.res, w, h);
      },
      draw(f, v) {
        // Kicks shove the field along, snares turn the colours, a brighter sound draws it finer.
        time += f.dt * v.speed * (0.3 + f.energy * 1.5 + f.kick * 2) * (f.stop ? 0.1 : 1);
        shift += f.dt * v.cycle * (0.05 + f.energy * 0.2 + f.impact * 2 + f.snare * 1.5);
        gl.uniform1f(u.time, time);
        gl.uniform1f(u.shift, shift);
        gl.uniform1f(u.glow, 0.5 + f.energy * 0.45 + f.loudness * 0.3 + f.kick * 0.35);
        gl.uniform1f(u.scale, v.scale * (1 + f.rise * 1.5 + f.brightness * 0.4));
        // This section's pattern melting into the next one's through the lead-in.
        const mode = pick(f, 4, 12);
        gl.uniform1f(u.mode, mode.from);
        gl.uniform1f(u.next, mode.to);
        gl.uniform1f(u.change, mode.p);
        gl.uniform1f(u.pixel, v.pixel);
        gl.uniform3fv(u.a, rgb(f.palette[0]));
        gl.uniform3fv(u.b, rgb(f.palette[1]));
        gl.uniform3fv(u.c, rgb(f.palette[2]));
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      },
      dispose() {
        gl.getExtension("WEBGL_lose_context")?.loseContext();
      },
    };
  },
});

function rgb([h, s, l]: Hsl) {
  const [S, L] = [s / 100, l / 100];
  const k = (n: number) => (n + h / 30) % 12;
  const a = S * Math.min(L, 1 - L);
  return [0, 8, 4].map((n) => L - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)));
}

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

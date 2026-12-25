import type { Hsl } from "./engine";

/** A picture drawn by a shader over the whole canvas. `draw` gets the values of its uniforms by name; `res`, the canvas's size, is kept up by `resize`. */
export type Shading = { resize(width: number, height: number): void; draw(values: Record<string, number | number[]>): void; dispose(): void };
/** The Apple TV app has no WebGL: its stand-in for a canvas brings a way of its own to run a shader. */
type Shadeable = HTMLCanvasElement & { shading?: (fragment: string) => Shading };

/**
 * Runs a fragment shader (WebGL 1) over a canvas. It declares its uniforms as
 * floats and `vec3`s, with a `vec2 res`, and writes `gl_FragColor` once, as the
 * last thing `main` does.
 */
export function shading(canvas: Shadeable, fragment: string): Shading {
  if (canvas.shading) return canvas.shading(fragment);
  const gl = canvas.getContext("webgl", { antialias: false, preserveDrawingBuffer: false })!;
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
  const places = new Map<string, WebGLUniformLocation | null>();
  const at = (name: string) => {
    if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name));
    return places.get(name)!;
  };
  return {
    resize(width, height) {
      gl.viewport(0, 0, width, height);
      gl.uniform2f(at("res"), width, height);
    },
    draw(values) {
      for (const [name, value] of Object.entries(values)) {
        if (typeof value === "number") gl.uniform1f(at(name), value);
        else gl.uniform3fv(at(name), value);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}

/** A colour as a shader has it: red, green and blue, 0 to 1. */
export function rgb([h, s, l]: Hsl) {
  const [S, L] = [s / 100, l / 100];
  const k = (n: number) => (n + h / 30) % 12;
  const a = S * Math.min(L, 1 - L);
  return [0, 8, 4].map((n) => L - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)));
}

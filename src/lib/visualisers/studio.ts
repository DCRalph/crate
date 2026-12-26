import { bandCount, waveLength, type Frame, type Hsl, type Palette, type Pixels } from "./engine";

/**
 * What the visualisers are drawn with: a small studio on WebGL 2. Scenes are
 * lit in linear light with room above white (half-float), then `finish` lets
 * the brightest of it bloom, brings it into a screen's range the way film
 * does, and dithers it so that dark gradients don't band.
 *
 * Every shader is given the frame (`kick`, `energy`, `rise` and the rest by
 * name, and the section's colours as `a`, `b` and `c`) and can ask what the
 * sound is (`heard`), was (`past`) and looks like (`wave`). A scene passes only
 * what is its own.
 *
 * Whatever there is a lot of (stars, sand, threads) is moved by the shaders,
 * never by a loop here: an Apple TV runs this too, and its JavaScript is slow.
 * It draws on Expo's GL there, which is WebGL 2 but for a few extensions.
 */

/** Rows of sound kept behind the live one. */
const pastRows = 128;

const prelude = `
const float PI = 3.14159265;
uniform vec2 res;
uniform float clock, kick, snare, hat, bass, mid, treble, level, loudness, brightness, energy, rise, impact, pulse, barPulse, beatPhase, barPhase, hold, travel;
uniform vec3 a, b, c;

float sat(float x) { return clamp(x, 0.0, 1.0); }
mat2 turn(float t) { float s = sin(t), k = cos(t); return mat2(k, -s, s, k); }
float hash1(float n) { return fract(sin(n * 91.345) * 47453.5453); }
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec2 hash2(vec2 p) { float n = hash(p); return vec2(n, hash(p + n + 17.17)); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, amp = 0.5;
  for (int i = 0; i < 5; i++) { v += amp * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; amp *= 0.5; }
  return v;
}
// The section's colours as one run: deep, main, second.
vec3 ramp(float x) { return x < 0.5 ? mix(c, a, sat(x) * 2.0) : mix(a, b, sat(x) * 2.0 - 1.0); }
`;

/** How the sound is read. */
const reading = `
uniform sampler2D soundNow, soundPast, soundWave, lastFrame;
float eased(float x, float n) { float at = sat(x) * (n - 1.0); float i = floor(at); float f = at - i; return (i + 0.5 + f * f * (3.0 - 2.0 * f)) / n; }
// The level at x, bass (0) to treble (1), now; the peak cap over it; and the level a number of rows ago.
float heard(float x) { return texture2D(soundNow, vec2(eased(x, ${bandCount}.0), 0.5)).r; }
float cap(float x) { return texture2D(soundNow, vec2(eased(x, ${bandCount}.0), 0.5)).g; }
float past(float x, float age) { return texture2D(soundPast, vec2(eased(x, ${bandCount}.0), (travel - 1.0 - clamp(age, 0.0, ${pastRows - 3}.0) + 0.5) / ${pastRows}.0)).r; }
// 1 on a row laid down on a bar's first beat.
float downbeat(float age) { return texture2D(soundPast, vec2(0.5, (travel - 1.0 - clamp(age, 0.0, ${pastRows - 3}.0) + 0.5) / ${pastRows}.0)).g; }
float wave(float x) { return texture2D(soundWave, vec2(x, 0.5)).r; }
vec3 last(vec2 uv) { return texture2D(lastFrame, uv).rgb; }
`;

type Value = number | readonly number[] | Float32Array | WebGLTexture;
type Values = Record<string, Value>;
/** A picture to draw into and read back: two textures, swapped after each pass. */
export type Buffer = { width: number; height: number; read: WebGLTexture; swap(): void; bind(): void; dispose(): void };

const quadVertex = "attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }";
/** What a vertex shader hands on for each corner: a place on the shape, and a colour with one spare number. */
const handed = "varying vec2 at; varying vec4 ink;\n";
/** Numbers for a vertex shader, sent to the GPU once: so many to each corner, under the name of an attribute. */
export type Numbers = { held: WebGLBuffer; each: number };

/** A colour as it is on a screen: red, green and blue, 0 to 1. */
export function rgb([h, s, l]: Hsl) {
  const [S, L] = [s / 100, l / 100];
  const k = (n: number) => (n + h / 30) % 12;
  const a = S * Math.min(L, 1 - L);
  return [0, 8, 4].map((n) => L - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)));
}
const toLinear = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
/** A colour as light: linear red, green and blue. */
export const light = (colour: Hsl) => rgb(colour).map(toLinear) as [number, number, number];

/** The deepest of a section's colours, for laying on thick. A build's is an amber that is olive once it is dark, so the red beside it goes there instead. */
export const deepOf = ([, , [h, s, l]]: Palette) => light(h > 24 && h < 75 ? [8, 84, 28] : [h, s, l]);

export type Finish = {
  /** How much of the light spreads, and how bright it all is. */
  glow?: number;
  exposure?: number;
  /** How far the edges fall away, and how far red and blue part toward them. */
  vignette?: number;
  fringe?: number;
};

/** Where the last scene's pacer ended up, for the next to start from. */
let lastShare = 1;

/**
 * How many of a scene's pixels a device has time for, as a share of them, from
 * how long its frames take. Slow ones are drawn with fewer until they keep up.
 * If far fewer didn't help, it is something else that holds them back (a phone
 * saving its battery draws 30 a second whatever is asked), so they are given
 * back. `share` is what it starts with.
 */
export function pacer(share = 1) {
  let [last, passed] = [0, 0];
  let gaps: number[] = [];
  /** How it was before the first of the pixels were taken away. */
  let before: { share: number; gap: number } | null = null;
  let isSettled = false;
  /** Told the time (ms) as each frame is done. */
  return (now: number) => {
    const gap = now - last;
    last = now;
    // Longer is a pause, not a frame.
    if (isSettled || gap > 1000) return share;
    gaps.push(gap);
    passed += gap;
    // The first few after a change are slower for having been made ready. After that a very slow device isn't kept waiting for the whole count.
    if (gaps.length < 48 && (gaps.length < 8 || passed < 1200)) return share;
    // The usual gap, whatever the odd hitch was.
    const usual = gaps.slice(3).sort((a, b) => a - b)[Math.floor((gaps.length - 3) * 0.6)]!;
    [gaps, passed] = [[], 0];
    // 50 a second is all that some TVs show.
    if (usual < 20.5) before = null;
    else if (before && share < before.share * 0.45 && usual > before.gap * 0.92) [share, isSettled] = [before.share, true];
    else if (share > 0.15) {
      before ??= { share, gap: usual };
      share = Math.max(0.15, share * Math.min(0.75, Math.max(0.3, 20 / usual)));
    }
    return share;
  };
}

export function studio(canvas: HTMLCanvasElement, { pixels = 1.4e6, rows = 4 }: { pixels?: number; rows?: number } = {}) {
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, depth: false, stencil: false })!;
  const deep = gl.getExtension("EXT_color_buffer_float") ?? gl.getExtension("EXT_color_buffer_half_float");
  gl.disable(gl.DEPTH_TEST);

  const texture = (filter: number, wrap: number) => {
    const made = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, made);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    return made;
  };

  /** A picture of its own size, for a scene that keeps something from frame to frame (a trail, a fluid). */
  const buffer = (width: number, height: number): Buffer => {
    const sides = [0, 1].map(() => {
      const made = texture(gl.LINEAR, gl.CLAMP_TO_EDGE);
      if (deep) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const frame = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, made, 0);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return { made, frame };
    });
    let front = 0;
    return {
      width,
      height,
      get read() {
        return sides[front]!.made;
      },
      swap: () => void (front = 1 - front),
      bind: () => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, sides[1 - front]!.frame);
        gl.viewport(0, 0, width, height);
      },
      dispose: () => {
        for (const { made, frame } of sides) {
          gl.deleteTexture(made);
          gl.deleteFramebuffer(frame);
        }
      },
    };
  };

  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(`${gl.getShaderInfoLog(shader)}\n${source.split("\n").map((text, i) => `${i + 1} ${text}`).join("\n")}`);
    return shader;
  };
  /** A program and its uniforms by name, each set by what the shader says it is. */
  const program = (vertex: string, fragment: string) => {
    const made = gl.createProgram()!;
    gl.attachShader(made, compile(gl.VERTEX_SHADER, vertex));
    gl.attachShader(made, compile(gl.FRAGMENT_SHADER, `precision highp float;\n${fragment}`));
    gl.linkProgram(made);
    if (!gl.getProgramParameter(made, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(made) ?? "link");
    let unit = 0;
    const uniforms = Array.from({ length: gl.getProgramParameter(made, gl.ACTIVE_UNIFORMS) as number }, (_, i) => {
      const { name, type } = gl.getActiveUniform(made, i)!;
      const at = gl.getUniformLocation(made, name);
      const set =
        type === gl.SAMPLER_2D
          ? ((slot: number) => (value: Value) => {
              gl.activeTexture(gl.TEXTURE0 + slot);
              gl.bindTexture(gl.TEXTURE_2D, value as WebGLTexture);
              gl.uniform1i(at, slot);
            })(unit++)
          : type === gl.FLOAT
            ? (value: Value) => (typeof value === "number" ? gl.uniform1f(at, value) : gl.uniform1fv(at, value as Float32Array))
            : (value: Value) => gl[type === gl.FLOAT_VEC2 ? "uniform2fv" : type === gl.FLOAT_VEC3 ? "uniform3fv" : "uniform4fv"](at, value as Float32Array);
      return { name: name.replace("[0]", ""), set };
    });
    const places = new Map<string, number>();
    return {
      set: (...values: Values[]) => {
        gl.useProgram(made);
        for (const { name, set } of uniforms) for (const from of values) if (name in from) set(from[name]!);
      },
      /** Points the program's attributes at the numbers of the same names. */
      read: (given: Record<string, Numbers>) => {
        for (let i = 0; i < 4; i++) gl.disableVertexAttribArray(i);
        for (const [name, { held, each }] of Object.entries(given)) {
          if (!places.has(name)) places.set(name, gl.getAttribLocation(made, name));
          const place = places.get(name)!;
          gl.bindBuffer(gl.ARRAY_BUFFER, held);
          gl.enableVertexAttribArray(place);
          gl.vertexAttribPointer(place, each, gl.FLOAT, false, 0, 0);
        }
      },
    };
  };

  /** Sends numbers to the GPU for shapes to be made from: `each` of them a corner. */
  const numbers = (from: Float32Array, each: number): Numbers => {
    const held = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, held);
    gl.bufferData(gl.ARRAY_BUFFER, from, gl.STATIC_DRAW);
    return { held, each };
  };
  const quad = { p: numbers(new Float32Array([-1, -1, 3, -1, -1, 3]), 2) };
  /** Runs a program over the whole of what is bound. */
  const cover = (use: ReturnType<typeof program>, ...values: Values[]) => {
    use.set(...values);
    use.read(quad);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const blend = (how: "none" | "add" | "over") => {
    if (how === "none") return gl.disable(gl.BLEND);
    gl.enable(gl.BLEND);
    gl.blendFunc(how === "add" ? gl.ONE : gl.SRC_ALPHA, how === "add" ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
  };

  const now = texture(gl.LINEAR, gl.CLAMP_TO_EDGE);
  const behind = texture(gl.LINEAR, gl.REPEAT);
  const heardWave = texture(gl.LINEAR, gl.CLAMP_TO_EDGE);
  gl.bindTexture(gl.TEXTURE_2D, behind);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, bandCount, pastRows, 0, gl.RG, gl.FLOAT, new Float32Array(bandCount * pastRows * 2));
  const row = new Float32Array(bandCount * 2);
  const caps = new Float32Array(bandCount);
  let travel = 1;
  let common: Values = {};

  let size: [number, number] = [1, 1];
  let scene: Buffer | null = null;
  let blooms: Buffer[] = [];
  const shrink = program(quadVertex, shrinkFragment);
  const grow = program(quadVertex, growFragment);
  const develop = program(quadVertex, developFragment);
  const copy = program(quadVertex, copyFragment);
  // A little above the last scene's, which may have been a heavier one.
  let share = Math.min(1, lastShare * 1.5);
  const pace = pacer(share);

  /** Lays the frame's sound down for the shaders to read: this moment, the wave, and the row of history being written. */
  const listen = (f: Frame) => {
    for (let i = 0; i < bandCount; i++) {
      caps[i] = Math.max(f.bands[i]!, caps[i]! - f.dt * 0.45);
      row[i * 2] = f.bands[i]!;
      row[i * 2 + 1] = caps[i]!;
    }
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.bindTexture(gl.TEXTURE_2D, now);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, bandCount, 1, 0, gl.RG, gl.FLOAT, row);
    gl.bindTexture(gl.TEXTURE_2D, heardWave);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, waveLength, 1, 0, gl.RED, gl.FLOAT, f.wave);
    // Rows go by with the beat, pulled gently onto it so that a row starts on each.
    const from = Math.floor(travel);
    travel += (f.dt / f.beatLength) * rows;
    if (f.beat >= 0 && f.dt > 0) {
      const off = (((f.beatPhase - travel / rows) % 1) + 1.5) % 1 - 0.5;
      travel += off * rows * Math.min(0.1, f.dt * 4);
    }
    const first = f.barBeat === 0 && f.beatPhase * rows < 1 && f.beat >= 0 ? 1 : 0;
    for (let i = 0; i < bandCount; i++) row[i * 2 + 1] = first;
    gl.bindTexture(gl.TEXTURE_2D, behind);
    for (let k = Math.max(from, Math.floor(travel) - 3); k <= Math.floor(travel); k++) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, ((k % pastRows) + pastRows) % pastRows, bandCount, 1, gl.RG, gl.FLOAT, row);
    const { clock, kick, snare, hat, bass, mid, treble, level, loudness, brightness, energy, rise, impact, pulse, barPulse, beatPhase, barPhase } = f;
    // Rows repeat every 128, so the count can start again before a phone's floats run out of places.
    common = { clock, kick, snare, hat, bass, mid, treble, level, loudness, brightness, energy, rise, impact, pulse, barPulse, beatPhase, barPhase, hold: f.stop ? 1 : 0, travel: travel % (pastRows * 8), a: light(f.palette[0]), b: light(f.palette[1]), c: light(f.palette[2]), soundNow: now, soundPast: behind, soundWave: heardWave };
  };

  /** Makes the picture as big as there is time for, with what was on it. */
  const fit = () => {
    const scale = Math.min(1, Math.sqrt((pixels * share) / (size[0] * size[1])), Math.sqrt(share));
    const [w, h] = size.map((side) => Math.max(2, Math.round(side * scale))) as [number, number];
    const was = scene;
    if (was?.width === w && was.height === h) return;
    scene = buffer(w, h);
    if (was) {
      scene.bind();
      blend("none");
      cover(copy, { from: was.read, res: [w, h] });
      scene.swap();
      was.dispose();
    }
    for (const each of blooms) each.dispose();
    blooms = [];
    for (let [x, y] = [w >> 1, h >> 1]; blooms.length < 6 && Math.min(x, y) > 4; [x, y] = [x >> 1, y >> 1]) blooms.push(buffer(x, y));
  };

  const target = (into?: Buffer) => {
    const to = into ?? scene!;
    to.bind();
    return to;
  };

  return {
    buffer,
    /** The picture being made, in its own pixels (fewer than the canvas has on a large screen). */
    get size(): [number, number] {
      return scene ? [scene.width, scene.height] : [1, 1];
    },
    resize(width: number, height: number) {
      size = [width, height];
      fit();
    },
    /** A shader over the whole picture. */
    shade(fragment: string) {
      const use = program(quadVertex, prelude + reading + fragment);
      return (values: Values = {}, into?: Buffer, how: "none" | "add" | "over" = "none") => {
        const to = target(into);
        blend(how);
        cover(use, common, { res: [to.width, to.height], lastFrame: scene!.read }, values);
        if (into) into.swap();
      };
    },
    numbers,
    /**
     * Triangles or points, each corner placed by a vertex shader from its
     * numbers. It writes `gl_Position` (and a point's `gl_PointSize`), and
     * hands the fragment shader `at`, a place on the shape, and `ink`.
     */
    shapes(vertex: string, fragment: string, kind: "triangles" | "points" = "triangles") {
      const use = program(`precision highp float;\n${handed}${prelude}${reading}${vertex}`, `${handed}${prelude}${reading}${fragment}`);
      return (given: Record<string, Numbers>, count: number, values: Values = {}, how: "add" | "over" = "add") => {
        if (!count) return;
        const to = target();
        blend(how);
        use.set(common, { res: [to.width, to.height], lastFrame: scene!.read }, values);
        use.read(given);
        gl.drawArrays(kind === "points" ? gl.POINTS : gl.TRIANGLES, 0, count);
      };
    },
    /** A picture for a shader to read (a cover), the right way up. */
    picture(from: TexImageSource | Pixels) {
      const made = texture(gl.LINEAR, gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      if ("data" in from && from.data instanceof Float32Array) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, from.width, from.height, 0, gl.RGBA, gl.FLOAT, from.data);
      else if ("data" in from && from.data instanceof Uint8Array) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, from.width, from.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, from.data);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, from as TexImageSource);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      return made;
    },
    drop: (picture: WebGLTexture) => gl.deleteTexture(picture),
    listen,
    /** Develops what was drawn onto the canvas. */
    finish({ glow = 0.6, exposure = 1, vignette = 0.35, fringe = 0 }: Finish = {}) {
      if (!scene) return;
      scene.swap();
      blend("none");
      let from = scene;
      if (glow > 0) {
        for (const to of blooms) {
          to.bind();
          cover(shrink, { from: from.read, texel: [1 / from.width, 1 / from.height] });
          to.swap();
          from = to;
        }
        for (let i = blooms.length - 2; i >= 0; i--) {
          const to = blooms[i]!;
          to.bind();
          cover(grow, { from: from.read, own: to.read, texel: [1 / from.width, 1 / from.height] });
          to.swap();
          from = to;
        }
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, size[0], size[1]);
      cover(develop, { scene: scene.read, bloom: from.read, res: size, glow, exposure, vignette, fringe, seed: Math.random() });
      const room = pace(performance.now());
      if (room !== share) {
        share = lastShare = room;
        fit();
      }
    },
    dispose() {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}

const copyFragment = "uniform sampler2D from; uniform vec2 res; void main() { gl_FragColor = vec4(texture2D(from, gl_FragCoord.xy / res).rgb, 1.0); }";
// Bloom: halved five or six times, then grown back up, each size laid over the one above it.
const shrinkFragment = `
uniform sampler2D from; uniform vec2 texel;
void main() {
  vec2 uv = gl_FragCoord.xy * 2.0 * texel;
  vec3 s = texture2D(from, uv).rgb * 4.0;
  s += texture2D(from, uv + texel * vec2(1.0, 1.0)).rgb + texture2D(from, uv + texel * vec2(-1.0, 1.0)).rgb + texture2D(from, uv + texel * vec2(1.0, -1.0)).rgb + texture2D(from, uv - texel).rgb;
  gl_FragColor = vec4(min(s / 8.0, vec3(40.0)), 1.0);
}`;
const growFragment = `
uniform sampler2D from, own; uniform vec2 texel;
void main() {
  vec2 uv = gl_FragCoord.xy * 0.5 * texel;
  vec3 s = vec3(0.0);
  s += texture2D(from, uv + texel * vec2(-1.0, -1.0)).rgb + texture2D(from, uv + texel * vec2(1.0, -1.0)).rgb + texture2D(from, uv + texel * vec2(-1.0, 1.0)).rgb + texture2D(from, uv + texel).rgb;
  s += 2.0 * (texture2D(from, uv + texel * vec2(-1.0, 0.0)).rgb + texture2D(from, uv + texel * vec2(1.0, 0.0)).rgb + texture2D(from, uv + texel * vec2(0.0, -1.0)).rgb + texture2D(from, uv + texel * vec2(0.0, 1.0)).rgb);
  s += 4.0 * texture2D(from, uv).rgb;
  gl_FragColor = vec4(mix(texture2D(own, gl_FragCoord.xy * texel * 0.5).rgb, s / 16.0, 0.62), 1.0);
}`;
const developFragment = `
uniform sampler2D scene, bloom; uniform vec2 res; uniform float glow, exposure, vignette, fringe, seed;
float grain(vec2 p) { p = fract(p * vec2(123.34, 456.21) + seed); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void main() {
  vec2 uv = gl_FragCoord.xy / res;
  vec2 off = uv - 0.5;
  vec3 col = texture2D(scene, uv).rgb;
  if (fringe > 0.001) { col.r = texture2D(scene, uv - off * fringe).r; col.b = texture2D(scene, uv + off * fringe).b; }
  col += texture2D(bloom, uv).rgb * glow;
  col *= exposure * (1.0 - vignette * smoothstep(0.1, 0.85, dot(off, off) * 2.0));
  // Film: strong light of one colour burns toward white rather than stopping at it.
  float sum = dot(col, vec3(0.3333));
  col += sum * 0.12 * smoothstep(0.6, 4.0, sum);
  col = 1.0 - exp(-col * (1.0 + col * 0.35));
  col = mix(col * 12.92, 1.055 * pow(max(col, vec3(0.0)), vec3(0.41667)) - 0.055, step(0.0031308, col));
  col += (grain(gl_FragCoord.xy) + grain(gl_FragCoord.xy + 71.7) - 1.0) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}`;

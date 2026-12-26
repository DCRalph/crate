import type { Buffer, studio } from "./studio";

type Studio = ReturnType<typeof studio>;

/**
 * Something that flows (water, smoke, fire), worked out afresh each
 * frame: the way it moves, on a coarse grid, and what it carries along
 * (`dye`), on a finer one. A frame of it is `carry`, then whatever the music
 * does to it (`push`, `burst`, `pour`, `lift`), then `settle`, which finds the
 * way it can really go: round things, and never into itself.
 *
 * Places are 0 to 1 across and up. `size` is how wide a push is, squared, as a
 * share of the height. It is kept in by the edges, or, with `open`, goes out
 * at the top.
 */
export function fluid(gpu: Studio, { rows = 200, finer = 4, rounds = 18, open = false }: { rows?: number; finer?: number; rounds?: number; open?: boolean } = {}) {
  const move = gpu.shade(carryFragment);
  const add = gpu.shade(pushFragment);
  const swirl = gpu.shade(swirlFragment);
  const float = gpu.shade(liftFragment);
  const squeeze = gpu.shade(squeezeFragment);
  const ease = gpu.shade(settleFragment);
  const free = gpu.shade(freeFragment);
  let held: { flow: Buffer; press: Buffer; gap: Buffer; dye: Buffer; wide: number; texel: [number, number] } | null = null;
  const parts = () => held!;
  const top = open ? 1 : 0;

  return {
    resize(width: number, height: number) {
      if (held) for (const each of [held.flow, held.press, held.gap, held.dye]) each.dispose();
      const wide = width / height;
      const [w, h] = wide > 1 ? [Math.round(rows * wide), rows] : [rows, Math.round(rows / wide)];
      held = { flow: gpu.buffer(w, h), press: gpu.buffer(w, h), gap: gpu.buffer(w, h), dye: gpu.buffer(w * finer, h * finer), wide: w / h, texel: [1 / w, 1 / h] };
    },
    /** How it moves, and what it carries: for a scene's own shaders to read, or to write to. */
    get flow() {
      return parts().flow;
    },
    get dye() {
      return parts().dye;
    },
    /** How much wider it is than it is high. */
    get wide() {
      return parts().wide;
    },
    /** Moves it all on by `dt` seconds. Of the dye, `keep` is the share that is left and `thin` what is then taken off it, `drag` is how soon the flow tires and `curl` how much it is kept turning. */
    carry(dt: number, { keep = 1, thin = 0, curl = 0, drag = 0.3 }: { keep?: number; thin?: number; curl?: number; drag?: number }) {
      const { flow, dye, wide, texel } = parts();
      move({ what: flow.read, by: flow.read, dt, keep: Math.exp(-dt * drag), thin: 0, wide }, flow);
      if (curl) swirl({ flow: flow.read, texel, dt, curl }, flow);
      move({ what: dye.read, by: flow.read, dt, keep, thin, wide }, dye);
    },
    push(x: number, y: number, dx: number, dy: number, size: number) {
      const { flow, wide } = parts();
      add({ was: flow.read, at: [x, y], size, add: [dx, dy, 0], burst: 0, wide }, flow);
    },
    /** Pushes it out from a place, every way at once. */
    burst(x: number, y: number, force: number, size: number) {
      const { flow, wide } = parts();
      add({ was: flow.read, at: [x, y], size, add: [0, 0, 0], burst: force, wide }, flow);
    },
    /** Lets dye in: how much of each of three. */
    pour(x: number, y: number, amounts: readonly number[], size: number) {
      const { dye, wide } = parts();
      add({ was: dye.read, at: [x, y], size, add: amounts, burst: 0, wide }, dye);
    },
    /** Carries it up where there is dye, as heat does: how much each of the three lifts. */
    lift(dt: number, by: readonly number[]) {
      const { flow, dye } = parts();
      float({ flow: flow.read, dye: dye.read, by, dt }, flow);
    },
    settle() {
      const { flow, press, gap, texel } = parts();
      squeeze({ flow: flow.read, texel }, gap);
      for (let i = 0; i < rounds; i++) ease({ press: press.read, gap: gap.read, texel, top }, press);
      free({ flow: flow.read, press: press.read, texel, top }, flow);
    },
  };
}

const carryFragment = `
uniform sampler2D what, by; uniform float dt, keep, thin, wide;
void main() {
  vec2 uv = gl_FragCoord.xy / res;
  vec2 v = texture2D(by, uv).xy / vec2(wide, 1.0);
  // Back half a step and look again, so curls keep their shape.
  vec2 half1 = texture2D(by, uv - v * dt * 0.5).xy / vec2(wide, 1.0);
  vec3 now = texture2D(what, uv - half1 * dt).rgb * keep;
  gl_FragColor = vec4(now - clamp(now, vec3(-thin), vec3(thin)), 1.0);
}`;
const pushFragment = `
uniform sampler2D was; uniform vec2 at; uniform vec3 add; uniform float size, wide, burst;
void main() {
  vec2 uv = gl_FragCoord.xy / res;
  vec2 d = (uv - at) * vec2(wide, 1.0);
  float near = exp(-dot(d, d) / size);
  gl_FragColor = vec4(texture2D(was, uv).rgb + (add + vec3(d * burst * 3.0, 0.0)) * near, 1.0);
}`;
const swirlFragment = `
uniform sampler2D flow; uniform vec2 texel; uniform float dt, curl;
float spin(vec2 uv) { return texture2D(flow, uv + vec2(texel.x, 0.0)).y - texture2D(flow, uv - vec2(texel.x, 0.0)).y - texture2D(flow, uv + vec2(0.0, texel.y)).x + texture2D(flow, uv - vec2(0.0, texel.y)).x; }
void main() {
  vec2 uv = gl_FragCoord.xy / res;
  float l = abs(spin(uv - vec2(texel.x, 0.0))), r = abs(spin(uv + vec2(texel.x, 0.0))), d = abs(spin(uv - vec2(0.0, texel.y))), u = abs(spin(uv + vec2(0.0, texel.y)));
  vec2 way = vec2(u - d, l - r);
  way /= length(way) + 0.0001;
  vec2 v = texture2D(flow, uv).xy + way * clamp(spin(uv), -0.6, 0.6) * curl * dt;
  gl_FragColor = vec4(clamp(v, vec2(-4.0), vec2(4.0)), 0.0, 1.0);
}`;
const liftFragment = `
uniform sampler2D flow, dye; uniform vec3 by; uniform float dt;
void main() {
  vec2 uv = gl_FragCoord.xy / res;
  vec2 v = texture2D(flow, uv).xy;
  v.y += dot(min(texture2D(dye, uv).rgb, vec3(2.0)), by) * dt;
  gl_FragColor = vec4(v, 0.0, 1.0);
}`;
const squeezeFragment = `
uniform sampler2D flow; uniform vec2 texel;
void main() {
  vec2 uv = gl_FragCoord.xy / res;
  float l = texture2D(flow, uv - vec2(texel.x, 0.0)).x, r = texture2D(flow, uv + vec2(texel.x, 0.0)).x, d = texture2D(flow, uv - vec2(0.0, texel.y)).y, u = texture2D(flow, uv + vec2(0.0, texel.y)).y;
  gl_FragColor = vec4(0.5 * (r - l + u - d), 0.0, 0.0, 1.0);
}`;
const settleFragment = `
uniform sampler2D press, gap; uniform vec2 texel; uniform float top;
void main() {
  vec2 uv = gl_FragCoord.xy / res;
  float l = texture2D(press, uv - vec2(texel.x, 0.0)).x, r = texture2D(press, uv + vec2(texel.x, 0.0)).x, d = texture2D(press, uv - vec2(0.0, texel.y)).x, u = texture2D(press, uv + vec2(0.0, texel.y)).x;
  float now = (l + r + d + u - texture2D(gap, uv).x) * 0.25;
  gl_FragColor = vec4(now * (1.0 - top * step(1.0 - texel.y * 2.0, uv.y)), 0.0, 0.0, 1.0);
}`;
const freeFragment = `
uniform sampler2D flow, press; uniform vec2 texel; uniform float top;
void main() {
  vec2 uv = gl_FragCoord.xy / res;
  float l = texture2D(press, uv - vec2(texel.x, 0.0)).x, r = texture2D(press, uv + vec2(texel.x, 0.0)).x, d = texture2D(press, uv - vec2(0.0, texel.y)).x, u = texture2D(press, uv + vec2(0.0, texel.y)).x;
  // A little thickness to it, which keeps the grid out of it, and glass at the edges.
  vec2 near = (texture2D(flow, uv - vec2(texel.x, 0.0)).xy + texture2D(flow, uv + vec2(texel.x, 0.0)).xy + texture2D(flow, uv - vec2(0.0, texel.y)).xy + texture2D(flow, uv + vec2(0.0, texel.y)).xy) * 0.25;
  vec2 v = mix(texture2D(flow, uv).xy, near, 0.12) - 0.5 * vec2(r - l, u - d);
  vec2 wall = smoothstep(vec2(0.0), texel * 5.0, uv) * max(smoothstep(vec2(0.0), texel * 5.0, 1.0 - uv), vec2(0.0, top));
  gl_FragColor = vec4(v * wall, 0.0, 1.0);
}`;

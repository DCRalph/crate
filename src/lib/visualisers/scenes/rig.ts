import { defineVisualiser, landing, mix, pick } from "../engine";
import { light, studio } from "../studio";

const count = 14;

/**
 * A lighting rig over a crowd, played the way a lighting desk plays a track.
 * Eight heads hang from the truss and six stand on the stage, their beams
 * cutting through haze. Each section has its own move (a fan, crossing pairs,
 * a sweep all together, or circles) and it steps on the bar; the beat chases
 * along the heads, snares strobe, a build draws the beams together and
 * flickers faster and faster, a stop leaves one white beam, and a drop is
 * everything at once.
 */
export const rig = defineVisualiser({
  id: "rig",
  name: "Rig",
  about: "A lighting rig over a crowd: beams through haze, chased along on the beat. Sections change the move, builds draw the beams together and strobe, a stop leaves one white beam, drops are everything at once.",
  dials: {
    haze: { label: "Haze", min: 0.2, max: 2, step: 0.05, value: 1 },
    spread: { label: "Beam width", min: 0.3, max: 3, step: 0.05, value: 1 },
    move: { label: "Movement", min: 0, max: 2, step: 0.05, value: 1 },
    crowd: { label: "Crowd", min: 0, max: 1, step: 0.05, value: 1 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 1.5e6 });
    const show = gpu.shade(fragment);
    const [heads, ways, inks] = [new Float32Array(count * 3), new Float32Array(count * 3), new Float32Array(count * 3)];
    const lit = new Float32Array(count);
    let sweep = 0;
    /** Where a head points, across and up or down, in each kind of move. */
    const aim = (move: number, i: number, step: number, along: number, top: boolean): [number, number] => {
      const k = top ? i / 7 : (i - 8) / 5;
      const side = k * 2 - 1;
      const swing = Math.sin(along);
      if (move === 0) return [side * (0.95 + 0.35 * swing) * (step % 2 ? 1 : -0.45), 0.35 + 0.25 * Math.cos(along * 0.7)];
      if (move === 1) return [(i % 2 ? 1 : -1) * (0.45 + 0.35 * swing) - side * 0.25, 0.25 + 0.25 * (step % 2)];
      if (move === 2) return [0.85 * Math.sin(along * 0.8 + (step % 2) * 1.5), 0.2 + 0.35 * Math.cos(along * 0.55 + k)];
      return [side * 0.35 + 0.5 * Math.cos(along * 1.3 + k * 5), 0.25 + 0.4 * Math.sin(along * 1.3 + k * 5)];
    };
    return {
      resize: gpu.resize,
      draw(f, v) {
        gpu.listen(f);
        sweep += f.dt * v.move * (0.35 + f.energy * 1.1 + f.rise * 1.2) * (f.stop ? 0 : 1);
        const move = pick(f, 4, 61);
        const step = landing(f.barPhase, 0.2);
        const strobe = f.rise > 0.55 ? (Math.floor(f.beatPhase * (f.rise > 0.85 ? 8 : 4)) % 2 ? 0.15 : 1) : 1;
        const [main, second] = [light(f.palette[0]), light(f.palette[1])];
        const isDrop = f.section?.type === "drop" || f.section?.type === "fake-drop";
        for (let i = 0; i < count; i++) {
          const top = i < 8;
          const k = top ? i / 7 : (i - 8) / 5;
          heads.set(top ? [(k * 2 - 1) * 3.4, 2.05 + 0.12 * Math.abs(k * 2 - 1), 4.6] : [(k * 2 - 1) * 2.9, -0.92, 5.4], i * 3);
          const at = (kind: number, bar: number) => aim(kind, i, bar, sweep, top);
          const now = [0, 1].map((axis) => mix(mix(at(move.from, f.bar)[axis]!, at(move.from, f.bar + 1)[axis]!, step), mix(at(move.to, f.bar)[axis]!, at(move.to, f.bar + 1)[axis]!, step), move.p));
          // A build draws every beam in to the middle of the floor.
          const across = mix(now[0]!, (k * 2 - 1) * -0.55, f.rise * 0.8);
          const deep = mix(now[1]!, 0.5, f.rise * 0.6);
          const way = [across, top ? -1 : 1, -deep * (top ? 1 : 0.55)];
          const length = Math.hypot(...way);
          ways.set(way.map((value) => value / length), i * 3);
          // The chase: every other pair on the beat, the stage's heads on snares and hats.
          const chase = f.beat >= 0 ? ((f.beat + i) % 2 === 0 ? 0.35 + f.pulse * 0.9 : 0.3) : 0.35 + f.kick * 0.8;
          let on = top ? chase * (0.75 + f.energy * 0.75) + f.kick * 0.55 : f.snare * 1.4 + f.hat * 0.3 + (isDrop ? 0.5 : 0.12);
          on = on * strobe * (0.8 + f.loudness * 0.55) + f.impact * 2.2;
          if (f.stop) on = i === 3 ? 1.5 : 0;
          lit[i] = lit[i]! + (on - lit[i]!) * Math.min(1, f.dt * (on > lit[i]! ? 60 : 9));
          const ink = f.stop ? [1, 1, 1] : (i + f.bar) % 3 === 0 ? second : main;
          const white = Math.min(0.8, f.impact * 0.7 + (top ? 0 : 0.3 * f.snare));
          inks.set([0, 1, 2].map((c) => (ink[c]! * (1 - white) + white) * lit[i]!), i * 3);
        }
        show({ heads, ways, inks, haze: v.haze, spread: v.spread, crowd: v.crowd, hop: f.stop ? 0 : Math.abs(Math.sin(f.beatPhase * Math.PI)) * (0.25 + f.energy) + f.kick * 0.2 });
        gpu.finish({ glow: 0.7 + f.impact * 0.5, vignette: 0.35, fringe: 0.002 + f.impact * 0.014 });
      },
      dispose: gpu.dispose,
    };
  },
});

const fragment = `
uniform vec3 heads[14]; uniform vec3 ways[14]; uniform vec3 inks[14];
uniform float haze, spread, crowd, hop;

// All the light a line of sight gathers from the beams between here and "stop1".
vec3 beams(vec3 ro, vec3 rd, float stop1, float smoke) {
  vec3 col = vec3(0.0);
  for (int i = 0; i < 14; i++) {
    vec3 o = heads[i], d = ways[i];
    vec3 w = ro - o;
    float k = dot(rd, d), den = max(0.004, 1.0 - k * k);
    float e = dot(d, w), g = dot(rd, w);
    float s = clamp((k * e - g) / den, 0.0, stop1);
    float t = max(0.0, dot(ro + rd * s - o, d));
    vec3 near = ro + rd * s - (o + d * t);
    float wide = (0.022 + t * 0.030) * spread;
    float off = dot(near, near) / (wide * wide);
    if (off > 9.0) continue;
    // The beam's own light thins as it widens; looked at along its length there is more of it to see.
    float light1 = (exp(-off * 1.3) * 0.55 + exp(-off * 7.0) * 0.8) / (wide * 9.0) / sqrt(den) * exp(-t * 0.16);
    vec3 at1 = ro + rd * s;
    float air = 0.55 + 0.9 * noise(at1.xy * 1.6 + vec2(clock * 0.16, at1.z * 0.7)) * noise(at1.xz * 2.3 - clock * 0.11);
    col += inks[i] * light1 * mix(1.0, air * 1.6, smoke) * 0.12;
  }
  return col * haze;
}
// The heads themselves: a hot lens, flaring when it looks this way.
vec3 lamps(vec3 ro, vec3 rd) {
  vec3 col = vec3(0.0);
  for (int i = 0; i < 14; i++) {
    vec3 to = heads[i] - ro;
    float far = length(to);
    to /= far;
    float off = acos(min(1.0, dot(rd, to))) * far;
    float toward = pow(sat(dot(ways[i], -to)), 3.0);
    col += inks[i] * (exp(-off * off * 900.0) * 6.0 + (0.004 / (off * off + 0.004)) * (0.25 + toward * 2.5) * 0.5);
  }
  return col;
}
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * res) / min(res.x, res.y);
  vec3 ro = vec3(sin(clock * 0.07) * 0.25, -0.18 + hop * 0.015, 0.0);
  vec3 rd = normalize(vec3(uv.x, uv.y + 0.16, 0.95));
  float ground = -1.05;
  vec3 col = c * 0.035 * (0.6 + 0.4 * sin(uv.x * 2.0)) * exp(-abs(uv.y) * 1.5) * (0.9 + loudness * 0.9 + impact * 4.0);
  float stop1 = 14.0;
  if (rd.y < 0.0) stop1 = min(stop1, (ground - ro.y) / rd.y);
  col += beams(ro, rd, stop1, 1.0) + lamps(ro, rd);
  if (rd.y < 0.0 && stop1 < 14.0) {
    // A dark floor, giving the beams back soft.
    vec3 p = ro + rd * stop1;
    vec3 n = normalize(vec3((noise(p.xz * 7.0) - 0.5) * 0.05, 1.0, (noise(p.xz * 7.0 + 9.0) - 0.5) * 0.05));
    vec3 d = reflect(rd, n);
    col += (beams(p, d, 12.0, 0.0) * 0.45 + lamps(p, d) * 0.22) * (0.10 + 0.9 * pow(1.0 - sat(-rd.y), 4.0));
    // And where a beam lands on it.
    for (int i = 0; i < 8; i++) {
      float t = (ground - heads[i].y) / min(-0.05, ways[i].y);
      vec2 off = p.xz - (heads[i] + ways[i] * t).xz;
      float wide = (0.05 + t * 0.055) * spread;
      col += inks[i] * exp(-dot(off, off) / (wide * wide)) * 0.35;
    }
  }
  // The truss.
  float bar1 = min(abs(uv.y - 0.335 - uv.x * uv.x * 0.012), abs(uv.y - 0.375 - uv.x * uv.x * 0.012));
  float web = abs(abs(fract(uv.x * 11.0) - 0.5) * 2.0 - sat((uv.y - 0.335 - uv.x * uv.x * 0.012) / 0.04));
  float isIn = step(0.0, uv.y - 0.335 - uv.x * uv.x * 0.012) * step(uv.y - 0.375 - uv.x * uv.x * 0.012, 0.0);
  float metal = max(smoothstep(0.0035, 0.0015, bar1), isIn * smoothstep(0.10, 0.05, web));
  col = mix(col, c * 0.06 + a * 0.02 * (1.0 + kick * 2.0), metal * 0.9);
  // The crowd: three rows of heads and shoulders, black against the stage, the light catching only their tops.
  if (crowd > 0.0) {
    vec3 behind = (a * 0.6 + b * 0.4) * (0.10 + kick * 0.22 + loudness * 0.10 + impact * 0.9);
    float px = 1.2 / min(res.x, res.y);
    for (int row = 0; row < 3; row++) {
      float fr = float(row);
      float size = 0.030 + fr * 0.016;
      float gap = size * 1.75;
      float id = floor(uv.x / gap + fr * 0.37);
      // How high the row stands here: the tallest of whoever is near.
      float top = -9.0;
      for (int j = -2; j <= 2; j++) {
        float who = id + float(j);
        float own = hash(vec2(who, fr + 3.0)), other = fract(own * 13.7);
        float x = uv.x - (who + 0.5 - fr * 0.37 + (own - 0.5) * 0.45) * gap;
        float stand1 = -0.402 - fr * 0.040 + (other - 0.5) * size * 0.9 + hop * size * (0.3 + 0.5 * own);
        float r = size * 0.40;
        // Shoulders falling away from the neck, and the head on them.
        top = max(top, stand1 - size * 0.62 - pow(abs(x) / size, 2.4) * size * 0.55);
        if (abs(x) < r) top = max(top, stand1 + sqrt(r * r - x * x) * 1.22);
        // An arm up, for those who have one up: more of them the more there is to raise one for.
        float raised = smoothstep(0.80, 0.90, own + energy * 0.22 + impact * 0.3 + rise * 0.12);
        float ax = x - size * (other > 0.5 ? 0.62 : -0.62) - (uv.y - stand1) * (other - 0.5) * 0.5;
        float hand = size * (1.0 + raised * 1.1);
        float thick = size * (uv.y > stand1 + hand - size * 0.26 ? 0.17 : 0.13);
        if (raised > 0.0 && abs(ax) < thick) top = max(top, stand1 + hand + sqrt(max(0.0, thick * thick - ax * ax)));
      }
      float under = top - uv.y;
      float is1 = smoothstep(-px, px, under) * crowd;
      vec3 skin = behind * exp(-max(under, 0.0) * (330.0 - fr * 70.0)) * (0.75 - fr * 0.2) + c * (0.010 - fr * 0.004);
      col = mix(col, skin, is1);
    }
  }
  gl_FragColor = vec4(col, 1.0);
}`;

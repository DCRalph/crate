import { defineVisualiser, mix, palettes, pick } from "../engine";
import { light, studio } from "../studio";

const detail = 512;

/**
 * The track as a record, under coloured lamps. Its grooves are the track's
 * own: loud sections cut wide and bright, quiet ones close and dark, a smooth
 * band where one section gives way to the next, and the part heard so far
 * holding its sections' colours. The needle is the amber point, the groove
 * behind it still hot from the sound. Each section moves the eye: the whole
 * record from above, low across it, or close beside the needle.
 */
export const groove = defineVisualiser({
  id: "groove",
  name: "Groove",
  about: "The track as a record: loud sections cut wide and bright, smooth bands between them, the part you've heard holding its colours, and the needle riding the groove. Sections move the eye.",
  dials: {
    shine: { label: "Shine", min: 0, max: 2, step: 0.05, value: 1 },
    spin: { label: "Spin", min: 0, max: 2, step: 0.05, value: 1 },
    heat: { label: "Needle heat", min: 0, max: 2, step: 0.05, value: 1 },
    warp: { label: "Warp", min: 0, max: 2, step: 0.05, value: 0.6 },
  },
  create(canvas) {
    const gpu = studio(canvas, { pixels: 1.9e6, rows: 8 });
    const record = gpu.shade(fragment);
    let cut: WebGLTexture | null = null;
    let cutFor: readonly unknown[] | null = null;
    let spin = 0;
    // Height, distance, aim sideways and aim in depth: from above, low across it, beside the needle.
    const eyes = [[1.75, 1.35, 0.25, 0.1], [0.62, 1.75, -0.3, 0.05], [0.42, 0.62, 0.62, -0.42]];
    /** The track laid along the groove: how loud each part of it is, where sections part, and their colours. */
    const press = (sections: Parameters<ReturnType<(typeof groove)["create"]>["draw"]>[0]["sections"], duration: number) => {
      const data = new Float32Array(detail * 4);
      for (let i = 0; i < detail; i++) {
        const time = (i / detail) * duration;
        const section = sections.find((each) => time < each.end) ?? sections.at(-1);
        const edge = section ? Math.min(time - section.start, section.end - time) / duration : 1;
        data.set([...(section ? light(palettes[section.type][0]) : [0.5, 0.5, 0.5]), (section?.energy ?? 0.4) * (section && edge < 0.0022 ? 0 : 1)], i * 4);
      }
      return gpu.picture({ data, width: detail, height: 1 });
    };
    return {
      resize: gpu.resize,
      draw(f, v) {
        gpu.listen(f);
        if (cutFor !== f.sections) {
          if (cut) gpu.drop(cut);
          [cut, cutFor] = [press(f.sections, f.duration), f.sections];
        }
        // Thirty-three and a third a minute.
        spin += f.dt * v.spin * (33.333 / 60) * Math.PI * 2 * (f.stop ? 0.25 : 1);
        const eye = pick(f, 3, 41);
        const camera = eyes[eye.from]!.map((value, i) => mix(value, eyes[eye.to]![i]!, eye.p));
        camera[0]! += Math.sin(f.clock * 0.11) * 0.05 - f.kick * 0.012;
        camera[1]! += Math.sin(f.clock * 0.07) * 0.08 - f.rise * 0.25;
        record({ cut: cut!, spin: spin % (Math.PI * 200), heard1: Math.min(1, f.time / Math.max(1, f.duration)), camera, shine: v.shine, heat: v.heat, warp: v.warp });
        gpu.finish({ glow: 0.55 + f.kick * 0.2, vignette: 0.45, fringe: 0.0015 + f.impact * 0.01 });
      },
      dispose: gpu.dispose,
    };
  },
});

const fragment = `
uniform sampler2D cut; uniform float spin, heard1, shine, heat, warp; uniform vec4 camera;
const float rim = 1.46, lead = 1.40, run = 0.62, label1 = 0.49;

vec3 lampAt(vec3 p, vec3 v, vec3 tangent, vec3 at, vec3 hue, float tight, float gloss) {
  vec3 l = at - p;
  float far = dot(l, l);
  l *= inversesqrt(far);
  vec3 h = normalize(l + v);
  // Light on a groove spreads across it and hardly along it: that is the bow-tie a record shows.
  float th = dot(tangent, h);
  float across = pow(sqrt(max(0.0, 1.0 - th * th)), tight);
  float facing = smoothstep(-0.1, 0.6, h.y);
  return hue * across * facing * gloss / (0.6 + far * 0.35);
}
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * res) / min(res.x, res.y);
  vec3 aim = vec3(camera.z, 0.0, camera.w);
  vec3 ro = aim + vec3(0.0, camera.x, -camera.y);
  vec3 ahead = normalize(aim - ro), right = normalize(vec3(ahead.z, 0.0, -ahead.x)), up = cross(ahead, right);
  vec3 rd = normalize(ahead * 1.45 + right * uv.x + up * uv.y);
  vec3 col = vec3(0.0);
  // The deck under it: dark, with the lamps' colour lying on it.
  float t = -ro.y / min(rd.y, -0.001);
  vec3 p = ro + rd * t;
  float r = length(p.xz), an = atan(p.z, p.x);
  // A record is never quite flat.
  float lift = sin(an * 2.0 - spin) * 0.012 * warp * r;
  vec3 v = -rd;
  float px = t / (min(res.x, res.y) * 1.45) / max(0.15, -rd.y);
  vec3 lampA = vec3(-1.7, 1.25, 1.5), lampB = vec3(1.9, 1.0, 1.2), lampC = vec3(0.2, 1.9, -1.6);
  vec3 hueA = a * (2.2 + kick * 1.6 + impact * 3.0), hueB = b * (1.9 + snare * 1.2 + impact * 3.0), hueC = vec3(0.9, 0.95, 1.0) * (0.55 + hat * 0.5);
  if (rd.y > -0.02 || r > rim) {
    float d = max(0.0, r - rim);
    col = (c * 0.10 + a * 0.05) * exp(-d * 1.4) * (0.6 + loudness * 0.5) * smoothstep(0.0, 0.16, d) + c * 0.012;
    // The record's thin edge.
    col += (a + b) * 0.4 * smoothstep(px * 2.5, 0.0, d) * (0.4 + kick * 0.4);
  } else {
    vec3 tangent = normalize(vec3(-p.z, 0.0, p.x));
    vec3 out1 = vec3(p.x, 0.0, p.z) / r;
    vec3 n = normalize(vec3(0.0, 1.0, 0.0) + tangent * cos(an * 2.0 - spin) * 0.024 * warp);
    tangent = normalize(tangent - n * dot(tangent, n));
    if (r > label1) {
      // Where in the track this groove is: from the rim in.
      float along = (lead - r) / (lead - run);
      bool isCut = along > 0.0 && along < 1.0;
      vec4 press1 = texture2D(cut, vec2(clamp(along, 0.001, 0.999), 0.5));
      float loud1 = isCut ? press1.a : 0.0;
      float turning = an - spin;
      // The groove itself, as fine as can be seen from here: its pitch, and the sound in its walls.
      float fine = 0.0, pitch = 420.0;
      float seen = smoothstep(0.55, 0.15, px * pitch);
      float wobble = (noise(vec2(turning * 60.0, r * 90.0)) - 0.5) * loud1 * 1.3;
      if (seen > 0.0) fine = sin((r * pitch + wobble) * 6.283) * seen;
      float band1 = noise(vec2(r * 640.0, 3.0)) * 0.5 + noise(vec2(r * 150.0, 9.0)) * 0.5;
      float beats = noise(vec2(r * 210.0, turning * 5.0)) * 0.6 + noise(vec2(r * 60.0 + 4.0, turning * 14.0)) * 0.4;
      float gloss = shine * (isCut ? 0.25 + loud1 * 1.7 : 0.18) * (0.45 + 0.8 * band1) * (0.55 + 0.9 * beats) * (1.0 + fine * 0.8);
      if (!isCut || loud1 < 0.01) gloss = 0.10 * shine;
      vec3 bent = normalize(tangent + out1 * fine * 0.06 + n * wobble * 0.05);
      float tight = isCut ? mix(90.0, 38.0, loud1) : 260.0;
      vec3 sheen = lampAt(p, v, bent, lampA, hueA, tight, gloss) + lampAt(p, v, bent, lampB, hueB, tight, gloss) + lampAt(p, v, bent, lampC, hueC, tight * 1.6, gloss);
      col = vec3(0.006) + sheen;
      // What has been heard keeps its section's colour.
      float played = smoothstep(px * 2.0, -px * 2.0, along - heard1) * (isCut ? 1.0 : 0.0);
      col += press1.rgb * played * (0.035 + loud1 * 0.11) * (0.5 + band1) * (0.7 + fine * 0.5 + loudness * 0.4);
      // The needle: in this groove, at one place on it, and the groove hot behind it.
      float at1 = lead - heard1 * (lead - run);
      vec3 needle = vec3(cos(-0.72) * at1, 0.0, sin(-0.72) * at1);
      float behind = mod(an + 0.72, 6.2832) / 6.2832;
      float shake = wave(fract(behind * 3.0)) * 0.030 * exp(-behind * 7.0) + (past(0.08, behind * 46.0) - 0.4) * 0.016;
      float off = abs(r - at1 - shake * smoothstep(0.0, 0.02, behind));
      float hot = exp(-behind * 2.6);
      vec3 amber = vec3(1.0, 0.55, 0.12);
      float wide = max(0.0022, px * 0.9);
      col += mix(press1.rgb * 1.2 + 0.1, amber, smoothstep(0.25, 0.9, hot)) * exp(-off * off / (wide * wide)) * hot * heat * (0.8 + loudness * 1.4 + kick * 1.8);
      col += amber * exp(-off * 30.0) * hot * 0.10 * heat * (0.5 + kick);
      vec3 toNeedle = p - needle;
      float near = dot(toNeedle, toNeedle);
      col += amber * heat * (0.00035 / (near + 0.00012)) * (0.7 + loudness * 0.8 + kick * 1.2);
    } else {
      // The label, in the section's colours: a band, two rules and the hole.
      vec2 q = turn(-spin) * p.xz / label1;
      float s = length(q);
      vec3 paper = mix(a * 0.75 + 0.03, b * 0.7 + 0.03, step(0.0, q.y));
      paper = mix(paper, vec3(0.86, 0.80, 0.64), smoothstep(0.012, 0.0, abs(abs(q.y) - 0.0) - 0.075));
      paper = mix(paper, vec3(0.02), smoothstep(0.012, 0.0, abs(q.y) - 0.012) * step(0.24, abs(q.x)) * step(abs(q.x), 0.86));
      paper = mix(paper, vec3(0.86, 0.80, 0.64), smoothstep(0.008, 0.0, abs(s - 0.92)) + smoothstep(0.006, 0.0, abs(s - 0.34)));
      paper *= smoothstep(0.055, 0.075, s);
      vec3 l = normalize(lampC - p);
      float day = 0.18 + 0.35 * sat(dot(n, l)) + 0.25 * loudness * 0.6 + kick * 0.12;
      col = paper * day + (hueA * pow(sat(dot(reflect(rd, n), normalize(lampA - p))), 60.0) + hueB * pow(sat(dot(reflect(rd, n), normalize(lampB - p))), 60.0)) * 0.12;
      col *= 0.35 + 0.65 * smoothstep(1.0, 0.965, s);
    }
  }
  gl_FragColor = vec4(col, 1.0);
}`;

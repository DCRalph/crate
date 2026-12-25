import { BlendMode, ClipOp, FilterMode, MipmapMode, PaintStyle, Skia, StrokeCap, StrokeJoin, TileMode, type SkCanvas, type SkFont, type SkPaint, type SkShader, type SkSurface } from "@shopify/react-native-skia";

import type { Shading } from "~/lib/visualisers/shader";

// A TV has no web view, so what the website draws on a canvas (the
// visualisers, Mix's waveforms) is drawn by the same code on this: enough of a
// `<canvas>` and its 2D context for those, over a Skia surface. What it leaves
// out isn't quietly ignored by TypeScript only because `asCanvas` says it is a
// canvas: something new in a scene may need adding here.

type Stop = [at: number, colour: string];
/** A gradient, made into a shader the first time something is filled with it. */
class Gradient {
  private stops: Stop[] = [];
  private made: SkShader | null = null;
  constructor(private make: (colours: Float32Array[], places: number[]) => SkShader) {}
  addColorStop(at: number, colour: string) {
    this.stops.push([at, colour]);
  }
  get shader() {
    return (this.made ??= this.make(
      this.stops.map(([, colour]) => colourOf(colour)),
      this.stops.map(([at]) => at),
    ));
  }
}

/** Colours read before, as scenes ask for a few hundred over and over. Emptied when it has grown. */
const colours = new Map<string, Float32Array>();
/** A CSS colour as red, green, blue and alpha, 0 to 1. The scenes' own way of writing them (`hsl(186 72% 52% / 0.4)`) is read here; Skia reads the rest. */
function colourOf(css: string): Float32Array {
  const known = colours.get(css);
  if (known) return known;
  if (colours.size > 4000) colours.clear();
  const hsl = /^hsl\(([\d.-]+) ([\d.]+)% ([\d.]+)% \/ ([\d.e-]+)\)$/.exec(css);
  let colour: Float32Array;
  if (hsl) {
    const [h, s, l, alpha] = [Number(hsl[1]), Number(hsl[2]) / 100, Number(hsl[3]) / 100, Number(hsl[4])];
    const a = s * Math.min(l, 1 - l);
    const channel = (n: number) => {
      const k = (n + h / 30) % 12;
      return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    colour = new Float32Array([channel(0), channel(8), channel(4), alpha]);
  } else colour = Skia.Color(css);
  colours.set(css, colour);
  return colour;
}

const blends: Record<string, BlendMode> = { "source-over": BlendMode.SrcOver, lighter: BlendMode.Plus, copy: BlendMode.Src };
const caps: Record<string, StrokeCap> = { butt: StrokeCap.Butt, round: StrokeCap.Round, square: StrokeCap.Square };
const joins: Record<string, StrokeJoin> = { miter: StrokeJoin.Miter, round: StrokeJoin.Round, bevel: StrokeJoin.Bevel };
const degrees = 180 / Math.PI;

const system = Skia.FontMgr.System();
const fonts = new Map<string, SkFont>();
/** The app's Jost in the weight and size a CSS font asks for, whatever family it names. */
function fontOf(css: string) {
  let font = fonts.get(css);
  if (!font) {
    const [, weight, size] = /(\d{3}) ([\d.]+)px/.exec(css) ?? [];
    font = Skia.Font(system.matchFamilyStyle("Jost", { weight: Number(weight ?? 400) }), Number(size ?? 14));
    fonts.set(css, font);
  }
  return font;
}

const plain = {
  fillStyle: "#000" as string | Gradient,
  strokeStyle: "#000" as string | Gradient,
  globalAlpha: 1,
  globalCompositeOperation: "source-over",
  lineWidth: 1,
  lineCap: "butt",
  lineJoin: "miter",
  filter: "none",
  font: "400 10px",
  textAlign: "start",
  textBaseline: "alphabetic",
  letterSpacing: "0px",
};
type State = typeof plain;

/** `brightness()` and `contrast()`, as the one matrix they come to. */
function matrixOf(filter: string) {
  const value = (name: string) => Number(new RegExp(`${name}\\(([\\d.]+)\\)`).exec(filter)?.[1] ?? 1);
  const contrast = value("contrast");
  const by = value("brightness") * contrast;
  const add = 0.5 * (1 - contrast);
  return [by, 0, 0, 0, add, 0, by, 0, 0, add, 0, 0, by, 0, add, 0, 0, 0, 1, 0];
}

class Context {
  // The state a 2D context has, spelled out so that each is a plain field.
  fillStyle = plain.fillStyle;
  strokeStyle = plain.strokeStyle;
  globalAlpha = plain.globalAlpha;
  globalCompositeOperation = plain.globalCompositeOperation;
  lineWidth = plain.lineWidth;
  lineCap = plain.lineCap;
  lineJoin = plain.lineJoin;
  filter = plain.filter;
  font = plain.font;
  textAlign = plain.textAlign;
  textBaseline = plain.textBaseline;
  letterSpacing = plain.letterSpacing;
  private dash: number[] = [];
  private saved: (State & { dash: number[] })[] = [];
  private path = Skia.PathBuilder.Make();
  /** Whether the path has a point to draw on from. */
  private isBegun = false;
  private paint: SkPaint = Skia.Paint();
  constructor(private element: Element) {
    this.paint.setAntiAlias(true);
  }
  private get g(): SkCanvas {
    return this.element.surface.getCanvas();
  }

  /** What the paint was last set to: scenes draw thousands of specks in a row alike, and each thing told to Skia takes time. */
  private set = { style: "" as string | Gradient, alpha: 1, blend: "" };
  private inked(style: string | Gradient) {
    const { paint, set } = this;
    const { globalAlpha: alpha, globalCompositeOperation: blend } = this;
    if (set.style === style && set.alpha === alpha && set.blend === blend) return paint;
    this.set = { style, alpha, blend };
    paint.setBlendMode(blends[blend] ?? BlendMode.SrcOver);
    if (style instanceof Gradient) {
      paint.setShader(style.shader);
      paint.setAlphaf(this.globalAlpha);
      return paint;
    }
    const [r, g, b, a] = colourOf(style);
    paint.setShader(null);
    paint.setColor(new Float32Array([r!, g!, b!, a! * this.globalAlpha]));
    return paint;
  }
  private isStroke = false;
  private get filling() {
    const paint = this.inked(this.fillStyle);
    if (this.isStroke) paint.setStyle(PaintStyle.Fill);
    this.isStroke = false;
    return paint;
  }

  save() {
    const { fillStyle, strokeStyle, globalAlpha, globalCompositeOperation, lineWidth, lineCap, lineJoin, filter, font, textAlign, textBaseline, letterSpacing, dash } = this;
    this.saved.push({ fillStyle, strokeStyle, globalAlpha, globalCompositeOperation, lineWidth, lineCap, lineJoin, filter, font, textAlign, textBaseline, letterSpacing, dash });
    this.g.save();
  }
  restore() {
    const state = this.saved.pop();
    if (!state) return;
    Object.assign(this, state);
    this.g.restore();
  }
  translate(x: number, y: number) {
    this.g.translate(x, y);
  }
  rotate(angle: number) {
    this.g.rotate(angle * degrees, 0, 0);
  }
  scale(x: number, y: number) {
    this.g.scale(x, y);
  }
  /** Only ever a plain scale from the top left, asked for before anything is drawn. */
  setTransform(x: number, _b: number, _c: number, y: number) {
    this.element.fresh();
    this.g.save();
    this.g.scale(x, y);
  }

  beginPath() {
    this.path.reset();
    this.isBegun = false;
  }
  moveTo(x: number, y: number) {
    this.path.moveTo(x, y);
    this.isBegun = true;
  }
  lineTo(x: number, y: number) {
    if (this.isBegun) this.path.lineTo(x, y);
    else this.moveTo(x, y);
  }
  closePath() {
    if (this.isBegun) this.path.close();
  }
  rect(x: number, y: number, width: number, height: number) {
    this.path.addRect({ x, y, width, height });
  }
  roundRect(x: number, y: number, width: number, height: number, r: number) {
    this.path.addRRect({ rect: { x, y, width, height }, rx: r, ry: r });
  }
  arc(x: number, y: number, r: number, from: number, to: number) {
    const oval = { x: x - r, y: y - r, width: r * 2, height: r * 2 };
    // Skia takes a whole turn for none at all.
    if (Math.abs(to - from) >= Math.PI * 2 - 1e-6) this.path.addArc(oval, from * degrees, 359.99);
    else this.path.arcToOval(oval, from * degrees, (to - from) * degrees, !this.isBegun);
    this.isBegun = true;
  }
  /** A whole ellipse, whatever the angles. */
  ellipse(x: number, y: number, rx: number, ry: number, turn: number) {
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    // Four curves, their handles this far along the box's sides.
    const k = 0.5523;
    const at = (px: number, py: number) => [x + px * rx * cos - py * ry * sin, y + px * rx * sin + py * ry * cos] as const;
    const curve = (a: readonly [number, number], b: readonly [number, number], c: readonly [number, number]) => this.path.cubicTo(a[0], a[1], b[0], b[1], c[0], c[1]);
    this.path.moveTo(...at(1, 0));
    curve(at(1, k), at(k, 1), at(0, 1));
    curve(at(-k, 1), at(-1, k), at(-1, 0));
    curve(at(-1, -k), at(-k, -1), at(0, -1));
    curve(at(k, -1), at(1, -k), at(1, 0));
    this.isBegun = true;
  }
  fill() {
    this.g.drawPath(this.path.build(), this.filling);
  }
  stroke() {
    const paint = this.inked(this.strokeStyle);
    if (!this.isStroke) paint.setStyle(PaintStyle.Stroke);
    this.isStroke = true;
    paint.setStrokeWidth(this.lineWidth);
    paint.setStrokeCap(caps[this.lineCap] ?? StrokeCap.Butt);
    paint.setStrokeJoin(joins[this.lineJoin] ?? StrokeJoin.Miter);
    if (this.dash.length) paint.setPathEffect(Skia.PathEffect.MakeDash(this.dash, 0));
    this.g.drawPath(this.path.build(), paint);
    if (this.dash.length) paint.setPathEffect(null);
  }
  clip() {
    this.g.clipPath(this.path.build(), ClipOp.Intersect, true);
  }
  setLineDash(dash: number[]) {
    this.dash = dash;
  }

  fillRect(x: number, y: number, width: number, height: number) {
    this.g.drawRect({ x, y, width, height }, this.filling);
  }
  clearRect(x: number, y: number, width: number, height: number) {
    const paint = this.filling;
    paint.setBlendMode(BlendMode.Clear);
    this.set.blend = "";
    this.g.drawRect({ x, y, width, height }, paint);
  }

  private get spacing() {
    // In ems: letters that far apart for the size.
    return this.letterSpacing.endsWith("em") ? parseFloat(this.letterSpacing) * (fontOf(this.font).getSize?.() ?? 0) : parseFloat(this.letterSpacing);
  }
  measureText(text: string) {
    return { width: widthOf(text, fontOf(this.font)) + this.spacing * text.length };
  }
  fillText(text: string, x: number, y: number) {
    const font = fontOf(this.font);
    const { spacing } = this;
    const paint = this.filling;
    const { ascent, descent } = font.getMetrics();
    const base = this.textBaseline === "top" ? y - ascent * 0.8 : this.textBaseline === "middle" ? y - (ascent + descent) / 2 : y;
    let left = this.textAlign === "right" ? x - this.measureText(text).width : this.textAlign === "center" ? x - this.measureText(text).width / 2 : x;
    if (!spacing) return void this.g.drawText(text, left, base, paint, font);
    for (const letter of text) {
      this.g.drawText(letter, left, base, paint, font);
      left += widthOf(letter, font) + spacing;
    }
  }

  createLinearGradient(x0: number, y0: number, x1: number, y1: number) {
    return new Gradient((colours, places) => Skia.Shader.MakeLinearGradient({ x: x0, y: y0 }, { x: x1, y: y1 }, colours, places, TileMode.Clamp));
  }
  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number) {
    return new Gradient((colours, places) => Skia.Shader.MakeTwoPointConicalGradient({ x: x0, y: y0 }, r0, { x: x1, y: y1 }, r1, colours, places, TileMode.Clamp));
  }
  drawImage(from: Element, x: number, y: number) {
    const picture = from.surface.makeImageSnapshot();
    const paint = this.inked("#fff");
    if (this.filter !== "none") paint.setColorFilter(Skia.ColorFilter.MakeMatrix(matrixOf(this.filter)));
    // Smoothed when drawn larger or turned, as a canvas does it.
    this.g.drawImageOptions(picture, x, y, FilterMode.Linear, MipmapMode.None, paint);
    if (this.filter !== "none") paint.setColorFilter(null);
    // Skia keeps it for as long as it needs it.
    picture.dispose();
  }
}

const widthOf = (text: string, font: SkFont) => font.getGlyphWidths(font.getGlyphIDs(text)).reduce((sum, width) => sum + width, 0);

/** The stand-in for a `<canvas>`. Setting its size empties it, as a canvas's does. */
class Element {
  private made: SkSurface | null = null;
  private wide = 1;
  private tall = 1;
  private context: Context | null = null;
  readonly ownerDocument = { createElement: () => new Element(), defaultView: null };

  get surface() {
    return (this.made ??= Skia.Surface.MakeOffscreen(Math.max(1, this.wide), Math.max(1, this.tall))!);
  }
  get width() {
    return this.wide;
  }
  set width(width: number) {
    this.resize(width, this.tall);
  }
  get height() {
    return this.tall;
  }
  set height(height: number) {
    this.resize(this.wide, height);
  }
  private resize(width: number, height: number) {
    [this.wide, this.tall] = [width, height];
    this.dispose();
  }
  /** Back to no transform and no clip. */
  fresh() {
    this.surface.getCanvas().restoreToCount(1);
  }
  dispose() {
    this.made?.dispose();
    this.made = null;
  }
  getContext(kind: string) {
    return kind === "2d" ? (this.context ??= new Context(this)) : null;
  }

  /** Runs a scene's WebGL shader as one of Skia's, which are written nearly alike. */
  shading(fragment: string): Shading {
    const source = fragment
      .replace(/precision \w+ float;/, "")
      .replace(/gl_FragCoord/g, "at")
      .replace("void main() {", "half4 main(vec2 fragCoord) {\n  vec2 at = vec2(fragCoord.x, res.y - fragCoord.y);")
      .replace(/gl_FragColor = (.*);/, "return half4($1);");
    const effect = Skia.RuntimeEffect.Make(source);
    if (!effect) throw new Error("shader");
    // Values go in one after another, in the order the shader names them.
    const names = Array.from({ length: effect.getUniformCount() }, (_, i) => effect.getUniformName(i));
    let size = [1, 1];
    const paint = Skia.Paint();
    return {
      resize: (width, height) => {
        size = [width, height];
      },
      draw: (values) => {
        paint.setShader(effect.makeShader(names.flatMap((name) => (name === "res" ? size : (values[name] ?? 0)))));
        this.surface.getCanvas().drawPaint(paint);
      },
      dispose: () => {},
    };
  }
}

/** Something to draw on as the website draws on a canvas, and the surface it ends up on. */
export function makeCanvas() {
  const element = new Element();
  return {
    // Says it is a whole canvas, where it is the parts of one that are used.
    canvas: element as unknown as HTMLCanvasElement,
    /** What has been drawn, sent to the GPU, as what another thread's Skia can show it from. */
    texture: () => {
      element.surface.flush();
      return element.surface.getNativeTextureUnstable();
    },
    dispose: () => element.dispose(),
  };
}

/**
 * The light covers throw, as in the iOS app (`mobile/modules/halo`). A cover
 * is blurred out past its own edges into a small picture, once, and its
 * strongest colour is found; lighting a page is then only showing a picture.
 * The blur is worked out here rather than with a CSS or canvas filter: a page
 * of live filters is slow to scroll, and Safari's canvas has none.
 */
export type Light = {
  /** The halo, as an address for an image. */
  halo: string;
  /** The cover's strongest colour as "r, g, b", or null when it has next to none. */
  colour: string | null;
};

/**
 * How a cover is lit where it is shown. Every length is a share of its width:
 * how soft the far light is, how far past the edges it starts, how soft the
 * light right beside the cover is, and the room round it for all of that.
 */
export const shapes = {
  tile: { blur: 0.123, grow: 0.05, near: 0.043, margin: 0.42 },
  page: { blur: 0.2, grow: 0.09, near: 0.06, margin: 0.68 },
  player: { blur: 0.094, grow: 0.044, near: 0.028, margin: 0.33 },
} as const;
export type Lighting = keyof typeof shapes;

/** Pixels across the cover in the picture that is made. Blurred, so few are needed. */
const side = 48;

/** The lights made lately, the oldest first, so a cover back on screen is lit at once. */
const made = new Map<string, Light | null>();
const keep = 300;

/**
 * The light of a cover, or of up to four laid out two by two (a folder's
 * tile). Null when a picture can't be read. The pictures must have loaded.
 */
export function lightOf(images: HTMLImageElement[], at: Lighting): Light | null {
  const key = [at, ...images.map((image) => image.src)].join(" ");
  const known = made.get(key);
  const light = known === undefined ? makeLight(images, at) : known;
  made.delete(key);
  made.set(key, light);
  for (const oldest of made.keys()) {
    if (made.size <= keep) break;
    made.delete(oldest);
  }
  return light;
}

const colours = new Map<string, string | null>();
/** Only the strongest colour in a picture, for a cover too small to have a halo. */
export function colourOf(image: HTMLImageElement): string | null {
  const known = colours.get(image.src);
  if (known !== undefined) return known;
  const pixels = draw([image], 24, 24, 0);
  const colour = pixels && strongest(pixels.data);
  colours.set(image.src, colour);
  return colour;
}

function makeLight(images: HTMLImageElement[], at: Lighting): Light | null {
  const { blur, grow, near, margin } = shapes[at];
  const room = Math.ceil(margin * side);
  const size = side + room * 2;
  const reach = Math.round(grow * side);
  const cover = draw(images, side, side, 0);
  const far = draw(images, size, side + reach * 2, room - reach);
  const close = draw(images, size, side, room);
  if (!cover || !far || !close) return null;

  const under = lit(far.data, size, blur * side, 1.7, 1.15, 0.62);
  const over = lit(close.data, size, near * side, 1.9, 0.95, 0.45);
  const out = new ImageData(size, size);
  for (let i = 0; i < out.data.length; i += 4) {
    const alpha = over[i + 3]! + under[i + 3]! * (1 - over[i + 3]!);
    if (!alpha) continue;
    for (let c = 0; c < 3; c++) out.data[i + c] = ((over[i + c]! + under[i + c]! * (1 - over[i + 3]!)) / alpha) * 255;
    out.data[i + 3] = alpha * 255;
  }
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  canvas.getContext("2d")?.putImageData(out, 0, 0);
  return { halo: canvas.toDataURL(), colour: strongest(cover.data) };
}

/** The pictures drawn `across` pixels wide at `from`, `from` in a clear square of `size`. */
function draw(images: HTMLImageElement[], size: number, across: number, from: number): ImageData | null {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  const each = images.length > 1 ? across / 2 : across;
  try {
    context.imageSmoothingQuality = "high";
    images.forEach((image, index) => context.drawImage(image, from + (index % 2) * each, from + Math.floor(index / 2) * each, each, each));
    return context.getImageData(0, 0, size, size);
  } catch {
    // Not a picture the page may read.
    return null;
  }
}

/** Blurred, more vivid, brighter or darker, and let through: premultiplied, from 0 to 1. */
function lit(pixels: Uint8ClampedArray, size: number, sigma: number, saturation: number, brightness: number, opacity: number) {
  const out = new Float32Array(pixels.length);
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3]! / 255;
    for (let c = 0; c < 3; c++) out[i + c] = (pixels[i + c]! / 255) * alpha;
    out[i + 3] = alpha;
  }
  // Three box blurs one after another are as good as a Gaussian.
  const radius = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
  const spare = new Float32Array(out.length);
  for (let pass = 0; pass < 3; pass++) {
    box(out, spare, size, radius, 4, size * 4);
    box(spare, out, size, radius, size * 4, 4);
  }
  for (let i = 0; i < out.length; i += 4) {
    const alpha = out[i + 3]!;
    const grey = out[i]! * 0.213 + out[i + 1]! * 0.715 + out[i + 2]! * 0.072;
    for (let c = 0; c < 3; c++) out[i + c] = Math.min(alpha, Math.max(0, (grey + (out[i + c]! - grey) * saturation) * brightness)) * opacity;
    out[i + 3] = alpha * opacity;
  }
  return out;
}

/** The average of each pixel and `radius` on either side of it along one direction. Nothing lies past the edges. */
function box(from: Float32Array, to: Float32Array, size: number, radius: number, step: number, line: number) {
  const width = radius * 2 + 1;
  for (let row = 0; row < size; row++) {
    for (let c = 0; c < 4; c++) {
      const start = row * line + c;
      let sum = 0;
      for (let i = 0; i < Math.min(radius, size); i++) sum += from[start + i * step]!;
      for (let i = 0; i < size; i++) {
        if (i + radius < size) sum += from[start + (i + radius) * step]!;
        if (i - radius - 1 >= 0) sum -= from[start + (i - radius - 1) * step]!;
        to[start + i * step] = sum / width;
      }
    }
  }
}

/**
 * The strongest colour in a picture: its pixels are sorted by hue, each
 * counting for how vivid and bright it is, and the winning hue's average is
 * made bright enough to be a light.
 */
export function strongest(pixels: Uint8ClampedArray): string | null {
  const hues = Array.from({ length: 24 }, () => ({ sum: [0, 0, 0] as [number, number, number], weight: 0 }));
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b] = [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!];
    const high = Math.max(r, g, b);
    const spread = high - Math.min(r, g, b);
    if (!spread) continue;
    const hue = high === r ? ((g - b) / spread + 6) % 6 : high === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
    const weight = ((spread / high) ** 2 * high) / 255;
    const bin = hues[Math.min(23, Math.floor(hue * 4))]!;
    bin.sum = [bin.sum[0] + r * weight, bin.sum[1] + g * weight, bin.sum[2] + b * weight];
    bin.weight += weight;
  }
  const best = hues.reduce((most, bin) => (bin.weight > most.weight ? bin : most));
  if (best.weight <= (pixels.length / 4) * 0.004) return null;
  const colour = best.sum.map((channel) => channel / best.weight);
  const lift = Math.min(3, Math.max(1, 190 / Math.max(1, ...colour)));
  const mean = ((colour[0]! + colour[1]! + colour[2]!) / 3) * lift;
  return colour.map((channel) => Math.round(Math.min(255, Math.max(0, mean + (channel * lift - mean) * 1.35)))).join(", ");
}

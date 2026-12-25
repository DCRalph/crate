import CoreImage
import ExpoModulesCore

/**
 The light a cover throws on the glass, drawn once into a small picture that
 the app then only has to stretch into place: the cover blurred out past its
 own edges, twice, so it is bright beside the cover and tails off a long way
 out. With it comes the strongest colour in the cover, for lighting the page.
 The JavaScript side is `src/lib/halo.ts`.
 */
public class HaloModule: Module {
  public func definition() -> ModuleDefinition {
    Name("Halo")

    AsyncFunction("make") { (cover: SharedRef<UIImage>, shape: HaloShape) throws -> Halo in
      guard let picture = square(cover.ref), let light = light(of: picture, shape: shape) else { throw HaloException() }
      return Halo(UIImage(cgImage: light), colour: strongest(in: picture))
    }

    Class(Halo.self) {
      Property("colour") { (halo: Halo) in halo.colour }
    }
  }
}

/** Every length is a share of the cover's width. */
struct HaloShape: Record {
  /** How soft the far light is. */
  @Field var blur: Double = 0.1
  /** How far past the cover's edges the far light starts. */
  @Field var grow: Double = 0.05
  /** How soft the light right beside the cover is. */
  @Field var near: Double = 0.04
  /** Room round the cover for all of it. */
  @Field var margin: Double = 0.4
}

final class Halo: SharedRef<UIImage> {
  /** The cover's strongest colour as "r, g, b", or nil when it has next to none. */
  let colour: String?

  init(_ image: UIImage, colour: String?) {
    self.colour = colour
    super.init(image)
  }

  // Lets expo-image show it.
  override var nativeRefType: String { "image" }

  override func getAdditionalMemoryPressure() -> Int {
    ref.cgImage.map { $0.bytesPerRow * $0.height } ?? 0
  }
}

final class HaloException: Exception, @unchecked Sendable {
  override var reason: String { "The cover could not be read" }
}

/** Pixels across the cover in the picture that is made. Blurred, so few are needed. */
private let side = 96
private let rgb = CGColorSpace(name: CGColorSpace.sRGB)!
/** Without colour management: the light is mixed in sRGB, as a browser's filters mix it. */
private let context = CIContext(options: [.workingColorSpace: NSNull(), .cacheIntermediates: false])

/** The middle of the cover, small and square. */
private func square(_ image: UIImage) -> CGImage? {
  guard let source = image.cgImage else { return nil }
  let short = min(source.width, source.height)
  let crop = CGRect(x: (source.width - short) / 2, y: (source.height - short) / 2, width: short, height: short)
  let info = CGImageAlphaInfo.premultipliedLast.rawValue
  guard let cropped = source.cropping(to: crop), let canvas = CGContext(data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4, space: rgb, bitmapInfo: info) else { return nil }
  canvas.interpolationQuality = .high
  canvas.draw(cropped, in: CGRect(x: 0, y: 0, width: side, height: side))
  return canvas.makeImage()
}

private func light(of cover: CGImage, shape: HaloShape) -> CGImage? {
  let size = Double(side)
  let source = CIImage(cgImage: cover)

  func layer(grow: Double, blur: Double, saturation: Double, brightness: Double, opacity: Double) -> CIImage {
    let scale = 1 + grow * 2
    return source
      .transformed(by: CGAffineTransform(translationX: -grow * size, y: -grow * size).scaledBy(x: scale, y: scale))
      .applyingGaussianBlur(sigma: blur * size)
      .applyingFilter("CIColorControls", parameters: [kCIInputSaturationKey: saturation])
      .applyingFilter("CIColorMatrix", parameters: [
        "inputRVector": CIVector(x: brightness, y: 0, z: 0, w: 0),
        "inputGVector": CIVector(x: 0, y: brightness, z: 0, w: 0),
        "inputBVector": CIVector(x: 0, y: 0, z: brightness, w: 0),
        "inputAVector": CIVector(x: 0, y: 0, z: 0, w: opacity),
      ])
      .applyingFilter("CIColorClamp")
  }

  let far = layer(grow: shape.grow, blur: shape.blur, saturation: 1.7, brightness: 1.15, opacity: 0.62)
  let near = layer(grow: 0, blur: shape.near, saturation: 1.9, brightness: 0.95, opacity: 0.45)
  let all = CGRect(x: 0, y: 0, width: size, height: size).insetBy(dx: -shape.margin * size, dy: -shape.margin * size).integral
  return context.createCGImage(near.composited(over: far), from: all, format: .RGBA8, colorSpace: rgb)
}

/**
 The strongest colour in the cover: its pixels are sorted by hue, each counting
 for how vivid and bright it is, and the winning hue's average is made bright
 enough to be a light.
 */
private func strongest(in cover: CGImage) -> String? {
  guard let data = cover.dataProvider?.data, let bytes = CFDataGetBytePtr(data) else { return nil }
  var hues = [SIMD4<Double>](repeating: .zero, count: 24)
  for y in 0..<cover.height {
    for x in 0..<cover.width {
      let at = y * cover.bytesPerRow + x * 4
      let (r, g, b) = (Double(bytes[at]), Double(bytes[at + 1]), Double(bytes[at + 2]))
      let (high, low) = (max(r, g, b), min(r, g, b))
      guard high > low else { continue }
      let spread = high - low
      let hue = high == r ? ((g - b) / spread + 6).truncatingRemainder(dividingBy: 6) : high == g ? (b - r) / spread + 2 : (r - g) / spread + 4
      let weight = (spread / high) * (spread / high) * high / 255
      hues[min(23, Int(hue * 4))] += SIMD4(r, g, b, 1) * weight
    }
  }
  guard let best = hues.max(by: { $0.w < $1.w }), best.w > Double(cover.width * cover.height) * 0.004 else { return nil }
  let colour = [best.x, best.y, best.z].map { $0 / best.w }
  let lift = min(3, max(1, 190 / max(1, colour.max()!)))
  let mean = colour.reduce(0, +) / 3 * lift
  return colour.map { String(Int(min(255, max(0, mean + ($0 * lift - mean) * 1.35)).rounded())) }.joined(separator: ", ")
}

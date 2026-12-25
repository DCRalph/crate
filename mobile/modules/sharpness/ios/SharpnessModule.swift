import ExpoModulesCore

/**
 The TV app is laid out small and drawn bigger with a transform
 (`src/lib/layout.tv.ts`), which would stretch text and icons made for the
 smaller size. This has the views that draw them do so with that many times
 the pixels, so each is made at the size it is seen at.
 */
public class SharpnessModule: Module {
  public func definition() -> ModuleDefinition {
    Name("Sharpness")

    // To be called once, before anything is on the screen.
    AsyncFunction("scale") { (by: Double) in
      let scale = UIScreen.main.scale * by
      // React Native's text, and react-native-svg's drawings.
      ["RCTParagraphTextView", "RNSVGSvgView"].compactMap(NSClassFromString).forEach { draw($0, at: scale) }
      // The images React Native makes of rounded borders and outlines. They are stretched from their middles, which a part of a pixel would spoil.
      makeImages(at: scale.rounded(.up))
    }.runOnQueue(.main)
  }
}

/** UIKit gives a view its screen's scale as it joins the window, so ours is set straight after. */
private func draw(_ view: AnyClass, at scale: CGFloat) {
  let selector = #selector(UIView.didMoveToWindow)
  guard let method = class_getInstanceMethod(view, selector) else { return }
  typealias Joined = @convention(c) (UIView, Selector) -> Void
  let original = unsafeBitCast(method_getImplementation(method), to: Joined.self)
  let joined: @convention(block) (UIView) -> Void = { view in
    original(view, selector)
    guard view.window != nil else { return }
    view.contentScaleFactor = scale
    view.setNeedsDisplay()
  }
  class_replaceMethod(view, selector, imp_implementationWithBlock(joined), method_getTypeEncoding(method))
}

/** Whoever asks UIKit for its usual kind of picture gets one this fine. */
private func makeImages(at scale: CGFloat) {
  let selector = NSSelectorFromString("defaultFormat")
  guard let method = class_getClassMethod(UIGraphicsImageRendererFormat.self, selector) else { return }
  typealias Default = @convention(c) (AnyObject, Selector) -> UIGraphicsImageRendererFormat
  let original = unsafeBitCast(method_getImplementation(method), to: Default.self)
  let made: @convention(block) (AnyObject) -> UIGraphicsImageRendererFormat = { kind in
    let format = original(kind, selector)
    format.scale = scale
    return format
  }
  method_setImplementation(method, imp_implementationWithBlock(made))
}

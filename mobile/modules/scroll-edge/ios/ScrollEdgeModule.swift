import ExpoModulesCore
import UIKit

/**
 A page going softly out of focus as it scrolls up under a bar, the system's
 way. It needs to know which scroller is under which bar, and each view here
 says so for what scrolls beside it. From iOS 26; before that they do
 nothing.
 */
public class ScrollEdgeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ScrollEdge")

    View(OwnBarView.self) {}

    View(SystemBarView.self) {
      Prop("isFocused") { (view, isFocused: Bool) in
        view.isFocusedPage = isFocused
        view.setNeedsLayout()
      }
    }
  }
}

/// Holds a bar the app draws itself. The page blurs behind whatever is in it, each side of it where two scroll side by side.
final class OwnBarView: ExpoView {
  override func layoutSubviews() {
    super.layoutSubviews()
    guard #available(iOS 26.0, *), window != nil else { return }
    let found = softScrollers(beside: self)
    let edges = interactions.compactMap { $0 as? UIScrollEdgeElementContainerInteraction }
    guard edges.map(\.scrollView) != found else { return }
    edges.forEach(removeInteraction)
    for scroller in found {
      let edge = UIScrollEdgeElementContainerInteraction()
      edge.edge = .top
      edge.scrollView = scroller
      addInteraction(edge)
    }
  }
}

/// Put in a page under the system's navigation bar. The bar finds the scroller of a page pushed on the stack by itself, but not one in a tab, a page within that page.
final class SystemBarView: ExpoView {
  var isFocusedPage = false

  override func layoutSubviews() {
    super.layoutSubviews()
    guard #available(iOS 26.0, *), isFocusedPage, window != nil, let scroller = softScrollers(beside: self).first else { return }
    var responder: UIResponder? = self
    while let next = responder, !((next as? UIViewController)?.parent is UINavigationController) { responder = next.next }
    (responder as? UIViewController)?.setContentScrollView(scroller, for: .top)
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    setNeedsLayout()
  }
}

/// The scrollers beside a view, or in what is, with their top edges made soft.
@available(iOS 26.0, *)
@MainActor private func softScrollers(beside view: UIView) -> [UIScrollView] {
  func all(in parent: UIView) -> [UIScrollView] {
    parent.subviews.filter { $0 !== view }.flatMap { child in (child as? UIScrollView).map { [$0] } ?? all(in: child) }
  }
  let scrollers = view.superview.map(all) ?? []
  scrollers.forEach { $0.topEdgeEffect.style = .soft }
  return scrollers
}

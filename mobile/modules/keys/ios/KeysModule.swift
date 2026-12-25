import ExpoModulesCore
import UIKit

/**
 A keyboard on an iPad. Shortcuts are in the system's own menus, so holding ⌘
 lists them, and the menu bar has them where there is one. Keys pressed alone
 come here only when nothing else wants them. What a key does is decided in
 JavaScript (`src/lib/keys.ts`); this only says which it was.

 The app delegate hands both over (`plugins/with-keys.js`): it is the only
 place iOS asks for menus, and the last a key press comes to.
 */
public class KeysModule: Module {
  public func definition() -> ModuleDefinition {
    Name("Keys")

    Events("onKey")

    OnCreate {
      Keys.pressed = { [weak self] key in self?.sendEvent("onKey", ["key": key]) }
    }

    OnDestroy {
      Keys.pressed = nil
    }
  }
}

public enum Keys {
  fileprivate static var pressed: ((String) -> Void)?

  private struct Shortcut {
    let title: String
    let sign: String
    let input: String
    let key: String
    var modifiers: UIKeyModifierFlags = .command
  }

  private static let playback = [
    Shortcut(title: "Play or Pause", sign: "playpause", input: "p", key: "toggle"),
    Shortcut(title: "Next", sign: "forward.end", input: UIKeyCommand.inputRightArrow, key: "next"),
    Shortcut(title: "Previous", sign: "backward.end", input: UIKeyCommand.inputLeftArrow, key: "previous"),
    Shortcut(title: "Now Playing", sign: "music.note", input: "n", key: "playing", modifiers: [.command, .shift]),
    Shortcut(title: "Mix", sign: "slider.vertical.3", input: "m", key: "mix", modifiers: [.command, .shift]),
    Shortcut(title: "Show or Hide the Queue", sign: "sidebar.right", input: "u", key: "queue"),
  ]
  private static let go = [
    Shortcut(title: "Home", sign: "house", input: "1", key: "home"),
    Shortcut(title: "Albums", sign: "opticaldisc", input: "2", key: "albums"),
    Shortcut(title: "Playlists", sign: "music.note.list", input: "3", key: "playlists"),
    Shortcut(title: "Downloads", sign: "arrow.down.to.line", input: "4", key: "downloads"),
    Shortcut(title: "Search", sign: "magnifyingglass", input: "f", key: "search"),
    Shortcut(title: "Back", sign: "chevron.left", input: "[", key: "back"),
  ]

  /// In the place the system has for it: its ⌘, in a menu of ours would clash with that one, and iOS leaves out a whole menu that clashes.
  private static let settings = Shortcut(title: "Settings", sign: "gearshape", input: ",", key: "settings")

  /// Adds the app's menus, for the action `run` on the app delegate, which hands what was chosen to `chosen`.
  public static func build(_ builder: UIMenuBuilder, run: Selector) {
    guard builder.system == .main else { return }
    // Text styles, and a Find that would take Search's keys.
    for unused in [UIMenu.Identifier.format, .find] { builder.remove(menu: unused) }
    func command(_ shortcut: Shortcut) -> UIKeyCommand {
      UIKeyCommand(title: shortcut.title, image: UIImage(systemName: shortcut.sign), action: run, input: shortcut.input, modifierFlags: shortcut.modifiers, propertyList: shortcut.key)
    }
    builder.replace(menu: .preferences, with: UIMenu(identifier: .preferences, options: .displayInline, children: [command(settings)]))
    builder.insertSibling(UIMenu(title: "Go", children: go.map(command)), afterMenu: .view)
    builder.insertSibling(UIMenu(title: "Playback", children: playback.map(command)), afterMenu: .view)
  }

  public static func chosen(_ command: UICommand) {
    if let key = command.propertyList as? String { pressed?(key) }
  }

  /// Takes keys pressed by themselves: a selection ("B3"), and Space, Enter, Delete and Escape. False when they weren't for the app: something is being typed, or a shortcut's keys are down.
  public static func take(_ presses: Set<UIPress>) -> Bool {
    guard pressed != nil, !isTyping else { return false }
    let keys = presses.compactMap { press -> String? in
      guard let key = press.key, key.modifierFlags.isDisjoint(with: [.command, .control, .alternate]) else { return nil }
      switch key.keyCode {
      case .keyboardSpacebar: return "toggle"
      case .keyboardReturnOrEnter, .keypadEnter: return "enter"
      case .keyboardDeleteOrBackspace: return "delete"
      case .keyboardEscape: return "escape"
      default:
        let typed = key.charactersIgnoringModifiers
        return typed.count == 1 && typed.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber) } ? typed.uppercased() : nil
      }
    }
    for key in keys { pressed?(key) }
    return !keys.isEmpty
  }

  fileprivate static weak var first: UIResponder?
  /// Whether a field has the keyboard.
  private static var isTyping: Bool {
    first = nil
    UIApplication.shared.sendAction(#selector(UIResponder.crateIsFirst), to: nil, from: nil, for: nil)
    return first is UITextInput
  }
}

private extension UIResponder {
  /// Sent to nobody in particular, which is whoever has the keyboard.
  @objc func crateIsFirst() { Keys.first = self }
}

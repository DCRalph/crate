const { withAppDelegate } = require("@expo/config-plugins");

/**
 * A keyboard's shortcuts and typed selections (`modules/keys`). The app
 * delegate is where iOS asks for an app's menus, and the last place a key
 * press comes to that nothing else took, so it hands both to the module.
 *
 * Listed before `with-scene-lifecycle` in `app.config.ts`, and so written
 * after it.
 */
module.exports = (config) =>
  withAppDelegate(config, (config) => {
    const contents = config.modResults.contents;
    if (contents.includes("import Keys")) return config;
    const start = /class AppDelegate: [^{]*\{\n/;
    if (!start.test(contents) || !contents.includes("import React\n")) throw new Error("with-keys: AppDelegate.swift is not the shape this plugin adds to.");
    config.modResults.contents = contents.replace("import React\n", "import React\ninternal import Keys\n").replace(start, (line) => line + HANDOVER);
    return config;
  });

const HANDOVER = `  // Menus and keys: see \`plugins/with-keys.js\`.
  public override func buildMenu(with builder: UIMenuBuilder) {
    super.buildMenu(with: builder)
    Keys.build(builder, run: #selector(runShortcut(_:)))
  }

  @objc func runShortcut(_ command: UICommand) {
    Keys.chosen(command)
  }

  public override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    if !Keys.take(presses) { super.pressesBegan(presses, with: event) }
  }

`;

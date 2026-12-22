// What each distribution starts with. The rest follows from the imports, so a
// new module needs no change here.
import { existsSync } from "node:fs";
import { follow } from "./files.mjs";

// Loads without a fixed name in the code, and the files behind them.
const known = {
  // The selected installation supplies these two.
  "packaging/entry.mjs": ["packaging/desktop.mjs", "packaging/launcher.mjs"],
  "sync-game.mjs": ["src/script_orchard.gd", "src/storyboard.gd"],
  // Dictionaries are npm packages in package.json.
  "server/spelling.ts": [],
};

// Without this file, updates are not signed. See CONTRIBUTING.md.
const key = ["packaging/update-key.pub"].filter((name) => existsSync(name));

/** The portable Desktop Bridge, without the built editor in dist/. */
export const bridge = () =>
  follow(
    [
      "packaging/entry.mjs",
      "packaging/tray.py",
      "package.json",
      "LICENSE",
      ...key,
    ],
    known,
  );
/** Desktop's own window code, placed in resources/app. */
export const desktopApp = () =>
  follow(
    [
      "packaging/standalone/main.cjs",
      // unlock.html loads its script with a tag.
      "packaging/standalone/unlock.js",
      ...key,
    ],
    known,
  );
/** Programs that Desktop runs with its own Node.js, in resources/workspace. */
export const desktopWorkspace = () =>
  follow(
    [
      "server/main.ts",
      "packaging/standalone/verify.mjs",
      "packaging/standalone/archive.mjs",
      "packaging/standalone/icon.ico",
      "server/icon-512.png",
    ],
    known,
  );
/** The self-hosted server and its maintenance command. */
export const server = () =>
  follow(["server/main.ts", "server/database.ts"], known, [
    // Only Desktop asks for its own service.
    "packaging/standalone/service.mjs",
  ]);

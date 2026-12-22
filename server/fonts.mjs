// Copies the fonts for PDF files, and their licences, to release/fonts. Part of
// the build: production has no font packages.
import { copyFileSync, mkdirSync, rmSync, statSync } from "node:fs";
import { builtName, fontFiles } from "./export/fonts.ts";

const out = "release/fonts/";
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
let size = 0;
for (const [name, { pack, path }] of Object.entries(fontFiles)) {
  const from = "node_modules/" + pack + "/";
  copyFileSync(from + path, out + builtName(name));
  size += statSync(from + path).size;
  copyFileSync(
    from + "LICENSE_FONT",
    out + pack.split("/")[1] + "-license.txt",
  );
}
console.log("Prepared fonts, " + Math.round(size / 1e6) + " MB.");

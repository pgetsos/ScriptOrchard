// Copies the files of source-files.json, and nothing else, to a new folder:
// node ci/listed.mjs <folder>. The image is built from that copy, so a private
// note or a backup that lies between the source files never gets into it.
import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const [target] = process.argv.slice(2);
if (!target) throw Error("Name the folder to copy to.");
const files = JSON.parse(readFileSync("source-files.json", "utf8"));
for (const file of files) {
  if (!existsSync(file))
    throw Error(file + " is missing. Run npm run files, then build again.");
  const to = join(target, file);
  mkdirSync(dirname(to), { recursive: true });
  cpSync(file, to);
}
console.log("Copied " + files.length + " files.");

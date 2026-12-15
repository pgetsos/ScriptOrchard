import { mkdir, readFile, realpath, lstat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { godotDirectory } from "./sync-game.mjs";
const root = await godotDirectory(process.argv[2]);
let dir = root;
for (const folder of ["addons", "script_orchard"]) {
  dir = join(dir, folder);
  await mkdir(dir, { recursive: true });
  if ((await realpath(dir)) !== dir) throw Error("Use regular directories");
}
for (const name of [
  "script_orchard.gd",
  "storyboard.gd",
  "adapter.gd",
  "player.gd",
  "plugin.gd",
  "plugin.cfg",
  "SCRIPT_ORCHARD-LICENSE.txt",
]) {
  const data = await readFile(
    new URL(
      name === "SCRIPT_ORCHARD-LICENSE.txt" ? "./LICENSE" : "./src/" + name,
      import.meta.url,
    ),
  );
  const dest = join(dir, name);
  try {
    await writeFile(dest, data, { flag: "wx" });
  } catch (e) {
    if (
      e.code !== "EEXIST" ||
      !(await lstat(dest)).isFile() ||
      !(await readFile(dest)).equals(data)
    )
      throw Error("Review existing file " + dest + " before installing");
  }
}
console.log("Script Orchard installed", dir);

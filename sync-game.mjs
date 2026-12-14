import {
  mkdir,
  readFile,
  writeFile,
  rename,
  realpath,
  lstat,
} from "node:fs/promises";
import { resolve, join } from "node:path";
import { randomUUID } from "node:crypto";
export async function godotDirectory(
  explicit = process.env.SCRIPT_ORCHARD_GODOT_DIR,
) {
  const setting =
    explicit ??
    (await readFile("private/godot-path.txt", "utf8").catch((e) => {
      if (e.code !== "ENOENT") throw e;
      return "";
    }));
  if (!setting.trim())
    throw Error(
      "Choose a project directory or configure SCRIPT_ORCHARD_GODOT_DIR.",
    );
  const root = await realpath(resolve(setting.trim()));
  if (!(await lstat(join(root, "project.godot"))).isFile())
    throw Error("Missing Godot project");
  return root;
}
export async function syncGame(project, rev) {
  const root = await godotDirectory();
  const dir = join(root, "script_orchard_generated");
  await mkdir(dir, { recursive: true });
  if ((await realpath(dir)) !== dir) throw Error("Use a regular folder");
  const files = {
    "SCRIPT_ORCHARD-LICENSE.txt": await readFile(
      new URL("./LICENSE", import.meta.url),
      "utf8",
    ),
    "script_orchard.gd": await readFile(
      new URL("./src/script_orchard.gd", import.meta.url),
      "utf8",
    ),
    "game.json": JSON.stringify(
      { version: 1, project: project.title, revision: rev, ...project.game },
      null,
      2,
    ),
  };
  for (const [name, body] of Object.entries(files)) {
    const path = join(dir, name),
      temp = path + "." + randomUUID();
    await writeFile(temp, body, { flag: "wx" });
    await rename(temp, path);
  }
  return {
    path: "res://script_orchard_generated/game.json",
    count: project.game.lines.length,
  };
}

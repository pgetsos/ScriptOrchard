import { createHash } from "node:crypto";
import { unlink } from "node:fs/promises";
import { parseBook } from "./server/storyboard.ts";
import { withVoiceFiles, readInline } from "./server/voice.ts";
import { entryIssues } from "./server/game.ts";
import {
  mkdir,
  readFile,
  readdir,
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
// Godot rejects the whole story when start names repeat. Refuse before
// replacing a working game.json and say which names to fix.
export function checkGame(game) {
  const issues = entryIssues(game);
  if (issues.length)
    throw Object.assign(
      Error(
        "Not synced. " +
          issues.map((x) => x.message).join(" ") +
          " Fix the start names in Dialogue and try again.",
      ),
      { code: "GAME_INVALID" },
    );
}
/**
 * Writes game.json, the runtime and recordings into the Godot project.
 * `read` fetches stored media (recordings are referenced as media:<id>).
 */
export async function syncGame(project, rev, read) {
  checkGame(project.game);
  const root = await godotDirectory();
  const dir = join(root, "script_orchard_generated");
  await mkdir(dir, { recursive: true });
  if ((await realpath(dir)) !== dir) throw Error("Use a regular folder");
  const voice = await withVoiceFiles(project.game, readInline(read));
  const vo = join(dir, "vo");
  if (Object.keys(voice.files).length) {
    await mkdir(vo, { recursive: true });
    if ((await realpath(vo)) !== vo) throw Error("Use a regular folder");
  }
  const files = {
    "SCRIPT_ORCHARD-LICENSE.txt": await readFile(
      new URL("./LICENSE", import.meta.url),
      "utf8",
    ),
    "storyboard.gd": await readFile(
      new URL("./src/storyboard.gd", import.meta.url),
      "utf8",
    ),
    "script_orchard.gd": await readFile(
      new URL("./src/script_orchard.gd", import.meta.url),
      "utf8",
    ),
    "game.json": JSON.stringify(
      { version: 1, project: project.title, revision: rev, ...voice.game },
      null,
      2,
    ),
    ...voice.files,
  };
  for (const [name, body] of Object.entries(files)) {
    const path = join(dir, name),
      temp = path + "." + randomUUID();
    await writeFile(temp, body, { flag: "wx" });
    await rename(temp, path);
  }
  // Remove recordings this export no longer refers to. Only generated names
  // inside the generated vo folder are ever deleted.
  const current = new Set(Object.keys(voice.files).map((p) => p.slice(3)));
  for (const name of await readdir(vo).catch(() => []))
    if (
      /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.(wav|ogg|mp3)$/.test(name) &&
      !current.has(name)
    )
      await unlink(join(vo, name)).catch(() => {});
  return {
    path: "res://script_orchard_generated/game.json",
    count: project.game.lines.length,
    recordings: current.size,
    missing: voice.missing.length,
  };
}

// A single owner-controlled exchange. Never accept a path from the browser.
const digest = (body) => createHash("sha256").update(body).digest("hex");
const maxBook = 32 * 1024 * 1024;
async function readCurrent(path) {
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.size > maxBook)
      throw Error("Invalid storyboard");
    const body = await readFile(path, "utf8");
    return { book: parseBook(body), token: digest(body), body };
  } catch (e) {
    if (e.code === "ENOENT") return { book: null, token: "", body: "" };
    throw e;
  }
}
export async function exchangeStoryboard(change) {
  const dir = join(await godotDirectory(), "script_orchard_generated");
  await mkdir(dir, { recursive: true });
  if ((await realpath(dir)) !== dir) throw Error("Use a regular folder");
  const file = join(dir, "storyboard.json"),
    lock = file + ".lock";
  if (!change) {
    const { book, token } = await readCurrent(file);
    return { book, token };
  }
  const body = JSON.stringify(change.book, null, 2);
  if (!body || Buffer.byteLength(body) > maxBook) throw Error("Invalid size");
  parseBook(body);
  await writeFile(lock, "", { flag: "wx" });
  const temp = file + "." + randomUUID();
  try {
    const prior = await readCurrent(file);
    if (prior.token !== change.token) return { conflict: true };
    await writeFile(temp, body, { flag: "wx" });
    if (prior.body) {
      const backup = temp + ".bak";
      await writeFile(backup, prior.body, { flag: "wx" });
      await rename(backup, file + ".previous");
    }
    if ((await readCurrent(file)).token !== prior.token)
      return { conflict: true };
    await rename(temp, file);
    return { token: digest(body) };
  } finally {
    await Promise.all(
      [temp, temp + ".bak", lock].map((p) => unlink(p).catch(() => {})),
    );
  }
}

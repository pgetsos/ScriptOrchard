import { createHash, randomUUID } from "node:crypto";
import {
  copyFile,
  link,
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises";
import { hostname } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { parseBook } from "./shared/storyboard.ts";
import {
  listProblems,
  readInline,
  recordingPath,
  withVoiceFiles,
} from "./shared/voice.ts";
import { entryIssues } from "./shared/game.ts";

const generated = "script_orchard_generated";
// The bridge shows messages with this code as they are.
const stop = (message) =>
  Object.assign(Error(message), { code: "GAME_INVALID" });
const digest = (body) => createHash("sha256").update(body).digest("hex");
const stats = (path) =>
  lstat(path).catch((e) => {
    if (e.code !== "ENOENT") throw e;
    return null;
  });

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
    throw stop(
      "Not synced. " +
        issues.map((x) => x.message).join(" ") +
        " Fix the start names in Dialogue and try again.",
    );
}

// Windows and macOS may report the folder in another letter case.
const same = (a, b) =>
  a === b ||
  (process.platform !== "linux" && a.toLowerCase() === b.toLowerCase());
/**
 * A folder of ours inside the project. A link or junction could lead outside
 * it, so writing or deleting through one is refused. False when absent.
 */
async function folder(root, name, create) {
  const path = join(root, name);
  if (create)
    await mkdir(path).catch((e) => {
      if (e.code !== "EEXIST") throw e;
    });
  const found = await stats(path);
  if (!found) return false;
  if (!found.isDirectory() || !same(await realpath(path), path))
    throw stop(
      name +
        " in the Godot project is a link, not a regular folder. Nothing was changed. Replace it with a regular folder and try again.",
    );
  return true;
}

// Godot can hold a file open for a moment while it imports it.
async function move(from, to) {
  for (let pause = 50; ; pause *= 2)
    try {
      return await rename(from, to);
    } catch (e) {
      if (!["EPERM", "EACCES", "EBUSY"].includes(e.code) || pause > 800)
        throw e;
      await wait(pause);
    }
}

const held = new Set();
/** A crash can leave the lock behind. Decide whether its owner still works. */
async function abandoned(path) {
  const [body, found] = await Promise.all([
    readFile(path, "utf8").catch(() => ""),
    stats(path),
  ]);
  if (!found) return { body, stale: true };
  let owner = {};
  try {
    owner = JSON.parse(body) || {};
  } catch {
    // Older versions left an empty file. Its age decides.
  }
  let minutes = 2;
  if (owner.host === hostname() && owner.pid > 0) {
    // A restarted container can give a new process the old number.
    if (owner.pid === process.pid && !held.has(owner.id))
      return { body, stale: true };
    try {
      process.kill(owner.pid, 0);
      minutes = 10;
    } catch (e) {
      if (e.code === "ESRCH") return { body, stale: true };
    }
  }
  const since = Number.isFinite(owner.time) ? owner.time : found.mtimeMs;
  return { body, stale: Math.abs(Date.now() - since) > minutes * 60000 };
}
/** Holds `path` until the returned function is called. */
async function lock(path) {
  const id = randomUUID();
  const mine = JSON.stringify({
    pid: process.pid,
    host: hostname(),
    time: Date.now(),
    id,
  });
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await writeFile(path, mine, { flag: "wx" });
      held.add(id);
      return async () => {
        held.delete(id);
        const body = await readFile(path, "utf8").catch(() => "");
        if (body === mine) await unlink(path).catch(() => {});
      };
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
    const { body, stale } = await abandoned(path);
    if (!stale) break;
    // Only one of several waiting programs can move the old lock away.
    const aside = path + "." + randomUUID();
    try {
      await rename(path, aside);
    } catch (e) {
      if (e.code === "ENOENT") continue;
      throw e;
    }
    // Another program may have replaced it in between. Then it is in use.
    const taken = await readFile(aside, "utf8").catch(() => "");
    if (taken !== body) {
      await link(aside, path).catch(() => {});
      await unlink(aside).catch(() => {});
      break;
    }
    await unlink(aside).catch(() => {});
  }
  throw stop(
    "Another sync with this Godot project is running. Wait for it to finish and try again.",
  );
}

const manifestName = ".sync-manifest.json";
/** The recordings earlier syncs wrote, with their checksums where known. */
async function written(dir) {
  const read = async (name, limit) => {
    const path = join(dir, name);
    const found = await stats(path);
    if (!found?.isFile() || found.size > limit) return {};
    try {
      return JSON.parse(await readFile(path, "utf8")) || {};
    } catch {
      return {};
    }
  };
  const files = new Map();
  // Before 0.13 only game.json says which recordings belong to the export.
  const game = await read("game.json", 256 * 1024 * 1024);
  for (const line of Array.isArray(game.lines) ? game.lines : [])
    for (const item of [line, ...Object.values(line?.takes || {})])
      if (recordingPath.test(item?.audio)) files.set(item.audio, "");
  const { recordings } = await read(manifestName, 64 * 1024 * 1024);
  for (const [name, sum] of Object.entries(recordings || {}))
    if (recordingPath.test(name)) files.set(name, String(sum));
  return files;
}

/**
 * Moves the prepared files into place. Files with the same content are left
 * alone, so Godot does not import them again. When one file cannot be
 * replaced, every earlier one is put back.
 */
async function swap(dir, stage, sums) {
  const done = [];
  try {
    for (const [name, sum] of Object.entries(sums)) {
      const to = join(dir, name),
        old = join(stage, "old", name);
      const found = await stats(to);
      if (found && !found.isFile())
        throw stop(
          generated +
            "/" +
            name +
            " is not a regular file. Remove it and try again.",
        );
      if (found) {
        const next = await stats(join(stage, "new", name));
        if (found.size === next.size && digest(await readFile(to)) === sum)
          continue;
        await link(to, old).catch(() => copyFile(to, old));
      }
      done.push({ to, old: found && old });
      await move(join(stage, "new", name), to);
    }
  } catch (e) {
    let lost = 0;
    for (const { to, old } of done.reverse())
      await (old ? move(old, to) : rm(to, { force: true })).catch(() => lost++);
    if (lost)
      throw Object.assign(
        stop(
          "Sync stopped and " +
            lost +
            " earlier files could not be put back. They are in " +
            generated +
            "/" +
            stage.slice(dir.length + 1) +
            "/old. Close programs that use the Godot project and sync again.",
        ),
        { keep: true },
      );
    throw e;
  }
}

/** Removes the working folders of syncs that were cut short long ago. */
async function tidy(dir, current) {
  for (const name of await readdir(dir)) {
    const path = join(dir, name);
    if (!/^\.sync-[0-9a-f-]{36}$/.test(name) || path === current) continue;
    const found = await stats(path);
    if (found?.isDirectory() && Date.now() - found.mtimeMs > 864e5)
      await rm(path, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Writes game.json, the runtime and recordings into the Godot project.
 * `read` fetches stored media (recordings are referenced as media:<id>).
 * Everything is fetched and checked in a separate folder first. If anything
 * is missing, the files of the last sync stay as they are.
 */
export async function syncGame(project, rev, read) {
  checkGame(project.game);
  const root = await godotDirectory();
  await folder(root, generated, true);
  const dir = join(root, generated);
  await folder(dir, "vo", false);
  const stage = join(dir, ".sync-" + randomUUID());
  let keep = false;
  try {
    for (const part of ["new", "old"])
      await mkdir(join(stage, part, "vo"), { recursive: true });
    const sums = {};
    const put = async (name, body) => {
      await writeFile(join(stage, "new", name), body, { flag: "wx" });
      sums[name] = digest(body);
    };
    const inline = readInline(read);
    const voice = await withVoiceFiles(
      project.game,
      // A connection can drop once in a long list of recordings.
      (value) => inline(value).catch(() => wait(300).then(() => inline(value))),
      put,
    );
    if (voice.unread.length)
      throw stop(
        "Not synced. " +
          (voice.unread.length === 1
            ? "A recording could not be read: "
            : voice.unread.length + " recordings could not be read: ") +
          listProblems(voice.unread) +
          ". The Godot project was not changed. Try again, or attach the missing takes in Production.",
      );
    const recordings = { ...sums };
    const local = (name) => readFile(new URL(name, import.meta.url), "utf8");
    await put("SCRIPT_ORCHARD-LICENSE.txt", await local("./LICENSE"));
    await put("storyboard.gd", await local("./src/storyboard.gd"));
    await put("script_orchard.gd", await local("./src/script_orchard.gd"));
    await put(
      "game.json",
      JSON.stringify(
        { version: 1, project: project.title, revision: rev, ...voice.game },
        null,
        2,
      ),
    );
    await put(manifestName, JSON.stringify({ version: 1, recordings }));
    const release = await lock(join(dir, "game.json.lock"));
    let kept = 0;
    try {
      const count = Object.keys(recordings).length;
      const hasVoice = await folder(dir, "vo", count > 0);
      const before = await written(dir);
      await swap(dir, stage, sums);
      // Remove recordings this export no longer refers to. Only files an
      // earlier sync wrote, and that nobody has changed since, are deleted.
      const current = new Set(
        Object.keys(recordings).map((name) => name.toLowerCase()),
      );
      for (const [name, sum] of hasVoice ? before : []) {
        if (current.has(name.toLowerCase())) continue;
        const path = join(dir, name);
        if (!(await stats(path))?.isFile()) continue;
        if (sum && digest(await readFile(path)) !== sum) kept++;
        else await unlink(path).catch(() => {});
      }
      await tidy(dir, stage);
    } finally {
      await release();
    }
    return {
      path: "res://" + generated + "/game.json",
      count: project.game.lines.length,
      recordings: Object.keys(recordings).length,
      // Stored in a format Godot cannot play, such as WebM.
      unplayable: voice.unplayable.slice(0, 200),
      unplayableCount: voice.unplayable.length,
      kept,
    };
  } catch (e) {
    keep = !!e.keep;
    throw e;
  } finally {
    if (!keep)
      await rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}

// A single owner-controlled exchange. Never accept a path from the browser.
const maxBook = 32 * 1024 * 1024;
async function readCurrent(path) {
  const stat = await stats(path);
  if (!stat) return { book: null, token: "", body: "" };
  if (!stat.isFile() || stat.size > maxBook) throw Error("Invalid storyboard");
  const body = await readFile(path, "utf8");
  return { book: parseBook(body), token: digest(body), body };
}
export async function exchangeStoryboard(change) {
  const root = await godotDirectory();
  await folder(root, generated, true);
  const file = join(root, generated, "storyboard.json");
  if (!change) {
    const { book, token } = await readCurrent(file);
    return { book, token };
  }
  const body = JSON.stringify(change.book, null, 2);
  if (!body || Buffer.byteLength(body) > maxBook) throw Error("Invalid size");
  parseBook(body);
  const release = await lock(file + ".lock");
  const temp = file + "." + randomUUID();
  try {
    const prior = await readCurrent(file);
    if (prior.token !== change.token) return { conflict: true };
    await writeFile(temp, body, { flag: "wx" });
    if (prior.body) {
      const backup = temp + ".bak";
      await writeFile(backup, prior.body, { flag: "wx" });
      await move(backup, file + ".previous");
    }
    if ((await readCurrent(file)).token !== prior.token)
      return { conflict: true };
    await move(temp, file);
    return { token: digest(body) };
  } finally {
    await Promise.all(
      [temp, temp + ".bak"].map((p) => unlink(p).catch(() => {})),
    );
    await release();
  }
}

import { DatabaseSync, backup } from "node:sqlite";
import { join, dirname } from "node:path";
import { mediaIds } from "./media.ts";
import {
  copyFileSync,
  mkdtempSync,
  rmSync,
  mkdirSync,
  existsSync,
  chmodSync,
  renameSync,
  unlinkSync,
} from "node:fs";
import { itemsWith, type MissingFiles } from "../shared/mediaItems.ts";
import type { Project } from "../shared/model.ts";
import { stored } from "../shared/schema.ts";
import { backupFiles } from "./backupFiles.ts";
import { log } from "./log.ts";
import { readStored } from "./revisions.ts";
import { settings } from "./settings.ts";
import { version, upgrades } from "./migrate.ts";
import type { openStore } from "./storage.ts";
export function verifyDatabase(db: DatabaseSync) {
  if (
    db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok" ||
    version(db) > upgrades.length
  )
    throw Error("Backup failed verification");
}
/**
 * Throws if a project can't be read. A picture or recording that is missing
 * must not cost the backup of everything else, so those are only returned.
 */
export function verifyContents(db: DatabaseSync) {
  verifyDatabase(db);
  const books = db.prepare("SELECT id FROM books").all();
  if (!books.length) throw Error("No projects in backup");
  return books.flatMap(({ id }) => {
    const row = readStored(db, String(id));
    if (!row) throw Error("Missing manuscript revision");
    return missingIn(db, String(id), stored.parse(row.project));
  });
}
function missingIn(
  db: DatabaseSync,
  book: string,
  project: Project,
): MissingFiles[] {
  const files = mediaIds(project);
  if (!files.size) return [];
  const media = db.prepare(
    "SELECT 1 FROM media WHERE book=? AND id=? AND length(body)>0",
  );
  const items = itemsWith(
    project,
    [...files].filter((id) => !media.get(book, id)),
  );
  return items.length
    ? [
        {
          book,
          title: project.title,
          count: items.length,
          items: items.slice(0, 20),
        },
      ]
    : [];
}
/** The files that projects use now and the server doesn't have. */
export const missingFiles = ({
  db,
  books,
  head,
}: Pick<ReturnType<typeof openStore>, "db" | "books" | "head">) =>
  books().flatMap(({ id }) => {
    const now = head(id);
    return now ? missingIn(db, id, now.project) : [];
  });

const whole = "backup-whole";
/**
 * The newest backup that lacks no file. It stays while newer ones do, because
 * the missing files may be in it.
 */
export const wholeBackup = (db: DatabaseSync) =>
  settings(db).read<string>(whole);
/** Remembers whether a new backup has every file, and logs what it lacks. */
export function recordBackup(
  db: DatabaseSync,
  dir: string,
  name: string,
  missing: MissingFiles[],
) {
  const { read, write } = settings(db);
  if (!missing.length) return write(whole, name);
  logMissing(name, missing);
  const last = read<string>(whole);
  if (last && existsSync(join(dir, last))) return;
  // Earlier releases made no backup without every file.
  const before = backupFiles(dir).find((file) => file.name !== name);
  if (before) write(whole, before.name);
}
export const logMissing = (file: string, missing: MissingFiles[]) =>
  log("warn", "Backup written, but files of projects are missing", {
    file,
    // Titles are writing, which has no place in a log.
    missing: missing.map(({ book, count, items }) => ({
      project: book,
      count,
      items: items.map(({ kind, id }) => (kind + " " + id).trim()),
    })),
  });

// Exercise SQLite restore on an isolated copy before pruning any previous
// backup. Returns the files that are missing in it.
export async function rehearse(file: string) {
  const tmp = mkdtempSync(join(dirname(file), ".verify-"));
  try {
    const restored = join(tmp, "workspace.sqlite");
    // The completed SQLite snapshot is self-contained. Open only its copy
    // so WAL sidecars are created and removed in the isolated directory.
    copyFileSync(file, restored);
    const db = new DatabaseSync(restored);
    try {
      return verifyContents(db);
    } finally {
      db.close();
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

let last = 0;
export async function manualBackup(db: DatabaseSync, folder: string) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  let name, file;
  do {
    last = Math.max(last + 1, Date.now());
    name = "writer-manual-" + last + ".sqlite";
    file = join(folder, name);
  } while (existsSync(file) || existsSync(file + ".partial"));
  const tmp = file + ".partial";
  try {
    await backup(db, tmp);
    chmodSync(tmp, 0o600);
    const missing = await rehearse(tmp);
    renameSync(tmp, file);
    recordBackup(db, folder, name, missing);
    return name;
  } catch (error) {
    if (existsSync(tmp)) unlinkSync(tmp);
    throw error;
  }
}

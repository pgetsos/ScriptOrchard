import { randomUUID } from "node:crypto";
import { DatabaseSync, backup } from "node:sqlite";
import { join, dirname } from "node:path";
import { mediaIds } from "./portable.ts";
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
import { schema } from "../shared/schema.ts";
import { readRevision } from "./revisions.ts";
import { version, upgrades } from "./migrate.ts";
export function verifyDatabase(db: DatabaseSync) {
  if (
    db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok" ||
    version(db) > upgrades.length
  )
    throw Error("Backup failed verification");
}
export function verifyContents(db: DatabaseSync) {
  verifyDatabase(db);
  const books = db.prepare("SELECT id FROM books").all();
  if (!books.length) throw Error("No projects in backup");
  const query = db.prepare(
    "SELECT body FROM revisions WHERE book=? ORDER BY id DESC LIMIT 1",
  );
  for (const { id } of books) {
    const row = query.get(id);
    if (!row) throw Error("Missing manuscript revision");
    const project = schema.parse(readRevision(row.body));
    verifyMedia(db, String(id), project);
  }
}
class MissingMedia extends Error {}
export function verifyMedia(
  db: DatabaseSync,
  book: string,
  project: Parameters<typeof mediaIds>[0],
) {
  const keys = mediaIds(project);
  if (!keys.size) return;
  const media = db.prepare(
    "SELECT 1 FROM media WHERE book=? AND id=? AND length(body)>0",
  );
  for (const key of keys)
    if (!media.get(book, key))
      throw new MissingMedia("Missing manuscript media");
}
// Exercise SQLite restore on an isolated copy before pruning any previous backup.
export async function rehearse(file: string) {
  const tmp = mkdtempSync(join(dirname(file), ".verify-"));
  try {
    const restored = join(tmp, "workspace.sqlite");
    // The completed SQLite snapshot is self-contained. Open only its copy
    // so WAL sidecars are created and removed in the isolated directory.
    copyFileSync(file, restored);
    const db = new DatabaseSync(restored);
    try {
      verifyContents(db);
    } finally {
      db.close();
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

let last = 0;
export async function manualBackup(
  db: DatabaseSync,
  folder: string,
  restoring = false,
) {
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
    try {
      await rehearse(tmp);
    } catch (error) {
      // A verified source may repair missing media. Preserve the damaged
      // state separately and never count it toward retention.
      if (!restoring || !(error instanceof MissingMedia)) throw error;
      renameSync(
        tmp,
        join(folder, "writer-incomplete-" + randomUUID() + ".sqlite"),
      );
      return null;
    }
    renameSync(tmp, file);
    return name;
  } catch (error) {
    if (existsSync(tmp)) unlinkSync(tmp);
    throw error;
  }
}

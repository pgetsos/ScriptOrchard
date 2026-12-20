import { DatabaseSync, backup } from "node:sqlite";
import { join, dirname } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { schema } from "./schema.ts";
import { readRevision } from "./revisions.ts";
import { version, upgrades } from "./migrate.ts";
export function verifyContents(db: DatabaseSync) {
  if (
    db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok" ||
    version(db) > upgrades.length
  )
    throw Error("Backup failed verification");
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='books'").get())
    return;
  const query = db.prepare(
    "SELECT body FROM revisions WHERE book=? ORDER BY id DESC LIMIT 1",
  );
  for (const { id } of db.prepare("SELECT id FROM books").all()) {
    const row = query.get(id);
    if (!row) throw Error("Missing manuscript revision");
    schema.parse(readRevision(row.body));
  }
}
// Exercise SQLite restore on an isolated copy before pruning any previous backup.
export async function rehearse(file: string) {
  const tmp = mkdtempSync(join(dirname(file), ".verify-"));
  try {
    const restored = join(tmp, "workspace.sqlite");
    const source = new DatabaseSync(file, { readOnly: true });
    try {
      await backup(source, restored);
    } finally {
      source.close();
    }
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

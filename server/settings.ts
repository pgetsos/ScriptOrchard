import type { DatabaseSync } from "node:sqlite";

/** Values that belong to the workspace, stored as JSON in `settings`. */
export function settings(db: DatabaseSync) {
  return {
    read<T>(key: string): T | undefined {
      const row = db.prepare("SELECT value FROM settings WHERE key=?").get(key);
      try {
        return row && JSON.parse(String(row.value));
      } catch {
        return undefined;
      }
    },
    write(key: string, value: unknown) {
      db.prepare(
        "INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      ).run(key, JSON.stringify(value));
    },
    drop(key: string) {
      db.prepare("DELETE FROM settings WHERE key=?").run(key);
    },
  };
}

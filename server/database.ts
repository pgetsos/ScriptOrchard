// Deployments retain the original snapshot until the candidate is healthy.
// Only finish may write while the server is running.
import { DatabaseSync } from "node:sqlite";
import { copyFileSync, existsSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  finishUpgrade,
  migrate,
  pendingUpgrade,
  upgrades,
  version,
} from "./migrate.ts";

const schemaVersion = (file: string) => {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return version(db);
  } finally {
    db.close();
  }
};

function pendingCopy(file: string) {
  using db = new DatabaseSync(file, { readOnly: true });
  return pendingUpgrade(db, file);
}

export function status(file: string): [version: number, since: number] {
  const pending = pendingCopy(file);
  pending?.verify();
  return pending
    ? [schemaVersion(pending.copy), pending.time]
    : [schemaVersion(file), Date.now()];
}

/**
 * Automatic rollback only accepts the snapshot recorded in the live database.
 * After a successful deployment an operator can still name an exact copy.
 */
export function restore(
  file: string,
  ...target: [] | [before: number, time: number]
) {
  const pending = pendingCopy(file);
  const [before, time] = target;
  if (!pending && !target.length) return;
  if (pending && time !== undefined && pending.time !== time)
    throw Error("The requested copy does not match the pending upgrade.");
  const copy = pending?.copy ?? file + ".v" + before + "-" + time + ".sqlite";
  pending?.verify();
  if (!existsSync(copy)) {
    if (schemaVersion(file) !== before)
      throw Error("The database was upgraded but its earlier copy is missing.");
    return;
  }
  const partial = file + ".restoring",
    aside = file + ".failed-" + Date.now() + ".sqlite";
  copyFileSync(copy, partial);
  try {
    // Verify the exact bytes that will replace the workspace.
    pending?.verify(partial);
    using db = new DatabaseSync(partial, { readOnly: true });
    if (before !== undefined && version(db) !== before)
      throw Error("Unexpected schema version in " + copy);
    if (db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok")
      throw Error("The pre-upgrade copy failed its integrity check: " + copy);
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  }
  // SQLite finds the write-ahead log by name, so it moves with its database.
  for (const suffix of ["-wal", "-shm", ""])
    if (existsSync(file + suffix)) renameSync(file + suffix, aside + suffix);
  renameSync(partial, file);
  return { copy, aside };
}

if (import.meta.main) {
  const file = join(process.env.DATA_DIR || "data", "writer.sqlite");
  const [command, before, since] = process.argv.slice(2);
  if (!existsSync(file)) throw Error("No database at " + file);
  if (command === "status") console.log(...status(file));
  else if (command === "pending") console.log(pendingCopy(file) ? "yes" : "no");
  else if (command === "upgrade" || command === "finish") {
    using db = new DatabaseSync(file, { timeout: 5000 });
    if (command === "upgrade")
      migrate(db, file, upgrades, { deployment: true });
    else finishUpgrade(db);
  } else if (
    command === "rollback" ||
    (command === "restore" && /^\d+$/.test(before) && /^\d+$/.test(since))
  ) {
    const result =
      command === "rollback"
        ? restore(file)
        : restore(file, Number(before), Number(since));
    console.log(
      result
        ? `Restored ${result.copy}. The upgraded database is ${result.aside}.`
        : "The database was not upgraded, so nothing was restored.",
    );
  } else
    throw Error(
      "Use status, pending, upgrade, finish, rollback or restore VERSION TIME",
    );
}

// Database steps for a deployment, run while no server uses the workspace.
// ci/deploy.sh calls them from the new release's image:
//   node server/database.ts status                   version and time to undo to
//   node server/database.ts upgrade                  upgrade to this release
//   node server/database.ts restore VERSION TIME     undo that upgrade
// VERSION and TIME are the two values `status` printed before the upgrade.
import { DatabaseSync } from "node:sqlite";
import { copyFileSync, existsSync, readdirSync, renameSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { version } from "./migrate.ts";
import { openStore } from "./storage.ts";

const schemaVersion = (file: string) => {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return version(db);
  } finally {
    db.close();
  }
};

/**
 * The schema version to go back to if an upgrade starting now fails, and the
 * earliest time of its copy. An upgrade that was interrupted continues, so it
 * still goes back to where it began.
 */
export function status(file: string): [version: number, since: number] {
  const db = new DatabaseSync(file, { readOnly: true });
  let suffix = "";
  try {
    if (
      db
        .prepare("SELECT 1 FROM sqlite_master WHERE name='pending_upgrade'")
        .get()
    )
      suffix = String(
        db.prepare("SELECT suffix FROM pending_upgrade").get()?.suffix,
      );
  } finally {
    db.close();
  }
  const started = /-(\d+)\.sqlite$/.exec(suffix);
  // Without its copy, the upgrade itself explains what to do.
  return started && existsSync(file + suffix)
    ? [schemaVersion(file + suffix), Number(started[1])]
    : [schemaVersion(file), Date.now()];
}

/**
 * Puts back the copy saved by an upgrade that started at or after `since`, so
 * the previous release can open the workspace. The upgraded database stays
 * beside it. Returns undefined when no upgrade ran.
 */
export function restore(file: string, before: number, since: number) {
  const copy = readdirSync(dirname(file))
    .filter((name) => name.startsWith(basename(file) + "."))
    .map((name) => ({
      path: join(dirname(file), name),
      time: /\.(?:v\d+|pre-compression)-(\d+)\.sqlite$/.exec(name)?.[1],
    }))
    .filter((c) => Number(c.time) >= since && schemaVersion(c.path) === before)
    .sort((a, b) => Number(a.time) - Number(b.time))[0]?.path;
  if (!copy) {
    if (schemaVersion(file) !== before)
      throw Error("The database was upgraded but its earlier copy is missing.");
    return;
  }
  const db = new DatabaseSync(copy, { readOnly: true });
  try {
    if (db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok")
      throw Error("The pre-upgrade copy failed its integrity check: " + copy);
  } finally {
    db.close();
  }
  const partial = file + ".restoring",
    aside = file + ".failed-" + Date.now() + ".sqlite";
  copyFileSync(copy, partial);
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
  else if (command === "upgrade") openStore(file).close();
  else if (
    command === "restore" &&
    /^\d+$/.test(before) &&
    /^\d+$/.test(since)
  ) {
    const result = restore(file, Number(before), Number(since));
    console.log(
      result
        ? `Restored ${result.copy}. The upgraded database is ${result.aside}.`
        : "The database was not upgraded, so nothing was restored.",
    );
  } else throw Error("Use status, upgrade or restore VERSION TIME");
}
